import {
  DM_CACHE_MAX_ENTRIES,
  HOOK_BUDGET_MS,
  MIN_REQUEST_TIMEOUT_MS,
  REQUEST_TIMEOUT_MS,
  REQUIRED_BOT_SCOPES,
  SLACK_USER_ID_PATTERN,
  SLACK_USER_ID_SETTING,
} from './constants';
import {
  classifySlackFailure,
  describeSlackError,
  slackFailureReason,
} from './errors';
import { buildSlackMessagePayload } from './format';
import {
  SlackApiError,
  SlackNetworkError,
  callSlack,
  connectionOf,
  defaultSlackDeps,
  type ISlackConnection,
  type ISlackDeps,
} from './slack-api';
import type {
  IMessagingTransportProviderHooks,
  TMessagingTransportSettings,
} from './types';

interface ISlackAuthTestResponse {
  team?: string;
  team_id?: string;
  user?: string;
  user_id?: string;
  bot_id?: string;
}

interface ISlackConversationsOpenResponse {
  channel?: { id?: string };
}

interface ISlackPostMessageResponse {
  channel?: string;
  ts?: string;
}

const STALE_CHANNEL_ERRORS: ReadonlySet<string> = new Set([
  'channel_not_found',
  'is_archived',
]);

/** Hooks of the Slack provider; dependencies can be replaced in unit tests. */
export function createSlackTransport(
  deps: ISlackDeps = defaultSlackDeps,
): IMessagingTransportProviderHooks {
  // Keyed by baseUrl + sha256(token) + slackUserId so token or member changes miss automatically.
  const dmChannelCache = new Map<string, string>();

  function setCachedChannel(cacheKey: string, channelId: string): void {
    if (dmChannelCache.size >= DM_CACHE_MAX_ENTRIES && !dmChannelCache.has(cacheKey)) {
      const oldest = dmChannelCache.keys().next().value;
      if (oldest !== undefined) {
        dmChannelCache.delete(oldest);
      }
    }
    dmChannelCache.set(cacheKey, channelId);
  }

  async function openDmChannel(
    connection: ISlackConnection,
    slackUserId: string,
    cacheKey: string,
    deadlineMs: number,
  ): Promise<string> {
    const { data } = await callSlack<ISlackConversationsOpenResponse>(
      deps,
      connection,
      'conversations.open',
      { users: slackUserId },
      REQUEST_TIMEOUT_MS,
      deadlineMs,
    );
    const channelId = data.channel?.id?.trim();
    if (!channelId) {
      throw new SlackApiError('conversations.open', 200, 'channel_not_found', null);
    }
    setCachedChannel(cacheKey, channelId);
    return channelId;
  }

  async function postToChannel(
    connection: ISlackConnection,
    channelId: string,
    payload: ReturnType<typeof buildSlackMessagePayload>,
    deadlineMs: number,
  ): Promise<ISlackPostMessageResponse> {
    const { data } = await callSlack<ISlackPostMessageResponse>(
      deps,
      connection,
      'chat.postMessage',
      { ...payload, channel: channelId },
      REQUEST_TIMEOUT_MS,
      deadlineMs,
    );
    return data;
  }

  return {
    async testTransport({ globalSettings }) {
      const deadlineMs = deps.now() + HOOK_BUDGET_MS;
      try {
        const connection = connectionOf(globalSettings);
        const { data, scopes } = await callSlack<ISlackAuthTestResponse>(
          deps,
          connection,
          'auth.test',
          {},
          REQUEST_TIMEOUT_MS,
          deadlineMs,
        );
        if (scopes !== null) {
          const granted = new Set(scopes);
          const missing = REQUIRED_BOT_SCOPES.filter((scope) => !granted.has(scope));
          if (missing.length > 0) {
            throw new SlackApiError(
              'auth.test',
              200,
              'missing_scope',
              null,
              missing.join(', '),
              scopes.join(', '),
            );
          }
        }
        return { detail: formatTestDetail(data) };
      } catch (error: unknown) {
        throw readable(error);
      }
    },

    async sendMessage({ globalSettings, userSettings, message }) {
      const deadlineMs = deps.now() + HOOK_BUDGET_MS;
      let connection: ISlackConnection;
      try {
        connection = connectionOf(globalSettings);
      } catch (error: unknown) {
        return {
          ok: false,
          error: describeSlackError(error),
          failure: classifySlackFailure(error),
        };
      }

      const recipient = parseSlackUserId(userSettings);
      if (!recipient.ok) {
        return {
          ok: false,
          error: recipient.error,
          failure: 'recipient',
        };
      }

      const slackUserId = recipient.userId;
      const cacheKey = `${connection.baseUrl}\0${connection.tokenKey}\0${slackUserId}`;

      try {
        const cachedChannelId = dmChannelCache.get(cacheKey);
        let channelId =
          cachedChannelId ??
          (await openDmChannel(connection, slackUserId, cacheKey, deadlineMs));
        let sent: ISlackPostMessageResponse;

        try {
          sent = await postToChannel(
            connection,
            channelId,
            buildSlackMessagePayload(channelId, message),
            deadlineMs,
          );
        } catch (error: unknown) {
          if (
            cachedChannelId !== undefined &&
            error instanceof SlackApiError &&
            STALE_CHANNEL_ERRORS.has(error.errorCode)
          ) {
            dmChannelCache.delete(cacheKey);
            if (deadlineMs - deps.now() < MIN_REQUEST_TIMEOUT_MS * 2) {
              throw new SlackNetworkError(
                'Slack DM channel refresh exceeded the time budget',
              );
            }
            channelId = await openDmChannel(
              connection,
              slackUserId,
              cacheKey,
              deadlineMs,
            );
            sent = await postToChannel(
              connection,
              channelId,
              buildSlackMessagePayload(channelId, message),
              deadlineMs,
            );
          } else {
            throw error;
          }
        }

        const refChannel = sent.channel ?? channelId;
        const externalReference =
          typeof sent.ts === 'string' && sent.ts.length > 0
            ? `${refChannel}:${sent.ts}`
            : refChannel;
        return { ok: true, externalReference };
      } catch (error: unknown) {
        return {
          ok: false,
          error: describeSlackError(error),
          failure: classifySlackFailure(error),
        };
      }
    },
  };
}

function readable(error: unknown): Error {
  const result: Error & { reason?: string; retryAfterSec?: number } = new Error(
    describeSlackError(error),
  );
  const reason = slackFailureReason(error);
  if (reason !== null) {
    result.reason = reason;
  }
  if (error instanceof SlackApiError && error.retryAfterSec !== null) {
    result.retryAfterSec = error.retryAfterSec;
  }
  return result;
}

function parseSlackUserId(
  settings: TMessagingTransportSettings,
): { ok: true; userId: string } | { ok: false; error: string } {
  const raw = settings[SLACK_USER_ID_SETTING];
  if (typeof raw !== 'string' || raw.trim() === '') {
    return {
      ok: false,
      error: 'Slack Member ID is not configured yet.',
    };
  }
  const userId = raw.trim();
  if (!SLACK_USER_ID_PATTERN.test(userId)) {
    return {
      ok: false,
      error:
        'Slack Member ID looks wrong: expected an ID starting with U or W (use "Copy member ID" in your Slack profile).',
    };
  }
  return { ok: true, userId };
}

function formatTestDetail(data: ISlackAuthTestResponse): string {
  const workspaceName = data.team?.trim();
  const workspaceId = data.team_id?.trim();
  const botUser = data.user?.trim();
  const botUserId = data.user_id?.trim();

  const workspacePart = workspaceName
    ? workspaceId
      ? `Workspace «${workspaceName}» (${workspaceId})`
      : `Workspace «${workspaceName}»`
    : workspaceId
      ? `Workspace ${workspaceId}`
      : 'Slack workspace';

  const botPart = botUser
    ? botUserId
      ? `bot @${botUser} (${botUserId})`
      : `bot @${botUser}`
    : botUserId
      ? `bot ${botUserId}`
      : null;

  return botPart ? `${workspacePart}, ${botPart}` : workspacePart;
}
