import {
  HTTP_BAD_REQUEST,
  HTTP_CONFLICT,
  HTTP_FORBIDDEN,
  HTTP_NOT_FOUND,
  HTTP_TOO_MANY_REQUESTS,
  HTTP_UNAUTHORIZED,
} from './constants';
import {
  TelegramApiError,
  TelegramNetworkError,
  TelegramSettingsError,
} from './telegram-api';
import type {
  TMessagingSendFailureKind,
  TMessagingTransportFailureReason,
} from './types';

/** Telegram error text an administrator can act on; never contains the bot token. */
export function describeTelegramError(error: unknown): string {
  if (error instanceof TelegramNetworkError) {
    return error.message;
  }
  if (!(error instanceof TelegramApiError)) {
    return error instanceof Error ? error.message : String(error);
  }
  const { errorCode, description } = error;
  switch (errorCode) {
    case HTTP_UNAUTHORIZED:
      return 'Telegram rejected the bot token. Copy it again from @BotFather.';
    case HTTP_NOT_FOUND:
      return 'Telegram did not recognise the bot token or the Bot API address. Check both.';
    case HTTP_FORBIDDEN:
      if (/blocked/i.test(description)) {
        return 'The user has blocked the bot in Telegram. Unblock it and link the account again.';
      }
      if (/deactivated/i.test(description)) {
        return 'The Telegram account of the user has been deleted.';
      }
      return `Telegram refused to deliver: ${description}`;
    case HTTP_BAD_REQUEST:
      if (/chat not found/i.test(description)) {
        return 'Telegram chat not found. Link the Telegram account again.';
      }
      return `Telegram rejected the request: ${description}`;
    case HTTP_CONFLICT:
      if (/webhook/i.test(description)) {
        return 'The bot has a webhook set, so its messages cannot be read. Remove the webhook or use a separate bot.';
      }
      return 'Another program reads messages of this bot. Each INTERA installation needs its own bot.';
    case HTTP_TOO_MANY_REQUESTS:
      return error.retryAfterSec !== null
        ? `Telegram rate limit reached. Retry after ${error.retryAfterSec} s.`
        : 'Telegram rate limit reached. Retry later.';
    default:
      return `Telegram API error ${errorCode}: ${description}`;
  }
}

/**
 * The reason code for Core: with it the administrator sees the text in their
 * own language (the English text of {@link describeTelegramError} stays the
 * fallback). Errors without a code of their own (403, 400, others) give `null`.
 */
export function telegramFailureReason(
  error: unknown,
): TMessagingTransportFailureReason | null {
  if (error instanceof TelegramSettingsError) {
    return error.reason;
  }
  if (error instanceof TelegramNetworkError) {
    return 'unreachable';
  }
  if (!(error instanceof TelegramApiError)) {
    return null;
  }
  switch (error.errorCode) {
    case HTTP_UNAUTHORIZED:
      return 'credentials_rejected';
    case HTTP_NOT_FOUND:
      return 'not_found';
    case HTTP_CONFLICT:
      return /webhook/i.test(error.description) ? 'webhook_set' : 'in_use';
    case HTTP_TOO_MANY_REQUESTS:
      return 'rate_limited';
    default:
      return null;
  }
}

/**
 * Whose failure a send error is; Core decides what to do from it:
 * - the token or the Bot API address is wrong (401/404) — `permanent`: the
 *   transport itself is broken, retrying is pointless;
 * - the bot is blocked, the account is deleted (403), the chat is not found
 *   (400) — `recipient`: only this person is unreachable, the transport works;
 * - anything else (network, 429, 5xx, other 400) — `temporary`, Core retries.
 */
export function classifyTelegramFailure(
  error: unknown,
): TMessagingSendFailureKind {
  if (!(error instanceof TelegramApiError)) {
    return 'temporary';
  }
  switch (error.errorCode) {
    case HTTP_UNAUTHORIZED:
    case HTTP_NOT_FOUND:
      return 'permanent';
    case HTTP_FORBIDDEN:
      return 'recipient';
    case HTTP_BAD_REQUEST:
      return /chat not found|user not found|peer_id_invalid/i.test(
        error.description,
      )
        ? 'recipient'
        : 'temporary';
    default:
      return 'temporary';
  }
}
