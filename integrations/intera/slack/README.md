# Slack

Sends personal INTERA notifications to Slack direct messages through **your own
Slack app**. INTERA does not need a public address or inbound webhooks: the
integration makes outbound HTTPS calls to the Slack Web API only and never
reads messages, channel history, user lists, or files from Slack.

The bundle has no runtime dependencies: Slack Web API calls go through the
built-in `fetch` of Node.

| | |
| --- | --- |
| Catalog id | `intera.slack` |
| Runtime id | `slack-transport` |
| Version | 1.0.0 |
| Integration Contract | 2 |
| Lowest INTERA version | 0.6.334 |
| License | Apache-2.0 |
| Deployment | Bundle-only (`deployment.type: none`) |

## What it does

The bundle exports no data sources. It declares one messaging transport
provider, `slack`.

Transport settings (filled in by an administrator):

| Field | Kind | Required | Description |
| --- | --- | --- | --- |
| `bot_token` | `secret` | yes | Bot User OAuth Token (`xoxb-...`) from your Slack app. Stored encrypted by INTERA. |
| `api_base_url` | `string` | no | Slack Web API base URL (`https://` only), `https://slack.com/api` by default. Change it only when routing through an HTTPS proxy. |

User setting (filled in by each recipient in their profile):

| Field | Kind | Required | Description |
| --- | --- | --- | --- |
| `slack_user_id` | `string` | yes | Recipient's Slack Member ID (for example, `U0123ABCD` or `W0123ABCD`). |

Hooks (`messagingTransports.slack`):

| Hook | Slack Web API calls | Result |
| --- | --- | --- |
| `testTransport` | `auth.test` | Workspace name/id and bot identity; checks `x-oauth-scopes` for `chat:write` and `im:write` |
| `sendMessage` | `conversations.open`, `chat.postMessage` | Delivers a Block Kit DM with severity bar, plain-text fallback, and optional `Open in INTERA` link; returns `externalReference` as `<channel>:<ts>` |

`beginUserLink` and `pollInbound` are not used: recipients enter their Slack
Member ID directly in their INTERA profile. Resolved DM channel IDs are cached
in memory per `(api_base_url, token hash, slack_user_id)` and automatically
re-opened if Slack reports `channel_not_found` or `is_archived`.

## Slack Web API & minimal permissions

The integration follows the principle of least privilege and uses only three
outbound Slack Web API methods:

| Method | Purpose | Required bot scope |
| --- | --- | --- |
| `auth.test` | Verify bot token and read workspace/bot identity | None |
| `conversations.open` | Open or reuse the DM channel with a recipient | `im:write` |
| `chat.postMessage` | Post the notification into the DM channel | `chat:write` |

No read or history scopes (`im:history`, `channels:history`, `groups:history`,
`users:read`, `users:read.email`, `files:read`, `connections:write`) are
requested. The provided [`slack-app-manifest.yaml`](slack-app-manifest.yaml)
enables the bot's Messages tab in read-only mode
(`messages_tab_read_only_enabled: true`).

## Notification format

Messages put the escaped severity and title line in top-level `text` and place
the body and optional link inside a colored attachment card (`info`, `warning`,
`critical`), avoiding duplicate rendering in Slack:

- Special mrkdwn characters (`&`, `<`, `>`) are escaped in both top-level
  `text` and attachment blocks, and truncation never splits surrogate pairs or
  escaped entities (`&amp;`, `&lt;`, `&gt;`).
- Automatic link and media unfurling are disabled (`unfurl_links: false`,
  `unfurl_media: false`).
- When INTERA passes a public `http(s)` link, a plain navigation link
  (`Open in INTERA`) is added in a context block — no interactive buttons or
  callback endpoints are needed.

## Error handling

Slack errors are turned into actionable messages and never include the bot
token. Both HTTP status codes and the JSON `ok` field are checked:

- `permanent` (`invalid_auth`, `not_authed`, `token_revoked`, `token_expired`,
  `account_inactive`, `ekm_access_denied`, `missing_scope`, HTTP 401/404):
  the transport configuration or app scopes are broken; Core stops retrying
  and marks the transport.
- `recipient` (missing/malformed `slack_user_id`, `user_not_found`,
  `users_not_found`, `invalid_users`, `user_disabled`, `cannot_dm_bot`,
  `cant_dm_user`, `channel_not_found`, `is_archived`): only that user cannot
  be reached; Core records the error on the user's channel and keeps the
  transport healthy.
- `temporary` (network errors, timeouts, HTTP 429 / `ratelimited`, HTTP 5xx,
  `internal_error`, `service_unavailable`): short rate limits
  (`Retry-After <= 10 s`) are retried after the requested pause (up to two
  times) only while they fit within the 25 s total hook budget (leaving
  headroom under Core's 30 s timeout); otherwise Core retries on its delivery
  schedule.

Connection test failures carry Core failure reason codes (`credentials_invalid`,
`credentials_rejected`, `missing_scope`, `address_invalid`, `not_found`,
`unreachable`, `rate_limited` with `retryAfterSec`) so INTERA can display them
in the administrator's language, with the English message as fallback.

## Setup (Administrator)

1. Open [Slack App Management](https://api.slack.com/apps) and click
   **Create New App → From a manifest**.
2. Pick your Slack workspace and paste the contents of
   [`slack-app-manifest.yaml`](slack-app-manifest.yaml).
3. Create the app and click **Install to Workspace** to approve the
   `chat:write` and `im:write` bot scopes.
4. Copy the **Bot User OAuth Token** (`xoxb-...`) from **OAuth & Permissions**.
5. In INTERA, open **Integrations → Connections → Add integration → Slack**,
   paste the token into **Bot User OAuth Token**, and click **Connect** (or
   **Check connection**).

## Setup (User)

1. Open your profile in Slack, click the more menu (**⋮**), and select
   **Copy member ID** (for example, `U0123ABCD`).
2. In INTERA, open your **Profile → Notifications**, turn **Slack** on, paste
   your **Slack Member ID**, and click **Save settings**.
3. Click **Send test message** to verify delivery in Slack.

## Limitations

- Outbound personal direct messages only; posting to public/private channels
  and inbound commands are not supported.
- Because Slack sends no inbound confirmation, INTERA cannot independently
  verify that a entered Member ID belongs to the current INTERA user; a
  successful test confirms technical deliverability only.

## Build and test locally

```bash
cd integrations/intera/slack/bundle
npm ci
npm test
cd -
node scripts/validate-manifest.mjs integrations/intera/slack
```

## License

Apache-2.0, see [LICENSE](../../../LICENSE).
