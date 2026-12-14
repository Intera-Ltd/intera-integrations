import type { TManifestText } from './types';

/**
 * Setup instructions Core shows next to the transport settings (`setup_guide`
 * of the manifest, markdown without HTML). Every list item stays on one line:
 * the Core renderer does not join wrapped lines into one item.
 */
export const SETUP_GUIDE: TManifestText = {
  en: [
    '1. Open [Slack App Management](https://api.slack.com/apps), create a new app **From a manifest** with bot scopes `chat:write` and `im:write` (Messages tab enabled in read-only mode), and install it to your workspace.',
    '2. Copy the **Bot User OAuth Token** (`xoxb-...`) from **OAuth & Permissions**, paste it below and click **Connect**.',
    '3. Users enter their **Slack Member ID** (`Copy member ID` in Slack profile) in INTERA under **Profile → Notifications**.',
    '',
    'Outbound HTTPS only: INTERA does not need a public address and never reads Slack messages.',
  ].join('\n'),
  ru: [
    '1. Откройте [Slack App Management](https://api.slack.com/apps), создайте приложение **From a manifest** с правами бота `chat:write` и `im:write` (вкладка Messages в режиме только чтения) и установите его в рабочее пространство.',
    '2. Скопируйте **Bot User OAuth Token** (`xoxb-...`) из раздела **OAuth & Permissions**, вставьте ниже и нажмите **Подключить**.',
    '3. Пользователи указывают свой **Slack Member ID** («Копировать ID участника» в профиле Slack) в INTERA в разделе **Профиль → Уведомления**.',
    '',
    'Только исходящий HTTPS: публичный адрес INTERA не нужен, сообщения из Slack не читаются.',
  ].join('\n'),
};
