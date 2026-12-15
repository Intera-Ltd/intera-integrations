# Changelog

All notable changes to this integration are documented here. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the
version follows [Semantic Versioning](https://semver.org/).

## [1.0.7] - 2026-12-15

### Changed

- Moved English/Russian setup instructions to `setup.md` / `setup.ru.md` inlined into `manifest.setup_guide` at bundle build time via `scripts/build-bundle.mjs`.
## [1.0.6] - 2026-12-01

### Changed

- Shorter setup instructions: three steps.

## [1.0.5] - 2026-12-01

### Added

- Failure reason codes for localized error messages in INTERA: errors of
  `testTransport` and `beginUserLink` carry `reason` (`credentials_invalid`,
  `credentials_rejected`, `not_found`, `address_invalid`, `unreachable`,
  `rate_limited`, `webhook_set`, `in_use`) and, on a 429, `retryAfterSec`.
  INTERA shows the reason in the user's language; the English message stays
  the fallback, so an older INTERA keeps showing it as before.

## [1.0.4] - 2026-12-01

### Added

- First release in the Integration Library (previously shipped with INTERA
  Core). The runtime id stays `telegram-transport`, so existing Telegram
  connections move under the Library.
- `telegram` messaging transport provider with the `testTransport`,
  `sendMessage`, `beginUserLink` and `pollInbound` hooks: plain-text delivery,
  account linking by a `/start` deep link and long polling without a webhook.
- After a successful connection test the bot is renamed to
  `INTERA · <company>` (only when the name differs; a refused rename does not
  fail the test).
- Setup instructions (`setup_guide`) in English and Russian.
