import {
  API_BASE_URL_SETTING,
  BOT_TOKEN_SETTING,
  DEFAULT_API_BASE_URL,
  DEFAULT_CACHE_TTL_SEC,
  DIRECT_API_KIND,
  ICON_FILE,
  INTEGRATION_CONTRACT,
  INTEGRATION_ID,
  INTEGRATION_NAME,
  INTEGRATION_VERSION,
  SLACK_PROVIDER_KEY,
  SLACK_USER_ID_SETTING,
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
    'Sends personal INTERA notifications to Slack direct messages through your own Slack app. ' +
    'Uses outbound HTTPS only with minimal bot scopes (chat:write, im:write).',
  iconFile: ICON_FILE,
  setup_guide: SETUP_GUIDE,
  messaging_transport_providers: [
    {
      key: SLACK_PROVIDER_KEY,
      name: 'Slack',
      description: {
        en: 'Personal notifications via your own Slack app. Outbound HTTPS only, no public address needed.',
        ru: 'Персональные уведомления через ваше приложение Slack. Только исходящий HTTPS, публичный адрес не нужен.',
      },
      global_settings: [
        {
          name: BOT_TOKEN_SETTING,
          label: {
            en: 'Bot User OAuth Token',
            ru: 'Токен бота (Bot User OAuth Token)',
          },
          description: {
            en: 'Starts with xoxb-. Issued in Slack under OAuth & Permissions after installing the app.',
            ru: 'Начинается с xoxb-. Выдаётся в Slack в разделе OAuth & Permissions после установки приложения.',
          },
          kind: 'secret',
          required: true,
        },
        {
          name: API_BASE_URL_SETTING,
          label: { en: 'Slack API address', ru: 'Адрес Slack API' },
          description: {
            en: 'Leave the default unless Slack Web API requests go through a proxy.',
            ru: 'Оставьте по умолчанию, если запросы к Slack Web API не идут через прокси.',
          },
          kind: 'string',
          defaultValue: DEFAULT_API_BASE_URL,
        },
      ],
      user_settings: [
        {
          name: SLACK_USER_ID_SETTING,
          label: { en: 'Slack Member ID', ru: 'Slack Member ID' },
          description: {
            en: 'Open your profile in Slack, click the more menu (⋮) and choose Copy member ID (e.g. U0123ABCD).',
            ru: 'Откройте свой профиль в Slack, нажмите меню «Ещё» (⋮) и выберите «Копировать ID участника» (например, U0123ABCD).',
          },
          kind: 'string',
          required: true,
        },
      ],
    },
  ],
};
