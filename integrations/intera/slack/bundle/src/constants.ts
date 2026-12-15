import type { TMessagingMessageSeverity } from './types';

export const INTEGRATION_ID = 'slack-transport';
export const INTEGRATION_NAME = 'Slack';
export const INTEGRATION_CONTRACT = 2;
export const ICON_FILE = 'assets/icon.svg';
export const INTEGRATION_VERSION = '1.0.1';
export const DIRECT_API_KIND = 'direct_api';
export const DEFAULT_CACHE_TTL_SEC = 60;

export const SLACK_PROVIDER_KEY = 'slack';

// Transport settings (entered by the administrator).
export const BOT_TOKEN_SETTING = 'bot_token';
export const API_BASE_URL_SETTING = 'api_base_url';
export const DEFAULT_API_BASE_URL = 'https://slack.com/api';

// Recipient settings (entered by each user in their profile).
export const SLACK_USER_ID_SETTING = 'slack_user_id';

/** Minimum Slack bot OAuth scopes needed to open DMs and post messages. */
export const REQUIRED_BOT_SCOPES = ['chat:write', 'im:write'] as const;

/** Slack Bot User OAuth Token prefix and character set. */
export const BOT_TOKEN_PATTERN = /^xoxb-[A-Za-z0-9-]+$/;

/** Slack Member ID: workspace user (`U...`) or Enterprise Grid user (`W...`). */
export const SLACK_USER_ID_PATTERN = /^[UW][A-Z0-9]{6,32}$/;

/** Per-request timeout cap for a Slack Web API call. */
export const REQUEST_TIMEOUT_MS = 15_000;
/**
 * Total time budget for a single hook call (`testTransport` / `sendMessage`),
 * leaving headroom under Core's 30 s timeout so Core does not retry an
 * in-flight delivery and produce duplicates.
 */
export const HOOK_BUDGET_MS = 25_000;
/** Minimum remaining budget required to start a follow-up request or retry. */
export const MIN_REQUEST_TIMEOUT_MS = 2_000;

// HTTP 429 handling: wait Retry-After when short enough, at most N times.
export const RATE_LIMIT_MAX_RETRIES = 2;
export const RATE_LIMIT_MAX_WAIT_SEC = 10;

/** Upper bound on in-memory cached DM channel IDs per messaging process. */
export const DM_CACHE_MAX_ENTRIES = 10_000;

// Slack mrkdwn & fallback text limits (UTF-16 code units).
export const SLACK_TITLE_MAX_LENGTH = 300;
export const SLACK_SECTION_MAX_LENGTH = 3000;
export const SLACK_FALLBACK_MAX_LENGTH = 4000;
export const TRUNCATION_MARK = '…';

export const OPEN_IN_INTERA_LABEL = 'Open in INTERA';

export const SEVERITY_STYLES: Readonly<
  Record<TMessagingMessageSeverity, { color: string; label: string }>
> = {
  info: { color: '#2850A0', label: 'INFO' },
  warning: { color: '#D07800', label: 'WARNING' },
  critical: { color: '#B42828', label: 'CRITICAL' },
};

export const MS_PER_SECOND = 1000;

export const HTTP_UNAUTHORIZED = 401;
export const HTTP_NOT_FOUND = 404;
export const HTTP_TOO_MANY_REQUESTS = 429;
export const HTTP_SERVER_ERROR = 500;
