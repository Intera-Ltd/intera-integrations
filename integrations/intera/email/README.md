# Email (SMTP)

Sends personal INTERA notifications by email through **your own SMTP server**.
INTERA does not need a public address, inbound webhooks, or mailbox read
access: the integration opens outbound TLS-protected SMTP connections only and
delivers an individual message to each recipient.

The bundle has **zero runtime dependencies**: SMTP, STARTTLS/TLS 1.2+, AUTH
PLAIN/LOGIN, RFC 5322/2047 headers, and MIME `multipart/alternative` formatting
are implemented directly on Node's built-in `node:net`, `node:tls`, and
`node:crypto`.

| | |
| --- | --- |
| Catalog id | `intera.email` |
| Runtime id | `email-transport` |
| Version | 1.1.0 |
| Integration Contract | 2 |
| Lowest INTERA version | 0.6.454 |
| License | Apache-2.0 |
| Deployment | Bundle-only (`deployment.type: none`) |

## What it does

The bundle exports no data sources. It declares one messaging transport
provider, `email`.

Transport settings (filled in by an administrator):

| Field | Kind | Required | Default | Description |
| --- | --- | --- | --- | --- |
| `smtp_host` | `string` | yes | — | SMTP server hostname or IP address (without scheme or port). |
| `smtp_port` | `number` | yes | `587` | TCP port (`587` for STARTTLS, `465` for Implicit TLS, `25` for TLS relay). |
| `smtp_security` | `enum` | yes | `starttls` | `starttls` (mandatory upgrade) or `tls` (Implicit TLS). Plaintext is never allowed. |
| `smtp_auth_type` | `enum` | yes | `password` | `password` (auto-negotiates `AUTH PLAIN` / `AUTH LOGIN`) or `none` (trusted TLS relay). |
| `smtp_username` | `string` | when `password` | — | SMTP login (visible and required only when `smtp_auth_type` is `password`). |
| `smtp_password` | `secret` | when `password` | — | SMTP password or App Password, stored encrypted by INTERA. |
| `from_email` | `string` | yes | — | Sender address used in `From` and SMTP `MAIL FROM`. |
| `from_name` | `string` | no (advanced) | `INTERA Notifications` | Optional sender display name (may be overridden by corporate mail servers or client address books). |
| `reply_to` | `string` | no (advanced) | — | Optional `Reply-To` email address. |
| `subject_prefix` | `string` | no (advanced) | `[INTERA]` | Optional prefix prepended to subjects before `[SEVERITY]`. |

Service presets (`messaging_transport_providers[].presets`) are provided for
**Microsoft 365**, **Google Workspace**, **Zoho Mail**, and **Amazon SES**:
picking one fills in port (`587`), `STARTTLS`, and `password` authentication
(plus `smtp_host` for Microsoft 365 and Google Workspace) and folds preset and
`advanced` fields under **Advanced** in INTERA `0.6.475+`. Older INTERA versions
ignore `presets` and `advanced` and show the full form as before.

User settings (filled in by each recipient in **Profile → Notifications**):

| Field | Kind | Required | Default | Description |
| --- | --- | --- | --- | --- |
| `use_profile_email` | `boolean` | no | `true` | Deliver to the user's INTERA profile email (`context.recipient.email`), tracking profile email updates automatically. |
| `email_address` | `string` | when `use_profile_email: false` | — | Custom recipient address (visible and required only when profile email is unchecked). |

Hooks (`messagingTransports.email`):

| Hook | SMTP flow | Result |
| --- | --- | --- |
| `testTransport` | TCP → TLS / `EHLO`+`STARTTLS`+`EHLO` → optional `AUTH` → `QUIT` | Verifies reachability, TLS 1.2+ certificate validation, and authentication without sending an email; returns a secret-free connection summary in `detail`. |
| `sendMessage` | Connect + TLS + AUTH → `MAIL FROM` → `RCPT TO` → `DATA` (dot-stuffed MIME) → `QUIT` | Delivers an individual `multipart/alternative` (`text/plain` + `text/html`) email and returns its RFC 5322 `Message-ID` as `externalReference`. |

`beginUserLink` and `pollInbound` are not used: recipients simply enable the
channel to receive mail at their INTERA profile address, or enter a custom
email address directly.

## Protocol & Security

- **Mandatory TLS 1.2+:** Both `starttls` and `tls` enforce
  `minVersion: 'TLSv1.2'` and `rejectUnauthorized: true` with strict hostname /
  IP SAN certificate verification. If a server does not advertise `STARTTLS` or
  rejects it, the connection fails immediately with `tls_error` — there is no
  fallback to plaintext. Pipelined plaintext bytes after `220 Ready to start
  TLS` are rejected (RFC 3207 §4.2 / CVE-2011-0411 protection).
- **Header injection protection:** All email addresses, SMTP hostnames,
  usernames, passwords, `from_name`, and `subject_prefix` reject CR/LF/NUL and
  control characters. Notification titles have control characters sanitized and
  non-ASCII text encoded with RFC 2047 UTF-8 Base64 encoded-words.
- **No external resources or scripts:** HTML emails use an inline-styled,
  mobile-safe table layout with strict HTML escaping, severity accent bar
  (`info`, `warning`, `critical`), optional `Open in INTERA` button (only for
  validated `http:`/`https:` URLs), no JavaScript, no forms, and no external
  images or tracking pixels.
- **Secret redaction:** `smtp_password` (both plaintext and Base64 / `AUTH PLAIN`
  forms) is scrubbed from every error message.
- **Bounded execution:** Every hook call runs inside a 25 s deadline budget
  (with headroom under INTERA Core's 30 s timeout) and destroys sockets cleanly
  in `finally`.

## Notification Format

- **Subject:** `{subject_prefix} [{SEVERITY}] {title}` (for example,
  `[INTERA] [CRITICAL] Integration failure`). Non-ASCII subjects (such as
  Cyrillic) are encoded with RFC 2047 `=?UTF-8?B?...?=`.
- **Headers:** `From`, `To`, optional `Reply-To`, `Subject`, `Date` (RFC 5322
  UTC), `Message-ID`, `MIME-Version: 1.0`, `Auto-Submitted: auto-generated`,
  `X-INTERA-Severity`, and `Content-Type: multipart/alternative`.
- **Body:** Both `text/plain; charset="utf-8"` and `text/html; charset="utf-8"`
  encoded as 76-char wrapped Base64, with RFC 5321 dot-stuffing on the wire.

## Error Handling & Retry Classification

`sendMessage` maps failures to INTERA Core's three delivery failure kinds
(remembering that `permanent` immediately marks the entire transport broken in
Core):

- **`permanent`** (no retry, marks transport): invalid transport settings,
  TLS/STARTTLS or certificate failures, SMTP `AUTH` rejections
  (`530`/`534`/`535`/`538` or unsupported mechanisms), `530` authentication
  required, and `5xx` rejections on `MAIL FROM`.
- **`recipient`** (no retry, marks only the recipient's channel and keeps the
  transport healthy): missing/invalid recipient email (including an INTERA
  account with no deliverable profile email when `use_profile_email` is enabled),
  `5xx` rejections on `RCPT TO` (`550`/`551`/`553`/`554`, `5.1.x`, `5.2.x`), and
  `5xx` rejections on `DATA` (`552` message size / mailbox full, `554` content
  policy).
- **`temporary`** (Core retries on its schedule: 1 / 5 / 15 min): network and
  DNS errors, socket/hook timeouts, and `4xx` replies (`421`, `450`, `451`,
  `452`).

Connection test (`testTransport`) failures attach Core failure reason codes
(`address_invalid`, `credentials_invalid`, `credentials_rejected`, `tls_error`,
`unreachable`, `timeout`, `rate_limited`) so INTERA can localize them in the
administrator's language, keeping the sanitized English message as fallback.

## SMTP Provider Examples

| Provider | Host | Port | Encryption | Auth |
| --- | --- | --- | --- | --- |
| Corporate SMTP | `smtp.example.com` | `587` / `465` | `STARTTLS` / `Implicit TLS` | `Password` |
| Trusted Corporate Relay | `relay.example.com` | `587` / `25` | `STARTTLS` | `None` |
| Microsoft 365 | `smtp.office365.com` | `587` | `STARTTLS` | `Password` (SMTP AUTH / App Password) |
| Amazon SES | `email-smtp.<region>.amazonaws.com` | `587` / `465` | `STARTTLS` / `Implicit TLS` | `Password` (SES SMTP credentials) |
| Zoho Mail | `smtppro.zoho.com` (`.eu` in EU) or `smtp.zoho.com` (personal) | `587` / `465` | `STARTTLS` / `Implicit TLS` | `Password` (App Password) |
| Google Workspace | `smtp.gmail.com` or `smtp-relay.gmail.com` | `587` / `465` | `STARTTLS` / `Implicit TLS` | `Password` (App Password) or Relay |
| Mailgun / SendGrid / Postmark | Provider SMTP endpoint | `587` / `465` | `STARTTLS` / `Implicit TLS` | `Password` (SMTP credentials) |

Ensure SPF, DKIM, and DMARC records are properly configured in your domain's
DNS so notifications are not filtered as spam.

## Troubleshooting

- **`STARTTLS` rejected / not advertised:** Verify the server supports STARTTLS
  on the selected port (usually `587`), or switch **Encryption** to **Implicit
  TLS** on port `465`.
- **TLS `wrong version number`:** Usually means **Implicit TLS** was selected
  against a STARTTLS port (`587`) or vice versa.
- **Certificate verification failed:** Ensure the server presents a valid
  non-expired certificate matching **SMTP host** and signed by a trusted CA.
- **`535` authentication failed:** Verify **SMTP username** and **SMTP
  password** (use an App Password if the mail provider enforces MFA).
- **Connection test passes, but `sendMessage` fails on `MAIL FROM` (`550`/`553`):**
  The SMTP server accepted login, but the authenticated account is not allowed
  to send from **Sender email**. Microsoft 365 returns such mail with
  `5.7.60`: grant the account the **Send As** permission for that mailbox.
- **Delivered mail shows the authenticated mailbox address or a different sender name:**
  Some providers (such as Google Workspace) silently rewrite `From` to the
  authenticated SMTP account unless a Send-As alias or SMTP relay is
  configured, and corporate mail clients (Outlook/Exchange, Google Contacts)
  may show the mailbox's directory or contact name instead of **Sender name**.
  Configure Send-As / SMTP Relay or adjust the mailbox display name on the mail
  server side.
- **User channel reports no deliverable profile email:** The INTERA account has
  a placeholder/missing login email; either update the user's profile email or
  turn off **Use email address from my INTERA profile** and enter an address.

## Limitations

- Outbound personal notifications only (no inbound mail polling, bounce
  processing, or OAuth 2.0 XOAUTH2 token flow yet).
- A successful SMTP `250` reply confirms the mail server accepted the message
  for queuing/relay; final inbox delivery depends on downstream mail systems
  and DNS authentication (SPF/DKIM/DMARC).

## Build and test locally

```bash
cd integrations/intera/email/bundle
npm ci
npm test
cd -
node scripts/validate-manifest.mjs integrations/intera/email
```

## License

Apache-2.0, see [LICENSE](../../../LICENSE).
