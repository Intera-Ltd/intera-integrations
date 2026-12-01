import type { TManifestText } from './types';

/**
 * Setup instructions Core shows next to the transport settings (`setup_guide`
 * of the manifest, markdown without HTML). A short version of "Connect a bot"
 * in the README. Every list item is one line: the Core renderer does not join
 * wrapped lines into one item.
 */
export const SETUP_GUIDE: TManifestText = {
  en: [
    '1. In Telegram, open [@BotFather](https://t.me/BotFather) and send `/newbot`.',
    '2. Enter a display name for the bot (for example, "INTERA notifications"). After a successful connection check INTERA renames the bot to "INTERA · <company name>" by itself.',
    '3. Enter the bot username: Latin letters, ending in `bot` (for example, `acme_intera_bot`).',
    '4. BotFather replies with a token like `123456789:AA...`. It is the bot password: do not publish it or forward it in chats.',
    '5. Paste the token into the **Bot token** field and press **Check connection**: INTERA shows the bot name.',
    '6. Each user links their Telegram in the profile, in the notifications section: opens the link or scans the QR code with the phone and presses **Start** in the chat with the bot.',
    '',
    "Create a separate bot for every INTERA installation (production, staging, local): two connections with one token get in each other's way. If the bot had a webhook set up before, delete it (`https://api.telegram.org/bot<token>/deleteWebhook`), otherwise INTERA receives no messages.",
  ].join('\n'),
  ru: [
    '1. Откройте в Telegram [@BotFather](https://t.me/BotFather) и отправьте `/newbot`.',
    '2. Введите отображаемое имя бота (например, «Уведомления INTERA»). После успешной проверки подключения INTERA сама переименует бота в «INTERA · <название компании>».',
    '3. Введите username бота: латиницей, в конце обязательно `bot` (например, `acme_intera_bot`).',
    '4. BotFather пришлёт токен вида `123456789:AA...`. Это пароль бота: не публикуйте его и не пересылайте в чатах.',
    '5. Вставьте токен в поле **Токен бота** и нажмите **Проверить подключение**: INTERA покажет имя бота.',
    '6. Каждый пользователь привязывает свой Telegram в профиле, в разделе уведомлений: открывает ссылку или сканирует QR-код телефоном и нажимает **Start** в чате с ботом.',
    '',
    'Заведите отдельного бота для каждой установки INTERA (рабочая, тестовая, локальная): два подключения с одним токеном мешают друг другу. Если у бота раньше был настроен webhook, удалите его (`https://api.telegram.org/bot<токен>/deleteWebhook`), иначе INTERA не получит сообщения.',
  ].join('\n'),
};
