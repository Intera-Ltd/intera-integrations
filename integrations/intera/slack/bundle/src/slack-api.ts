import { createHash } from 'node:crypto';
import {
  API_BASE_URL_SETTING,
  BOT_TOKEN_PATTERN,
  BOT_TOKEN_SETTING,
  DEFAULT_API_BASE_URL,
  HTTP_TOO_MANY_REQUESTS,
  MIN_REQUEST_TIMEOUT_MS,
  MS_PER_SECOND,
  RATE_LIMIT_MAX_RETRIES,
  RATE_LIMIT_MAX_WAIT_SEC,
} from './constants';
import type {
  TMessagingTransportFailureReason,
  TMessagingTransportSettings,
} from './types';

/** External I/O used by the Slack client; replaced in unit tests. */
export interface ISlackDeps {
  fetch: typeof fetch;
  sleep(ms: number): Promise<void>;
  now(): number;
}

export const defaultSlackDeps: ISlackDeps = {
  fetch: (input, init) => fetch(input, init),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now(),
};

export interface ISlackConnection {
  baseUrl: string;
  token: string;
  /** SHA-256 hex digest of the token, safe to use as an in-memory cache key. */
  tokenKey: string;
}

export interface ISlackCallResult<T> {
  data: T;
  /** Granted bot scopes from the `x-oauth-scopes` response header, or `null` if absent. */
  scopes: string[] | null;
}

/** A Slack Web API error answer (`ok: false` or non-2xx HTTP status). */
export class SlackApiError extends Error {
  constructor(
    readonly method: string,
    readonly httpStatus: number,
    readonly errorCode: string,
    readonly retryAfterSec: number | null,
    readonly needed: string | null = null,
    readonly provided: string | null = null,
  ) {
    super(`Slack ${method} failed: ${errorCode} (HTTP ${httpStatus})`);
    this.name = 'SlackApiError';
  }
}

/** Slack Web API did not answer, or answered without a valid JSON body. */
export class SlackNetworkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SlackNetworkError';
  }
}

/** Transport settings are invalid; `reason` is the code Core translates. */
export class SlackSettingsError extends Error {
  constructor(
    message: string,
    readonly reason: TMessagingTransportFailureReason,
  ) {
    super(message);
    this.name = 'SlackSettingsError';
  }
}

interface ISlackEnvelope {
  ok?: boolean;
  error?: string;
  needed?: string;
  provided?: string;
}

/** Validates transport settings before making any network call. */
export function connectionOf(
  settings: TMessagingTransportSettings,
): ISlackConnection {
  const rawToken = settings[BOT_TOKEN_SETTING];
  if (typeof rawToken !== 'string' || rawToken.trim() === '') {
    throw new SlackSettingsError(
      'Bot User OAuth Token is required',
      'credentials_invalid',
    );
  }
  const token = rawToken.trim();
  if (!BOT_TOKEN_PATTERN.test(token)) {
    throw new SlackSettingsError(
      'Bot User OAuth Token looks wrong: expected a Slack bot token starting with "xoxb-"',
      'credentials_invalid',
    );
  }
  const rawBase = settings[API_BASE_URL_SETTING];
  const base =
    typeof rawBase === 'string' && rawBase.trim() !== ''
      ? rawBase.trim()
      : DEFAULT_API_BASE_URL;
  let parsed: URL;
  try {
    parsed = new URL(base);
  } catch {
    throw new SlackSettingsError(
      'Slack API address must be an https:// URL',
      'address_invalid',
    );
  }
  if (parsed.protocol !== 'https:') {
    throw new SlackSettingsError(
      'Slack API address must be an https:// URL',
      'address_invalid',
    );
  }
  return {
    baseUrl: base.replace(/\/+$/, ''),
    token,
    tokenKey: createHash('sha256').update(token).digest('hex'),
  };
}

/**
 * Calls one Slack Web API method via POST JSON.
 *
 * Checks both HTTP status and the JSON `ok` flag. On HTTP 429 / `ratelimited`,
 * waits `Retry-After` when the wait is short and retries remain; otherwise
 * throws {@link SlackApiError}.
 */
export async function callSlack<T>(
  deps: ISlackDeps,
  connection: ISlackConnection,
  method: string,
  params: Record<string, unknown>,
  timeoutMs: number,
  deadlineMs: number,
  retryRateLimit = true,
): Promise<ISlackCallResult<T>> {
  const url = `${connection.baseUrl}/${method}`;
  for (let attempt = 0; ; attempt += 1) {
    const remainingMs = deadlineMs - deps.now();
    if (remainingMs <= 0) {
      throw new SlackNetworkError(
        `Slack API request (${method}) exceeded the time budget`,
      );
    }
    const effectiveTimeoutMs = Math.min(timeoutMs, remainingMs);

    let response: Response;
    try {
      response = await deps.fetch(url, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${connection.token}`,
          'content-type': 'application/json; charset=utf-8',
        },
        body: JSON.stringify(params),
        signal: AbortSignal.timeout(effectiveTimeoutMs),
      });
    } catch (error: unknown) {
      throw new SlackNetworkError(
        hideToken(
          `Slack API is unreachable at ${connection.baseUrl}: ${causeText(error)}`,
          connection.token,
        ),
      );
    }

    const retryAfter = parseRetryAfter(response.headers.get('retry-after'));
    const scopes = parseScopesHeader(response.headers.get('x-oauth-scopes'));

    if (response.status === HTTP_TOO_MANY_REQUESTS) {
      if (
        canRetryRateLimit(
          deps,
          retryRateLimit,
          retryAfter,
          attempt,
          deadlineMs,
        )
      ) {
        await deps.sleep((retryAfter as number) * MS_PER_SECOND);
        continue;
      }
      throw new SlackApiError(
        method,
        HTTP_TOO_MANY_REQUESTS,
        'ratelimited',
        retryAfter,
      );
    }

    let envelope: ISlackEnvelope & T;
    try {
      envelope = (await response.json()) as ISlackEnvelope & T;
    } catch {
      if (!response.ok) {
        throw new SlackApiError(
          method,
          response.status,
          `http_${response.status}`,
          null,
        );
      }
      throw new SlackNetworkError(
        `Slack API answered ${response.status} without a JSON body at ${connection.baseUrl}`,
      );
    }

    if (response.ok && envelope.ok === true) {
      return { data: envelope, scopes };
    }

    const errorCode = hideToken(
      typeof envelope.error === 'string' && envelope.error.trim() !== ''
        ? envelope.error.trim()
        : `http_${response.status}`,
      connection.token,
    );
    const needed =
      typeof envelope.needed === 'string' && envelope.needed.trim() !== ''
        ? hideToken(envelope.needed.trim(), connection.token)
        : null;
    const provided =
      typeof envelope.provided === 'string' && envelope.provided.trim() !== ''
        ? hideToken(envelope.provided.trim(), connection.token)
        : null;

    if (
      errorCode === 'ratelimited' &&
      canRetryRateLimit(deps, retryRateLimit, retryAfter, attempt, deadlineMs)
    ) {
      await deps.sleep((retryAfter as number) * MS_PER_SECOND);
      continue;
    }

    throw new SlackApiError(
      method,
      response.status,
      errorCode,
      errorCode === 'ratelimited' ? retryAfter : null,
      needed,
      provided,
    );
  }
}

function canRetryRateLimit(
  deps: ISlackDeps,
  retryRateLimit: boolean,
  retryAfterSec: number | null,
  attempt: number,
  deadlineMs: number,
): boolean {
  if (
    !retryRateLimit ||
    retryAfterSec === null ||
    retryAfterSec > RATE_LIMIT_MAX_WAIT_SEC ||
    attempt >= RATE_LIMIT_MAX_RETRIES
  ) {
    return false;
  }
  const waitMs = retryAfterSec * MS_PER_SECOND;
  return deadlineMs - deps.now() - waitMs >= MIN_REQUEST_TIMEOUT_MS;
}

function parseRetryAfter(header: string | null): number | null {
  if (header === null || header.trim() === '') {
    return null;
  }
  const seconds = Number(header.trim());
  if (!Number.isFinite(seconds) || seconds < 0) {
    return null;
  }
  return Math.ceil(seconds);
}

function parseScopesHeader(header: string | null): string[] | null {
  if (header === null) {
    return null;
  }
  return header
    .split(',')
    .map((scope) => scope.trim())
    .filter((scope) => scope.length > 0);
}

function hideToken(text: string, token: string): string {
  return token.length > 0 ? text.split(token).join('<token>') : text;
}

function causeText(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  const cause = (error as Error & { cause?: unknown }).cause;
  return cause instanceof Error
    ? `${error.message} (${cause.message})`
    : error.message;
}
