import {
  API_BASE_URL_SETTING,
  BOT_TOKEN_SETTING,
  CHAT_LINK_SETTING,
  DEFAULT_API_BASE_URL,
  DEFAULT_CACHE_TTL_SEC,
  DIRECT_API_KIND,
  ICON_FILE,
  INTEGRATION_CONTRACT,
  INTEGRATION_ID,
  INTEGRATION_NAME,
  INTEGRATION_VERSION,
  TELEGRAM_PROVIDER_KEY,
} from './constants';
import { SETUP_GUIDE } from './setup-guide';
import type { IIntegrationManifest } from './types';

export const manifest: IIntegrationManifest = {
  id: INTEGRATION_ID,
  name: INTEGRATION_NAME,
  version: INTEGRATION_VERSION,
  compatibility: { integration_contract: INTEGRATION_CONTRACT },
  kind: DIRECT_API_KIND,
  capabilities: [],
  defaultCacheTtlSec: DEFAULT_CACHE_TTL_SEC,
  author: 'Intera',
  description:
    'Sends INTERA notifications through your own Telegram bot. ' +
    'Works without a public address: the bot reads incoming messages by long polling.',
  // Telegram logo in its brand colour; the build copies assets/ into dist/.
  iconFile: ICON_FILE,
  setup_guide: SETUP_GUIDE,
  messaging_transport_providers: [
    {
      key: TELEGRAM_PROVIDER_KEY,
      name: 'Telegram',
      description: {
        en: 'Notifications from your own Telegram bot. Works without a public address.',
        ru: 'Уведомления через ваш собственный Telegram-бот. Публичный адрес не нужен.',
      },
      global_settings: [
        {
          name: BOT_TOKEN_SETTING,
          label: {
            en: 'Bot token (from @BotFather)',
            ru: 'Токен бота (выдаёт @BotFather)',
          },
          kind: 'secret',
          required: true,
        },
        {
          // A self-hosted Bot API server or a proxy; empty means the official address.
          name: API_BASE_URL_SETTING,
          label: { en: 'Bot API address', ru: 'Адрес Bot API' },
          kind: 'string',
          defaultValue: DEFAULT_API_BASE_URL,
        },
      ],
      user_settings: [
        {
          name: CHAT_LINK_SETTING,
          label: { en: 'Telegram account', ru: 'Аккаунт Telegram' },
          kind: 'user_link',
        },
      ],
    },
  ],
};
