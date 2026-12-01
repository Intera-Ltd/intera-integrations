# Telegram

Sends INTERA notifications to Telegram through **your own bot**. INTERA does
not need a public address: the bot reads its incoming messages itself (long
polling with `getUpdates`), so the integration also works in a closed network
that can reach `api.telegram.org`.

The bundle has no runtime dependencies: Bot API calls go through the built-in
`fetch` of Node.

| | |
| --- | --- |
| Catalog id | `intera.telegram` |
| Runtime id | `telegram-transport` |
| Version | 1.0.6 |
| Integration Contract | 2 |
| Lowest INTERA version | 0.5.273 |
| License | Apache-2.0 |
| Deployment | Bundle-only (`deployment.type: none`) |

The runtime id is the id of the Telegram transport that shipped with INTERA
before the Integration Library. Keeping it lets Marketplace adopt existing
Telegram connections instead of creating new ones.

## What it does

The bundle exports no data sources. It declares one messaging transport
provider, `telegram`.

Transport settings (filled in by an administrator):

| Field | Kind | Required | Description |
| --- | --- | --- | --- |
| `bot_token` | `secret` | yes | Bot token from @BotFather. Stored encrypted by INTERA. |
| `api_base_url` | `string` | no | Bot API address, `https://api.telegram.org` by default. Change it only for a self-hosted Bot API server or a proxy. |

User setting: `chat` is a link step (`user_link`). After linking INTERA stores
the user's `chat_id`.

Hooks (`messagingTransports.telegram`):

| Hook | Bot API calls | Result |
| --- | --- | --- |
| `testTransport` | `getMe`, `getMyName`, `setMyName` | Bot name (`Bot @my_bot «INTERA · Acme»`), so the administrator sees which bot is connected; the bot is renamed after the company |
| `beginUserLink` | `getMe` | Link `https://t.me/<bot>?start=<link token>`, valid for 15 minutes; INTERA shows it with a QR code |
| `pollInbound` | `getUpdates` (long polling, 10 s) | Links from `/start <token>` messages in a private chat with the bot: the token and the `chat_id`; the cursor is the next `offset` |
| `sendMessage` | `sendMessage` | Plain text: title, text and a link into INTERA (when INTERA has a public address) |

Messages are sent without `parse_mode`, so `<`, `&`, `*` and `_` in the text
need no escaping and are shown as they are. A text longer than 4096
characters is shortened; the link is always kept whole.

Telegram errors are turned into clear messages and never contain the bot
token:

- 401 / 404: wrong bot token or Bot API address;
- 403 "bot was blocked by the user": the user blocked the bot;
- 400 "chat not found": the chat is gone, the account has to be linked again;
- 409: the bot has a webhook, or another program (for example, another INTERA
  installation) already reads this bot;
- 429: Telegram rate limit. When `retry_after` is 10 seconds or less the
  request is repeated after the pause (up to two times); otherwise the
  delivery fails with the time to retry after, and INTERA retries on its own
  schedule.

Every send error has a kind (`failure` in the `sendMessage` result) that tells
INTERA what to do:

- `permanent` (401 / 404): the transport itself is broken; no retries, the
  error shows in the transport status and administrators are notified;
- `recipient` (403, 400 "chat not found", account not linked): only this
  person is unreachable; no retries, the error shows in their profile, the
  transport stays healthy;
- `temporary` (network, 429, 5xx, other 400): INTERA retries on its schedule.

Since 1.0.5 an error of the connection test or of the link start also carries
a reason code (`reason`): `credentials_rejected` (401), `not_found` (404),
`webhook_set` / `in_use` (409), `rate_limited` (429, with `retryAfterSec`),
`unreachable` (network), `credentials_invalid` / `address_invalid` (a bad
token or address in the settings). INTERA shows the reason in the
administrator's language by this code; the English text above is the
fallback. An INTERA version that does not read the code shows the English
text as before.

## Bot name

Every successful connection test names the bot `INTERA · <company>`. INTERA
passes the company name of the installation; without one the bot is named
`INTERA`. A long company name is cut to the Telegram limit of 64 characters.
To stay within the Telegram limit on renames, the bundle reads the current
name first (`getMyName`) and calls `setMyName` only when it differs. If
Telegram refuses (for example, a 429 for several hours), the test still
passes and the administrator sees the reason next to the bot name.

The rename runs on every successful test, including the test before a
connection is saved: if saving then fails, the bot is already renamed.

## Connect a bot

1. In Telegram, open [@BotFather](https://t.me/BotFather) and send `/newbot`.
2. Enter any display name (INTERA renames the bot to `INTERA · <company>`
   after the connection test), then a username in Latin letters that ends in
   `bot` (for example, `acme_intera_bot`).
3. BotFather replies with a token like `123456789:AA...`. It is the bot
   password: do not publish it or forward it in chats.
4. Optional: `/setdescription` and `/setuserpic` set the description and the
   picture users see before they press **Start**.
5. In INTERA open **Integrations → Connections → Add integration → Telegram**,
   paste the token into **Bot token** and press **Check connection**: INTERA
   shows the bot name. Create the connection.
6. Each user links their Telegram account in the notifications section of
   their profile: opens the link or scans the QR code with the phone and
   presses **Start** in the chat with the bot. A few seconds later the channel
   is linked.

The link is single-use and valid for 15 minutes; if it expires, start linking
again. If a user blocks the bot, delivery to that user fails with "The user
has blocked the bot" (no retries, the transport stays healthy) and the error
shows in their profile: unblock the bot and link the account again.

## Limitations

- **One bot per INTERA installation** (production, staging, local). Telegram
  hands the updates of a bot to one reader only: two installations with the
  same token get in each other's way (error 409).
- **No webhook.** The bundle reads updates by long polling. If the bot had a
  webhook, delete it first:
  `https://api.telegram.org/bot<token>/deleteWebhook`.
- Plain-text messages only, no formatting or buttons.
- Accounts are linked in private chats only; `/start` in groups is ignored.

## Build and test locally

```bash
cd integrations/intera/telegram/bundle
npm ci
npm test
cd -
node scripts/validate-manifest.mjs integrations/intera/telegram
```

## License

Apache-2.0, see [LICENSE](../../../LICENSE).
