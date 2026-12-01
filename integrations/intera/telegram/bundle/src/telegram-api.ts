import {
  API_BASE_URL_SETTING,
  BOT_TOKEN_PATTERN,
  BOT_TOKEN_SETTING,
  DEFAULT_API_BASE_URL,
  HTTP_TOO_MANY_REQUESTS,
  MS_PER_SECOND,
  RATE_LIMIT_MAX_RETRIES,
  RATE_LIMIT_MAX_WAIT_SEC,
} from './constants';
import type {
  TMessagingTransportFailureReason,
  TMessagingTransportSettings,
} from './types';

/** What the client needs from outside; replaced in tests. */
export interface ITelegramDeps {
  fetch: typeof fetch;
  sleep(ms: number): Promise<void>;
  now(): number;
}

export const defaultTelegramDeps: ITelegramDeps = {
  fetch: (input, init) => fetch(input, init),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now(),
};

export interface ITelegramConnection {
  baseUrl: string;
  token: string;
}

/** A Bot API error answer (`ok: false`). */
export class TelegramApiError extends Error {
  constructor(
    readonly method: string,
    readonly errorCode: number,
    readonly description: string,
    readonly retryAfterSec: number | null,
  ) {
    super(`Telegram ${method} failed: ${errorCode} ${description}`);
    this.name = 'TelegramApiError';
  }
}

/** The Bot API did not answer, or answered without JSON. */
export class TelegramNetworkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TelegramNetworkError';
  }
}

/** The transport settings are unusable; `reason` is the code Core translates. */
export class TelegramSettingsError extends Error {
  constructor(
    message: string,
    readonly reason: TMessagingTransportFailureReason,
  ) {
    super(message);
    this.name = 'TelegramSettingsError';
  }
}

interface ITelegramEnvelope {
  ok: boolean;
  result?: unknown;
  error_code?: number;
  description?: string;
  parameters?: { retry_after?: number };
}

/** Validates the transport settings; throws a clear error on bad ones. */
export function connectionOf(
  settings: TMessagingTransportSettings,
): ITelegramConnection {
  const token = settings[BOT_TOKEN_SETTING];
  if (typeof token !== 'string' || token.trim() === '') {
    throw new TelegramSettingsError(
      'Bot token is required',
      'credentials_invalid',
    );
  }
  if (!BOT_TOKEN_PATTERN.test(token.trim())) {
    throw new TelegramSettingsError(
      'Bot token looks wrong: expected "<digits>:<letters>" as @BotFather shows it',
      'credentials_invalid',
    );
  }
  const raw = settings[API_BASE_URL_SETTING];
  const base =
    typeof raw === 'string' && raw.trim() !== ''
      ? raw.trim()
      : DEFAULT_API_BASE_URL;
  let parsed: URL;
  try {
    parsed = new URL(base);
  } catch {
    throw new TelegramSettingsError(
      'Bot API address must be an http(s) URL',
      'address_invalid',
    );
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new TelegramSettingsError(
      'Bot API address must be an http(s) URL',
      'address_invalid',
    );
  }
  return { baseUrl: base.replace(/\/+$/, ''), token: token.trim() };
}

function hideToken(text: string, token: string): string {
  return text.split(token).join('<token>');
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

/**
 * One Bot API method call. On 429 it waits `retry_after` and tries again while
 * the pause is short and attempts are left (`retryRateLimit = false` never
 * waits); otherwise it throws {@link TelegramApiError}.
 */
export async function callTelegram<T>(
  deps: ITelegramDeps,
  connection: ITelegramConnection,
  method: string,
  params: Record<string, unknown>,
  timeoutMs: number,
  retryRateLimit = true,
): Promise<T> {
  const url = `${connection.baseUrl}/bot${connection.token}/${method}`;
  for (let attempt = 0; ; attempt += 1) {
    let response: Response;
    try {
      response = await deps.fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(params),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error: unknown) {
      throw new TelegramNetworkError(
        hideToken(
          `Telegram Bot API is unreachable at ${connection.baseUrl}: ${causeText(error)}`,
          connection.token,
        ),
      );
    }
    let envelope: ITelegramEnvelope;
    try {
      envelope = (await response.json()) as ITelegramEnvelope;
    } catch {
      throw new TelegramNetworkError(
        `Telegram Bot API answered ${response.status} without a JSON body at ${connection.baseUrl}`,
      );
    }
    if (envelope.ok) {
      return envelope.result as T;
    }
    const code = envelope.error_code ?? response.status;
    const retryAfter = envelope.parameters?.retry_after ?? null;
    const description = hideToken(
      envelope.description ?? 'no description',
      connection.token,
    );
    if (
      retryRateLimit &&
      code === HTTP_TOO_MANY_REQUESTS &&
      retryAfter !== null &&
      retryAfter <= RATE_LIMIT_MAX_WAIT_SEC &&
      attempt < RATE_LIMIT_MAX_RETRIES
    ) {
      await deps.sleep(retryAfter * MS_PER_SECOND);
      continue;
    }
    throw new TelegramApiError(method, code, description, retryAfter);
  }
}
