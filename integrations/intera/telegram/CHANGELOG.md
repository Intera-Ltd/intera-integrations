# Changelog

All notable changes to this integration are documented here. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the
version follows [Semantic Versioning](https://semver.org/).

## [1.0.3] - 2026-12-01

### Added

- First release in the Integration Library. The bundle keeps the runtime id
  `telegram-transport` and the behaviour of the transport that shipped with
  INTERA, so existing Telegram connections move under Marketplace management.
- `telegram` messaging transport provider with the `testTransport`,
  `sendMessage`, `beginUserLink` and `pollInbound` hooks: plain-text delivery,
  account linking by a `/start` deep link and long polling without a webhook.
- After a successful connection test the bot is renamed to
  `INTERA · <company>` (only when the name differs; a refused rename does not
  fail the test).
- Setup instructions (`setup_guide`) in English and Russian.
- Catalog manifest (`manifest.yaml`), icon and Integration Contract 2
  declaration in the bundle manifest.
