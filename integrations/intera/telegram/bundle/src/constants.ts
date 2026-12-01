export const INTEGRATION_ID = 'telegram-transport';
export const INTEGRATION_NAME = 'Telegram';
export const INTEGRATION_CONTRACT = 2;
export const ICON_FILE = 'assets/icon.svg';
export const INTEGRATION_VERSION = '1.0.6';
export const DIRECT_API_KIND = 'direct_api';
export const DEFAULT_CACHE_TTL_SEC = 60;

export const TELEGRAM_PROVIDER_KEY = 'telegram';

// Transport settings (entered by the administrator).
export const BOT_TOKEN_SETTING = 'bot_token';
export const API_BASE_URL_SETTING = 'api_base_url';
export const DEFAULT_API_BASE_URL = 'https://api.telegram.org';

// Recipient settings: the link step and the value it returns.
export const CHAT_LINK_SETTING = 'chat';
export const CHAT_ID_SETTING = 'chat_id';

/** Base of the deep link the user opens the bot with. */
export const TELEGRAM_DEEP_LINK_BASE = 'https://t.me';

/** Lifetime of a link URL; Core caps it with its own limit anyway. */
export const LINK_TTL_MS = 15 * 60 * 1000;

// Telegram accepts up to 64 characters [A-Za-z0-9_-] in the start parameter.
export const START_PARAMETER_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
// Command sent by the deep link: "/start <token>" (in a group, "/start@bot <token>").
export const START_COMMAND_PATTERN =
  /^\/start(?:@[A-Za-z0-9_]+)?\s+([A-Za-z0-9_-]{1,64})\s*$/;
export const BOT_TOKEN_PATTERN = /^\d+:[A-Za-z0-9_-]+$/;
export const PRIVATE_CHAT_TYPE = 'private';

/** getUpdates long-poll timeout; shorter than the Core timeout of the pollInbound hook. */
export const LONG_POLL_TIMEOUT_SEC = 10;
/** Extra time for the answer on top of the long poll. */
export const REQUEST_TIMEOUT_MARGIN_MS = 10_000;
/** Timeout of a regular Bot API request. */
export const REQUEST_TIMEOUT_MS = 20_000;

// 429 handling: wait retry_after when it is short enough, at most N times.
export const RATE_LIMIT_MAX_RETRIES = 2;
export const RATE_LIMIT_MAX_WAIT_SEC = 10;

// Bot name the recipients see: "INTERA · <company>".
export const BOT_NAME_PRODUCT = 'INTERA';
export const BOT_NAME_SEPARATOR = ' · ';
/** Telegram limit on the bot name length (setMyName), in UTF-16 code units. */
export const TELEGRAM_BOT_NAME_MAX_LENGTH = 64;
/**
 * Timeout of getMyName / setMyName: together with getMe the rename fits into
 * the Core connection-test budget (30 s) and can never fail the test.
 */
export const BOT_NAME_REQUEST_TIMEOUT_MS = 4_000;
/** If getMe took longer than this, skip the rename: it would not fit into the test budget. */
export const BOT_NAME_START_DEADLINE_MS = 20_000;

/** Telegram limit on the message text length. */
export const TELEGRAM_MESSAGE_MAX_LENGTH = 4096;
export const TRUNCATION_MARK = '…';

export const MS_PER_SECOND = 1000;

// Bot API error codes (same as the HTTP statuses).
export const HTTP_BAD_REQUEST = 400;
export const HTTP_UNAUTHORIZED = 401;
export const HTTP_FORBIDDEN = 403;
export const HTTP_NOT_FOUND = 404;
export const HTTP_CONFLICT = 409;
export const HTTP_TOO_MANY_REQUESTS = 429;
