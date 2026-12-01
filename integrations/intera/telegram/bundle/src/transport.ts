import {
  BOT_NAME_PRODUCT,
  BOT_NAME_REQUEST_TIMEOUT_MS,
  BOT_NAME_SEPARATOR,
  BOT_NAME_START_DEADLINE_MS,
  CHAT_ID_SETTING,
  LINK_TTL_MS,
  LONG_POLL_TIMEOUT_SEC,
  MS_PER_SECOND,
  PRIVATE_CHAT_TYPE,
  REQUEST_TIMEOUT_MARGIN_MS,
  REQUEST_TIMEOUT_MS,
  START_COMMAND_PATTERN,
  START_PARAMETER_PATTERN,
  TELEGRAM_BOT_NAME_MAX_LENGTH,
  TELEGRAM_DEEP_LINK_BASE,
  TELEGRAM_MESSAGE_MAX_LENGTH,
  TRUNCATION_MARK,
} from './constants';
import {
  classifyTelegramFailure,
  describeTelegramError,
  telegramFailureReason,
} from './errors';
import {
  TelegramApiError,
  callTelegram,
  connectionOf,
  defaultTelegramDeps,
  type ITelegramConnection,
  type ITelegramDeps,
} from './telegram-api';
import type {
  IMessagingInboundLink,
  IMessagingTransportMessage,
  IMessagingTransportProviderHooks,
  TMessagingTransportSettings,
} from './types';

interface ITelegramUser {
  id: number;
  is_bot: boolean;
  username?: string;
  first_name?: string;
}

interface ITelegramMessage {
  message_id: number;
  chat: { id: number; type: string };
  text?: string;
}

interface ITelegramUpdate {
  update_id: number;
  message?: ITelegramMessage;
}

/**
 * Every hook error is an `Error` with a clear message and, where possible, a
 * reason code (`reason`, plus `retryAfterSec` on 429): Core then shows the
 * text in the administrator's language.
 */
function readable(error: unknown): Error {
  const result: Error & { reason?: string; retryAfterSec?: number } = new Error(
    describeTelegramError(error),
  );
  const reason = telegramFailureReason(error);
  if (reason !== null) {
    result.reason = reason;
  }
  if (error instanceof TelegramApiError && error.retryAfterSec !== null) {
    result.retryAfterSec = error.retryAfterSec;
  }
  return result;
}

async function getBot(
  deps: ITelegramDeps,
  connection: ITelegramConnection,
): Promise<ITelegramUser & { username: string }> {
  const me = await callTelegram<ITelegramUser>(
    deps,
    connection,
    'getMe',
    {},
    REQUEST_TIMEOUT_MS,
  );
  if (!me.username) {
    throw new Error('Telegram returned a bot without a username');
  }
  return { ...me, username: me.username };
}

/**
 * Bot name for recipients: "INTERA · <company>", or "INTERA" without a
 * company. A long company name is cut to fit the Telegram limit.
 */
export function botDisplayName(installationName: string | null): string {
  const company = installationName?.trim() ?? '';
  if (company === '') {
    return BOT_NAME_PRODUCT;
  }
  // Cut by code points (never inside a surrogate pair), counting UTF-16 length.
  let name = `${BOT_NAME_PRODUCT}${BOT_NAME_SEPARATOR}`;
  for (const char of company) {
    if (name.length + char.length > TELEGRAM_BOT_NAME_MAX_LENGTH) {
      break;
    }
    name += char;
  }
  return name.trim();
}

/**
 * Sets the bot name when it differs. Telegram strictly rate-limits setMyName,
 * so the current name is read first. A failure does not break the connection
 * test: its text is returned for the administrator.
 */
async function ensureBotName(
  deps: ITelegramDeps,
  connection: ITelegramConnection,
  name: string,
): Promise<string | null> {
  try {
    const current = await callTelegram<{ name?: string }>(
      deps,
      connection,
      'getMyName',
      {},
      BOT_NAME_REQUEST_TIMEOUT_MS,
      false,
    );
    if (current?.name !== name) {
      await callTelegram<boolean>(
        deps,
        connection,
        'setMyName',
        { name },
        BOT_NAME_REQUEST_TIMEOUT_MS,
        false,
      );
    }
    return null;
  } catch (error: unknown) {
    // describeTelegramError texts are about delivery; here the raw Telegram answer is shown.
    return error instanceof TelegramApiError
      ? `Telegram ${error.method} failed: ${error.errorCode} ${error.description}`
      : describeTelegramError(error);
  }
}

function parseOffset(cursor: string | null): number | undefined {
  if (cursor === null || !/^\d+$/.test(cursor)) {
    return undefined;
  }
  const offset = Number(cursor);
  return Number.isSafeInteger(offset) ? offset : undefined;
}

function chatIdOf(settings: TMessagingTransportSettings): string | null {
  const value = settings[CHAT_ID_SETTING];
  if (typeof value === 'number' && Number.isSafeInteger(value)) {
    return String(value);
  }
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/** Plain text without parse_mode: no markup needs escaping. */
export function formatMessage(message: IMessagingTransportMessage): string {
  const parts = [message.title, message.text, message.link].filter(
    (part): part is string => typeof part === 'string' && part.trim() !== '',
  );
  const text = parts.join('\n\n');
  if (text.length <= TELEGRAM_MESSAGE_MAX_LENGTH) {
    return text;
  }
  // Keep the link whole; shorten the text before it.
  const tail = message.link ? `\n\n${message.link}` : '';
  const head = parts.slice(0, message.link ? -1 : undefined).join('\n\n');
  const room =
    TELEGRAM_MESSAGE_MAX_LENGTH - tail.length - TRUNCATION_MARK.length;
  return `${head.slice(0, Math.max(room, 0))}${TRUNCATION_MARK}${tail}`;
}

/** Links confirmed by a `/start <token>` command in a private chat with the bot. */
export function linksFromUpdates(
  updates: readonly ITelegramUpdate[],
): IMessagingInboundLink[] {
  const links: IMessagingInboundLink[] = [];
  for (const update of updates) {
    const message = update.message;
    if (!message || message.chat?.type !== PRIVATE_CHAT_TYPE) {
      continue;
    }
    const match = START_COMMAND_PATTERN.exec(message.text ?? '');
    if (match) {
      links.push({
        linkToken: match[1],
        userSettings: { [CHAT_ID_SETTING]: String(message.chat.id) },
      });
    }
  }
  return links;
}

/** Hooks of the Telegram provider; dependencies are replaced in tests. */
export function createTelegramTransport(
  deps: ITelegramDeps = defaultTelegramDeps,
): IMessagingTransportProviderHooks {
  return {
    async testTransport({ globalSettings, installationName }) {
      const started = deps.now();
      let connection: ITelegramConnection;
      let bot: ITelegramUser & { username: string };
      try {
        connection = connectionOf(globalSettings);
        bot = await getBot(deps, connection);
      } catch (error: unknown) {
        throw readable(error);
      }
      // Older Core does not pass the name; then the bot name is left alone.
      if (installationName === undefined) {
        return { detail: `Bot @${bot.username}` };
      }
      const name = botDisplayName(installationName);
      const renameError =
        deps.now() - started > BOT_NAME_START_DEADLINE_MS
          ? 'Telegram answered too slowly, try the test again'
          : await ensureBotName(deps, connection, name);
      return {
        detail:
          renameError === null
            ? `Bot @${bot.username} «${name}»`
            : `Bot @${bot.username}; the bot name was not changed to «${name}»: ${renameError}`,
      };
    },

    async beginUserLink({ globalSettings, linkToken }) {
      if (!START_PARAMETER_PATTERN.test(linkToken)) {
        throw new Error(
          'The link token does not fit a Telegram start parameter',
        );
      }
      try {
        const bot = await getBot(deps, connectionOf(globalSettings));
        const url = `${TELEGRAM_DEEP_LINK_BASE}/${encodeURIComponent(bot.username)}?start=${linkToken}`;
        return {
          url,
          expiresAt: new Date(deps.now() + LINK_TTL_MS).toISOString(),
        };
      } catch (error: unknown) {
        throw readable(error);
      }
    },

    async pollInbound({ globalSettings, cursor }) {
      const offset = parseOffset(cursor);
      try {
        const updates = await callTelegram<ITelegramUpdate[]>(
          deps,
          connectionOf(globalSettings),
          'getUpdates',
          {
            ...(offset !== undefined && { offset }),
            timeout: LONG_POLL_TIMEOUT_SEC,
            allowed_updates: ['message'],
          },
          LONG_POLL_TIMEOUT_SEC * MS_PER_SECOND + REQUEST_TIMEOUT_MARGIN_MS,
        );
        const list = Array.isArray(updates) ? updates : [];
        const lastId = list.reduce(
          (max, update) => Math.max(max, update.update_id),
          -1,
        );
        // The next offset confirms to Telegram everything read so far.
        const next = lastId >= 0 ? String(lastId + 1) : cursor;
        return { linked: linksFromUpdates(list), cursor: next };
      } catch (error: unknown) {
        throw readable(error);
      }
    },

    async sendMessage({ globalSettings, userSettings, message }) {
      const chatId = chatIdOf(userSettings);
      if (chatId === null) {
        return {
          ok: false,
          error: 'The Telegram account is not linked yet',
          failure: 'recipient',
        };
      }
      try {
        const sent = await callTelegram<ITelegramMessage>(
          deps,
          connectionOf(globalSettings),
          'sendMessage',
          {
            chat_id: chatId,
            text: formatMessage(message),
            link_preview_options: { is_disabled: true },
          },
          REQUEST_TIMEOUT_MS,
        );
        return { ok: true, externalReference: String(sent.message_id) };
      } catch (error: unknown) {
        return {
          ok: false,
          error: describeTelegramError(error),
          failure: classifyTelegramFailure(error),
        };
      }
    },
  };
}
