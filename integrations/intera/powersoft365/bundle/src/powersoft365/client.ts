import { createHash } from 'node:crypto';
import type { IPowersoft365Config } from '../config';
import {
  BASE_RETRY_DELAY_MS,
  MAX_PARALLEL_REQUESTS,
  MAX_RETRIES,
  SINGLE_REQUEST_TIMEOUT_MS,
} from '../constants';
import { cached } from './response-cache';

export type PowersoftObject = Record<string, unknown>;
export type PowersoftQuery = Record<string, string | number | boolean | undefined>;

export interface IPaginatedResult<T> {
  items: T[];
  totalCount: number | null;
  pagesFetched: number;
}

export class Powersoft365ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly responseCode = '',
  ) {
    super(message);
    this.name = 'Powersoft365ApiError';
  }
}

function isObject(value: unknown): value is PowersoftObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Strips credentials (`token`, `request_password_365`) and query-string token
 * parameters from any text before it can surface in errors or logs.
 */
export function redactSecrets(text: string, secrets: readonly (string | undefined)[]): string {
  let sanitized = text
    .replace(/([?&]token=)[^&\s"'<>]+/gi, '$1[REDACTED]')
    .replace(/([?&]request_password_365=)[^&\s"'<>]+/gi, '$1[REDACTED]');

  for (const secret of secrets) {
    if (secret === undefined || secret.length === 0) {
      continue;
    }
    sanitized = sanitized.split(secret).join('[REDACTED]');
    const encoded = encodeURIComponent(secret);
    if (encoded !== secret) {
      sanitized = sanitized.split(encoded).join('[REDACTED]');
    }
  }
  return sanitized;
}

function isAbortError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === 'AbortError' || error.name === 'TimeoutError';
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError'));
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(signal?.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

class Gate {
  private active = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(private readonly limit: number) {}

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.limit) {
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    } else {
      this.active += 1;
    }
    try {
      return await task();
    } finally {
      const next = this.waiting.shift();
      if (next !== undefined) {
        next();
      } else {
        this.active -= 1;
      }
    }
  }
}

const gates = new Map<string, Gate>();

function gateFor(credentialHash: string): Gate {
  let gate = gates.get(credentialHash);
  if (gate === undefined) {
    gate = new Gate(MAX_PARALLEL_REQUESTS);
    gates.set(credentialHash, gate);
  }
  return gate;
}

function buildRequestSignal(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  return signal !== undefined ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

/**
 * Low-level HTTP client for Powersoft365 REST API v2026.020.
 *
 * - GET passes `token` in the query string; POST passes `api_credentials.token` in JSON body.
 * - Every JSON response is checked for `api_response.response_code === "1"`.
 * - Secrets (`token`, `request_password_365`) are scrubbed from every error message.
 */
export class Powersoft365Client {
  readonly credentialHash: string;
  private readonly secrets: readonly (string | undefined)[];

  constructor(readonly config: IPowersoft365Config) {
    this.credentialHash = createHash('sha256')
      .update(`${config.baseUrl}\0${config.token}\0${config.requestPassword365 ?? ''}`)
      .digest('hex')
      .slice(0, 16);
    this.secrets = [config.token, config.requestPassword365];
  }

  private sanitize(text: string): string {
    return redactSecrets(text, this.secrets);
  }

  private buildGetUrl(path: string, query: PowersoftQuery, includeToken: boolean): string {
    const normalizedPath = path.startsWith('/') ? path : `/${path}`;
    const url = new URL(`${this.config.baseUrl}${normalizedPath}`);
    if (includeToken) {
      url.searchParams.set('token', this.config.token);
    }
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined) continue;
      url.searchParams.set(key, String(value));
    }
    return url.toString();
  }

  private assertApiResponse(body: unknown, method: string, path: string, httpStatus: number): PowersoftObject {
    if (!isObject(body)) {
      throw new Powersoft365ApiError(
        httpStatus,
        `Powersoft365 returned a non-object JSON payload for ${method} ${path}`,
      );
    }

    const envelope = isObject(body.api_response)
      ? body.api_response
      : 'response_code' in body
        ? body
        : null;

    if (envelope === null) {
      throw new Powersoft365ApiError(
        httpStatus,
        `Powersoft365 response for ${method} ${path} is missing the api_response envelope`,
      );
    }

    const rawCode = envelope.response_code;
    const code = rawCode === undefined || rawCode === null ? '' : String(rawCode).trim();
    if (code !== '1') {
      const rawMsg = typeof envelope.response_msg === 'string' ? envelope.response_msg.trim() : '';
      const safeMsg = rawMsg.length > 0 ? `: ${this.sanitize(rawMsg)}` : '';
      throw new Powersoft365ApiError(
        httpStatus,
        `Powersoft365 rejected ${method} ${path} (response_code=${code || 'unknown'})${safeMsg}`,
        code,
      );
    }

    return body;
  }

  private async requestJson(
    method: 'GET' | 'POST',
    path: string,
    url: string,
    bodyPayload: PowersoftObject | undefined,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<PowersoftObject> {
    const normalizedPath = path.startsWith('/') ? path : `/${path}`;

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
      if (signal?.aborted) {
        throw signal.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError');
      }

      const attemptSignal = buildRequestSignal(timeoutMs, signal);
      let response: Response;
      try {
        response = await gateFor(this.credentialHash).run(() =>
          fetch(url, {
            method,
            headers:
              method === 'POST'
                ? { 'Content-Type': 'application/json', Accept: 'application/json' }
                : { Accept: 'application/json' },
            body: bodyPayload !== undefined ? JSON.stringify(bodyPayload) : undefined,
            signal: attemptSignal,
          }),
        );
      } catch (error) {
        if (signal?.aborted) {
          throw error;
        }
        if (attempt < MAX_RETRIES && !isAbortError(error)) {
          await delay(BASE_RETRY_DELAY_MS * (attempt + 1), signal);
          continue;
        }
        if (isAbortError(error)) {
          throw new Powersoft365ApiError(
            0,
            `Powersoft365 request ${method} ${normalizedPath} timed out after ${timeoutMs}ms`,
          );
        }
        const detail = error instanceof Error ? this.sanitize(error.message) : 'network error';
        throw new Powersoft365ApiError(
          0,
          `Powersoft365 request ${method} ${normalizedPath} failed: ${detail}`,
        );
      }

      const text = await response.text().catch(() => '');

      if (!response.ok) {
        if (isRetryableStatus(response.status) && attempt < MAX_RETRIES) {
          await delay(BASE_RETRY_DELAY_MS * (attempt + 1), signal);
          continue;
        }
        let upstreamMsg = '';
        if (text.length > 0) {
          try {
            const parsedErr = JSON.parse(text) as unknown;
            if (isObject(parsedErr)) {
              const env = isObject(parsedErr.api_response) ? parsedErr.api_response : parsedErr;
              if (typeof env.response_msg === 'string' && env.response_msg.trim().length > 0) {
                upstreamMsg = `: ${this.sanitize(env.response_msg.trim())}`;
              }
            }
          } catch {
            // Do not echo raw non-JSON upstream bodies (security rule).
          }
        }
        const hint =
          response.status === 401 || response.status === 403
            ? ' — verify the Powersoft365 API token and its endpoint permissions'
            : '';
        throw new Powersoft365ApiError(
          response.status,
          `Powersoft365 returned HTTP ${response.status} for ${method} ${normalizedPath}${upstreamMsg}${hint}`,
        );
      }

      let parsed: unknown;
      try {
        parsed = text.length > 0 ? JSON.parse(text) : null;
      } catch {
        throw new Powersoft365ApiError(
          response.status,
          `Powersoft365 returned invalid JSON for ${method} ${normalizedPath}`,
        );
      }

      return this.assertApiResponse(parsed, method, normalizedPath, response.status);
    }

    throw new Powersoft365ApiError(0, `Powersoft365 request ${method} ${normalizedPath} exhausted retries`);
  }

  async get(
    path: string,
    query: PowersoftQuery = {},
    options: { includeToken?: boolean; timeoutMs?: number; signal?: AbortSignal } = {},
  ): Promise<PowersoftObject> {
    const includeToken = options.includeToken ?? true;
    const url = this.buildGetUrl(path, query, includeToken);
    return this.requestJson(
      'GET',
      path,
      url,
      undefined,
      options.timeoutMs ?? SINGLE_REQUEST_TIMEOUT_MS,
      options.signal,
    );
  }

  async post(
    path: string,
    payload: PowersoftObject,
    options: { includeApiCredentials?: boolean; timeoutMs?: number; signal?: AbortSignal } = {},
  ): Promise<PowersoftObject> {
    const normalizedPath = path.startsWith('/') ? path : `/${path}`;
    const url = `${this.config.baseUrl}${normalizedPath}`;
    const includeApiCredentials = options.includeApiCredentials ?? true;
    const bodyPayload: PowersoftObject = includeApiCredentials
      ? { api_credentials: { token: this.config.token }, ...payload }
      : payload;
    return this.requestJson(
      'POST',
      path,
      url,
      bodyPayload,
      options.timeoutMs ?? SINGLE_REQUEST_TIMEOUT_MS,
      options.signal,
    );
  }

  /**
   * Shares one in-flight upstream load across concurrent callers for the same
   * credential and cache key.
   *
   * Callers intentionally do NOT pass their own `AbortSignal` into `load` —
   * otherwise cancelling one caller would abort the shared fetch for every
   * concurrent reader on the same key. Each caller stops waiting independently
   * via `awaitWithSignal` while the shared load stays bounded by request
   * timeouts, `max_pages`, and `pagination_timeout_sec`.
   */
  cachedRead<T>(cacheKey: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
    return cached(`${this.credentialHash}:${cacheKey}`, ttlMs, load);
  }

  /**
   * Paginates a GET list endpoint that returns `{ [listField]: [...] }` for
   * `page_number` / `page_size` (optionally preceded by a count call).
   *
   * Fails with a clear error rather than returning silently truncated rows
   * whenever the dataset exceeds `max_pages * page_size` or exhausts
   * `pagination_timeout_sec`.
   */
  async paginateGet<T extends PowersoftObject>(options: {
    path: string;
    query: PowersoftQuery;
    listField: string;
    countField?: string;
    pageSize?: number;
    maxPages?: number;
    paginationTimeoutMs?: number;
    narrowHint?: string;
    signal?: AbortSignal;
  }): Promise<IPaginatedResult<T>> {
    const pageSize = options.pageSize ?? this.config.pageSize;
    const maxPages = options.maxPages ?? this.config.maxPages;
    const paginationTimeoutMs = options.paginationTimeoutMs ?? this.config.paginationTimeoutMs;
    const deadline = Date.now() + paginationTimeoutMs;
    const maxRecords = maxPages * pageSize;
    const hintSuffix = options.narrowHint ?? 'raise max_pages or page_size';

    let totalCount: number | null = null;
    if (options.countField !== undefined) {
      // Powersoft365 REST API v2026.020 protocol for paginated GET lists
      // (`list_banks`, `list_journal_entries`, `list_accounting_transactions`):
      // omitting `page_number` and `page_size` is the documented count-only
      // call returning `{ api_response, [countField] }` without row data.
      const remainingMs = Math.max(1_000, Math.min(SINGLE_REQUEST_TIMEOUT_MS, deadline - Date.now()));
      const countRes = await this.get(options.path, options.query, {
        timeoutMs: remainingMs,
        signal: options.signal,
      });
      const rawTotal = countRes[options.countField];
      if (typeof rawTotal === 'number' && Number.isFinite(rawTotal)) {
        totalCount = rawTotal;
        if (totalCount === 0) {
          return { items: [], totalCount: 0, pagesFetched: 0 };
        }
        if (totalCount > maxRecords) {
          throw new Powersoft365ApiError(
            400,
            `Powersoft365: GET ${options.path} has ${totalCount} records, exceeding the configured limit of ${maxRecords} (max_pages=${maxPages}, page_size=${pageSize}) — ${hintSuffix}`,
          );
        }
      }
    }

    const totalPages = totalCount !== null ? Math.ceil(totalCount / pageSize) : null;
    const items: T[] = [];
    let pagesFetched = 0;

    for (let page = 1; page <= maxPages; page += 1) {
      if (totalPages !== null && page > totalPages) {
        break;
      }
      if (options.signal?.aborted) {
        throw options.signal.reason instanceof Error
          ? options.signal.reason
          : new DOMException('Aborted', 'AbortError');
      }
      const remainingMs = deadline - Date.now();
      if (page > 1 && remainingMs <= 0) {
        const progress = totalCount !== null ? `${items.length} of ${totalCount}` : `${items.length}`;
        throw new Powersoft365ApiError(
          0,
          `Powersoft365: GET ${options.path} exceeded the pagination time budget (${Math.round(paginationTimeoutMs / 1_000)}s) after ${pagesFetched} page(s) (${progress} records) — raise page_size or pagination_timeout_sec`,
        );
      }

      const res = await this.get(
        options.path,
        {
          ...options.query,
          page_number: page,
          page_size: pageSize,
        },
        {
          timeoutMs: Math.max(1_000, Math.min(SINGLE_REQUEST_TIMEOUT_MS, Math.max(1_000, remainingMs))),
          signal: options.signal,
        },
      );

      pagesFetched += 1;
      const batch = res[options.listField];
      if (!Array.isArray(batch)) {
        throw new Powersoft365ApiError(
          200,
          `Powersoft365 response for GET ${options.path} is missing array field "${options.listField}"`,
        );
      }

      for (const entry of batch) {
        if (isObject(entry)) {
          items.push(entry as T);
        }
      }

      if (batch.length < pageSize) {
        break;
      }
      if (totalCount !== null && items.length >= totalCount) {
        break;
      }
      if (page === maxPages && (totalPages === null || totalPages > maxPages || items.length < (totalCount ?? Infinity))) {
        throw new Powersoft365ApiError(
          400,
          `Powersoft365: GET ${options.path} reached the configured limit of ${maxRecords} records (max_pages=${maxPages}, page_size=${pageSize}) with more rows remaining — ${hintSuffix}`,
        );
      }
    }

    return { items, totalCount, pagesFetched };
  }

  /**
   * Paginates a POST `filter_define` endpoint following Powersoft365's
   * `only_counted: "Y"` (count) -> `only_counted: "N"` (pages) protocol.
   *
   * Fails with a clear error rather than returning silently truncated rows
   * whenever the dataset exceeds `max_pages * page_size` or exhausts
   * `pagination_timeout_sec`.
   */
  async paginatePost<T extends PowersoftObject>(options: {
    path: string;
    filterDefine: PowersoftObject;
    listField: string;
    countField?: string;
    pageSize?: number;
    maxPages?: number;
    paginationTimeoutMs?: number;
    narrowHint?: string;
    signal?: AbortSignal;
  }): Promise<IPaginatedResult<T>> {
    const pageSize = options.pageSize ?? this.config.pageSize;
    const maxPages = options.maxPages ?? this.config.maxPages;
    const paginationTimeoutMs = options.paginationTimeoutMs ?? this.config.paginationTimeoutMs;
    const deadline = Date.now() + paginationTimeoutMs;
    const maxRecords = maxPages * pageSize;
    const hintSuffix = options.narrowHint ?? 'raise max_pages or page_size';

    let totalCount: number | null = null;
    if (options.countField !== undefined) {
      const remainingMs = Math.max(1_000, Math.min(SINGLE_REQUEST_TIMEOUT_MS, deadline - Date.now()));
      const countRes = await this.post(
        options.path,
        {
          filter_define: {
            ...options.filterDefine,
            only_counted: 'Y',
            page_number: 1,
            page_size: pageSize,
          },
        },
        { timeoutMs: remainingMs, signal: options.signal },
      );
      const rawTotal = countRes[options.countField];
      if (typeof rawTotal === 'number' && Number.isFinite(rawTotal)) {
        totalCount = rawTotal;
        if (totalCount === 0) {
          return { items: [], totalCount: 0, pagesFetched: 0 };
        }
        if (totalCount > maxRecords) {
          throw new Powersoft365ApiError(
            400,
            `Powersoft365: POST ${options.path} has ${totalCount} records, exceeding the configured limit of ${maxRecords} (max_pages=${maxPages}, page_size=${pageSize}) — ${hintSuffix}`,
          );
        }
      }
    }

    const totalPages = totalCount !== null ? Math.ceil(totalCount / pageSize) : null;
    const items: T[] = [];
    let pagesFetched = 0;

    for (let page = 1; page <= maxPages; page += 1) {
      if (totalPages !== null && page > totalPages) {
        break;
      }
      if (options.signal?.aborted) {
        throw options.signal.reason instanceof Error
          ? options.signal.reason
          : new DOMException('Aborted', 'AbortError');
      }
      const remainingMs = deadline - Date.now();
      if (page > 1 && remainingMs <= 0) {
        const progress = totalCount !== null ? `${items.length} of ${totalCount}` : `${items.length}`;
        throw new Powersoft365ApiError(
          0,
          `Powersoft365: POST ${options.path} exceeded the pagination time budget (${Math.round(paginationTimeoutMs / 1_000)}s) after ${pagesFetched} page(s) (${progress} records) — raise page_size or pagination_timeout_sec`,
        );
      }

      const res = await this.post(
        options.path,
        {
          filter_define: {
            ...options.filterDefine,
            only_counted: 'N',
            page_number: page,
            page_size: pageSize,
          },
        },
        {
          timeoutMs: Math.max(1_000, Math.min(SINGLE_REQUEST_TIMEOUT_MS, Math.max(1_000, remainingMs))),
          signal: options.signal,
        },
      );

      pagesFetched += 1;
      const batch = res[options.listField];
      if (batch === null && totalCount === 0) {
        break;
      }
      if (!Array.isArray(batch)) {
        throw new Powersoft365ApiError(
          200,
          `Powersoft365 response for POST ${options.path} is missing array field "${options.listField}"`,
        );
      }

      for (const entry of batch) {
        if (isObject(entry)) {
          items.push(entry as T);
        }
      }

      if (batch.length < pageSize) {
        break;
      }
      if (totalCount !== null && items.length >= totalCount) {
        break;
      }
      if (page === maxPages && (totalPages === null || totalPages > maxPages || items.length < (totalCount ?? Infinity))) {
        throw new Powersoft365ApiError(
          400,
          `Powersoft365: POST ${options.path} reached the configured limit of ${maxRecords} records (max_pages=${maxPages}, page_size=${pageSize}) with more rows remaining — ${hintSuffix}`,
        );
      }
    }

    return { items, totalCount, pagesFetched };
  }
}
