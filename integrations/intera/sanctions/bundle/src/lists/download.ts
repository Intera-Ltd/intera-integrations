import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { validateListUrl } from '../config';
import {
  DNS_FALLBACK_ERROR_CODES,
  DOWNLOAD_TIMEOUT_MS,
  MAX_DOWNLOAD_BYTES,
  MAX_DOWNLOAD_REDIRECTS,
} from '../constants';

/**
 * Downloads a list file as UTF-8 text while enforcing {@link MAX_DOWNLOAD_BYTES}
 * on both `Content-Length` and the incoming byte stream so an oversized or
 * unbounded response cannot exhaust Core's heap.
 *
 * The request goes out from the Core process itself — no service sits
 * in between — so a site that firewalls Core's egress breaks this integration.
 * The error names the host so an administrator can see which address failed.
 *
 * When `fetch` cannot resolve the host name ({@link DNS_FALLBACK_ERROR_CODES}),
 * the file is downloaded again over IPv4 only. Core runs on Alpine (musl):
 * musl asks for the A and AAAA records together and fails the whole lookup
 * with `EAI_AGAIN` when the AAAA answer is an error, which some DNS servers
 * (Docker's embedded resolver among them) return for CDN-hosted names such as
 * sanctionslist.fcdo.gov.uk, although the IPv4 address resolves.
 */
export async function downloadText(
  url: string,
  maxBytes = MAX_DOWNLOAD_BYTES,
): Promise<string> {
  const validated = validateListUrl(url);
  const host = new URL(validated).host;
  let response: Response;
  try {
    response = await fetch(validated, {
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      redirect: 'follow',
    });
  } catch (error) {
    if (isDnsLookupFailure(error)) {
      return downloadOverIpv4(validated, host, maxBytes);
    }
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Could not download the sanctions list from ${host}: ${reason}. ` +
        'The Core host needs outbound HTTPS to that address.',
    );
  }
  if (response.url.length > 0) {
    validateListUrl(response.url, `Redirect target from ${host}`);
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(
      `Downloading the sanctions list from ${host} answered HTTP ${response.status}.`,
    );
  }
  return readBodyBounded(response, host, maxBytes);
}

function isDnsLookupFailure(error: unknown): boolean {
  const cause = error instanceof Error ? (error as { cause?: unknown }).cause : undefined;
  const code =
    cause !== null && typeof cause === 'object'
      ? (cause as { code?: unknown }).code
      : undefined;
  return typeof code === 'string' && DNS_FALLBACK_ERROR_CODES.has(code);
}

/**
 * Downloads `url` with `node:http(s)` resolving host names to IPv4 only.
 * Follows up to {@link MAX_DOWNLOAD_REDIRECTS} redirects, each checked by
 * {@link validateListUrl}; the size limit and the timeout are the same as for
 * the `fetch` path.
 */
async function downloadOverIpv4(
  url: string,
  host: string,
  maxBytes: number,
): Promise<string> {
  const signal = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS);
  let current = url;
  for (let redirects = 0; ; redirects++) {
    let response: IncomingMessage;
    try {
      response = await getIpv4(current, signal);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(
        `Could not download the sanctions list from ${host} (also tried IPv4 only): ${reason}. ` +
          'The Core host needs outbound HTTPS to that address.',
      );
    }
    const status = response.statusCode ?? 0;
    const location = response.headers.location;
    if (status >= 300 && status < 400 && location !== undefined) {
      response.resume();
      if (redirects >= MAX_DOWNLOAD_REDIRECTS) {
        throw new Error(`Downloading the sanctions list from ${host} redirected too many times.`);
      }
      current = validateListUrl(
        new URL(location, current).toString(),
        `Redirect target from ${host}`,
      );
      continue;
    }
    if (status < 200 || status >= 300) {
      response.resume();
      throw new Error(`Downloading the sanctions list from ${host} answered HTTP ${status}.`);
    }
    return readMessageBounded(response, host, maxBytes);
  }
}

function getIpv4(url: string, signal: AbortSignal): Promise<IncomingMessage> {
  const request = new URL(url).protocol === 'http:' ? httpRequest : httpsRequest;
  return new Promise((resolve, reject) => {
    const req = request(url, { family: 4, signal }, resolve);
    req.on('error', reject);
    req.end();
  });
}

async function readMessageBounded(
  response: IncomingMessage,
  host: string,
  maxBytes: number,
): Promise<string> {
  const declaredLength = Number(response.headers['content-length']);
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    response.destroy();
    throw new Error(
      `Sanctions list from ${host} exceeds the ${maxBytes}-byte size limit (Content-Length: ${declaredLength}).`,
    );
  }
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of response) {
    const buffer = chunk as Buffer;
    totalBytes += buffer.byteLength;
    if (totalBytes > maxBytes) {
      response.destroy();
      throw new Error(`Sanctions list from ${host} exceeds the ${maxBytes}-byte size limit.`);
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks, totalBytes).toString('utf8');
}

async function readBodyBounded(
  response: Response,
  host: string,
  maxBytes: number,
): Promise<string> {
  const declaredLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(
      `Sanctions list from ${host} exceeds the ${maxBytes}-byte size limit (Content-Length: ${declaredLength}).`,
    );
  }
  if (response.body === null) {
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new Error(
        `Sanctions list from ${host} exceeds the ${maxBytes}-byte size limit.`,
      );
    }
    return text;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error(
          `Sanctions list from ${host} exceeds the ${maxBytes}-byte size limit.`,
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, totalBytes).toString('utf8');
}
