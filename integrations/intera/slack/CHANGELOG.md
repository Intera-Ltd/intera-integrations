# Changelog

All notable changes to this integration are documented here. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the
version follows [Semantic Versioning](https://semver.org/).

## [1.0.0] - 2026-12-14

### Added

- First release in the Integration Library (`intera.slack`, runtime id
  `slack-transport`).
- `slack` messaging transport provider with `testTransport` and `sendMessage`
  hooks: outbound-only personal DM delivery via Slack Web API (`auth.test`,
  `conversations.open`, `chat.postMessage`) with no public INTERA URL required.
- Block Kit notification formatting with severity color bars (`info`,
  `warning`, `critical`), plain-text fallback, mrkdwn escaping, disabled link
  previews, and non-interactive `Open in INTERA` links.
- Scopes verification (`chat:write`, `im:write`) during connection test,
  bounded in-memory DM channel caching with automatic invalidation on
  `channel_not_found`, and `Retry-After` handling for HTTP 429 rate limits.
- Ready-to-import `slack-app-manifest.yaml`, normalized SVG icon, and
  English/Russian setup instructions (`setup_guide`).
