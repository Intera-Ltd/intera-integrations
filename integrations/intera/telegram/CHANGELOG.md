# Changelog

All notable changes to this integration are documented here. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the
version follows [Semantic Versioning](https://semver.org/).

## [1.0.4] - 2026-12-01

### Added

- First release in the Integration Library: the same functionality as
  `telegram-transport` 1.0.3 shipped with INTERA Core, built for the Library.
  The bundle keeps the runtime id `telegram-transport`, so existing Telegram
  connections move under Marketplace management. The version is above 1.0.3
  because Core trusts one build per id and version.
- `telegram` messaging transport provider with the `testTransport`,
  `sendMessage`, `beginUserLink` and `pollInbound` hooks: plain-text delivery,
  account linking by a `/start` deep link and long polling without a webhook.
- After a successful connection test the bot is renamed to
  `INTERA · <company>` (only when the name differs; a refused rename does not
  fail the test).
- Setup instructions (`setup_guide`) in English and Russian.
- Catalog manifest (`manifest.yaml`), icon and Integration Contract 2
  declaration in the bundle manifest.
