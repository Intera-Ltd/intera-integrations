# Changelog

All notable changes to this integration are documented here. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the
version follows [Semantic Versioning](https://semver.org/).

## [3.6.1] - 2026-12-15

### Added

- Connection setup guide (`setup.md`) inlined into `manifest.setup_guide` at bundle build time via `scripts/build-bundle.mjs`.
## [3.6.0] - 2026-12-02

### Changed

- Replaced raw API/portal/OAuth URL overrides with an `environment` (`production` | `sandbox`) dropdown and removed internal override fields from `deployment.settings` (`KKK-31`, requires Core `>=0.5.320`).

## [3.5.1] - 2026-12-01

### Changed

- Normalized optical `viewBox` padding on `assets/icon.svg` so catalog and instance tiles render with uniform margins.

## [3.5.0] - 2026-11-24

### Added

- Integration Contract 2 catalog manifest (`manifest.yaml`), containerized .NET 10 service (`service/Dockerfile`), and encrypted persistent OAuth volume (`data_path: /app/App_Data`).
- Automatic OAuth 2.0 callback relay through INTERA Core's `oauth-callback` webhook handler (`PUT /oauth/redirect-uri`, `GET /oauth/authorize-url` with single-use `state`, `GET /oauth/callback`, `registerWebhook`, `onWebhook`).
- `needs_authorization` + `authorizeUrl` handshake in `testConnection` and mandatory `intera_service_token` bearer authentication across all service endpoints (requires Core `>=0.5.94`).
- In-memory PEM RSA private key support (`REVOLUT__PRIVATEKEYPEM`) for JWT client assertions without mounted key files, plus startup configuration validation (`ValidateOnStart`).
