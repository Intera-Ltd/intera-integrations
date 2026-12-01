import type { TManifestText } from './types';

/**
 * Setup instructions Core shows next to the transport settings (`setup_guide`
 * of the manifest, markdown without HTML). A short version of "Connect a bot"
 * in the README. Every list item is one line: the Core renderer does not join
 * wrapped lines into one item.
 */
export const SETUP_GUIDE: TManifestText = {
  en: [
    '1. In Telegram, open [@BotFather](https://t.me/BotFather), send `/newbot` and choose a name for the bot.',
    '2. Paste the token BotFather sends you and click **Check connection**.',
    '3. Users link their Telegram in their profile, under **Notifications**.',
    '',
    'One bot per INTERA installation.',
  ].join('\n'),
  ru: [
    '1. В Telegram откройте [@BotFather](https://t.me/BotFather), отправьте `/newbot` и придумайте имя бота.',
    '2. Вставьте токен, который пришлёт BotFather, и нажмите **Проверить подключение**.',
    '3. Пользователи привязывают свой Telegram в профиле, в разделе **Уведомления**.',
    '',
    'Один бот — на одну установку INTERA.',
  ].join('\n'),
};
