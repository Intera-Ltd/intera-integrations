import {
  HTTP_NOT_FOUND,
  HTTP_SERVER_ERROR,
  HTTP_TOO_MANY_REQUESTS,
  HTTP_UNAUTHORIZED,
} from './constants';
import {
  SlackApiError,
  SlackNetworkError,
  SlackSettingsError,
} from './slack-api';
import type {
  TMessagingSendFailureKind,
  TMessagingTransportFailureReason,
} from './types';

const AUTH_ERROR_CODES: ReadonlySet<string> = new Set([
  'invalid_auth',
  'not_authed',
  'token_revoked',
  'token_expired',
  'account_inactive',
  'ekm_access_denied',
]);

const PERMANENT_CONFIG_ERROR_CODES: ReadonlySet<string> = new Set([
  ...AUTH_ERROR_CODES,
  'missing_scope',
  'app_disabled',
  'not_allowed_token_type',
  'team_access_not_granted',
]);

const RECIPIENT_ERROR_CODES: ReadonlySet<string> = new Set([
  'user_not_found',
  'users_not_found',
  'invalid_users',
  'user_not_visible',
  'user_disabled',
  'cannot_dm_bot',
  'cant_dm_user',
  'is_archived',
  'channel_not_found',
  'not_in_channel',
  'restricted_action',
]);

/** Clear, actionable error text; never contains the bot token. */
export function describeSlackError(error: unknown): string {
  if (error instanceof SlackSettingsError || error instanceof SlackNetworkError) {
    return error.message;
  }
  if (!(error instanceof SlackApiError)) {
    return error instanceof Error ? error.message : String(error);
  }
  const { errorCode, httpStatus, needed, retryAfterSec } = error;

  if (AUTH_ERROR_CODES.has(errorCode) || httpStatus === HTTP_UNAUTHORIZED) {
    if (errorCode === 'token_revoked' || errorCode === 'token_expired') {
      return 'Slack bot token was revoked or expired. Reinstall the Slack app and paste the new Bot User OAuth Token.';
    }
    if (errorCode === 'account_inactive') {
      return 'The Slack bot or workspace is inactive. Check the Slack app installation.';
    }
    return 'Slack rejected the bot token. Copy the Bot User OAuth Token (xoxb-...) from OAuth & Permissions.';
  }

  if (errorCode === 'missing_scope') {
    const scopeList = needed ?? 'chat:write, im:write';
    return `Slack bot token is missing required scope(s): ${scopeList}. Add them in the Slack app settings and reinstall the app.`;
  }

  if (errorCode === 'ratelimited' || httpStatus === HTTP_TOO_MANY_REQUESTS) {
    return retryAfterSec !== null
      ? `Slack rate limit reached. Retry after ${retryAfterSec} s.`
      : 'Slack rate limit reached. Retry later.';
  }

  if (httpStatus === HTTP_NOT_FOUND) {
    return 'Slack API endpoint was not found. Check the Slack API address.';
  }

  if (
    errorCode === 'user_not_found' ||
    errorCode === 'users_not_found' ||
    errorCode === 'invalid_users' ||
    errorCode === 'user_not_visible'
  ) {
    return 'Slack user not found in this workspace. Check the Slack Member ID in your profile.';
  }

  if (
    errorCode === 'user_disabled' ||
    errorCode === 'cannot_dm_bot' ||
    errorCode === 'cant_dm_user' ||
    errorCode === 'restricted_action'
  ) {
    return 'Slack refused to open or send a direct message to this user. Check that the Slack account is active and allows bot DMs.';
  }

  if (
    errorCode === 'channel_not_found' ||
    errorCode === 'is_archived' ||
    errorCode === 'not_in_channel'
  ) {
    return 'Slack direct message channel is unavailable. Check the Slack Member ID and try again.';
  }

  if (httpStatus >= HTTP_SERVER_ERROR) {
    return `Slack API temporary error (HTTP ${httpStatus}). Retry later.`;
  }

  return `Slack API error (${errorCode}).`;
}

/**
 * Failure reason code for Core to localize connection-test errors; English
 * text from {@link describeSlackError} stays the fallback.
 */
export function slackFailureReason(
  error: unknown,
): TMessagingTransportFailureReason | null {
  if (error instanceof SlackSettingsError) {
    return error.reason;
  }
  if (error instanceof SlackNetworkError) {
    return 'unreachable';
  }
  if (!(error instanceof SlackApiError)) {
    return null;
  }
  if (
    AUTH_ERROR_CODES.has(error.errorCode) ||
    error.httpStatus === HTTP_UNAUTHORIZED
  ) {
    return 'credentials_rejected';
  }
  if (error.errorCode === 'missing_scope') {
    return 'missing_scope';
  }
  if (error.httpStatus === HTTP_NOT_FOUND) {
    return 'not_found';
  }
  if (
    error.errorCode === 'ratelimited' ||
    error.httpStatus === HTTP_TOO_MANY_REQUESTS
  ) {
    return 'rate_limited';
  }
  return null;
}

/**
 * Classifies a send failure for Core's delivery worker:
 * - invalid token, revoked token, missing scopes, 401/404 -> `permanent`
 * - unknown/disabled user or unreachable DM channel -> `recipient`
 * - network, 429 rate limit, 5xx, other transient errors -> `temporary`
 */
export function classifySlackFailure(error: unknown): TMessagingSendFailureKind {
  if (error instanceof SlackSettingsError) {
    return 'permanent';
  }
  if (!(error instanceof SlackApiError)) {
    return 'temporary';
  }
  if (
    PERMANENT_CONFIG_ERROR_CODES.has(error.errorCode) ||
    error.httpStatus === HTTP_UNAUTHORIZED ||
    error.httpStatus === HTTP_NOT_FOUND
  ) {
    return 'permanent';
  }
  if (RECIPIENT_ERROR_CODES.has(error.errorCode)) {
    return 'recipient';
  }
  return 'temporary';
}
