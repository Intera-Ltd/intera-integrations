# Changelog

All notable changes to this integration are documented here. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the
version follows [Semantic Versioning](https://semver.org/).

## [3.2.2] - 2026-12-02

### Changed

- Added `mtls_mode` (`pem` | `pfx` | `none`) selector with conditional `visible_when` fields in `deployment.settings` so Container Settings asks only for the chosen mTLS format, and removed low-level URL/scope/redirect override fields from the install form (`KKK-31`, requires Core `>=0.5.316`).

## [3.2.1] - 2026-12-01

### Changed

- Normalized optical `viewBox` padding on `assets/icon.svg` so catalog and instance tiles render with uniform margins.

## [3.2.0] - 2026-11-24

### Added

- Integration Contract 2 catalog manifest (`manifest.yaml`), containerized .NET 10 service (`service/Dockerfile`), authored bank SVG icon, and encrypted persistent OAuth volume (`data_path: /app/App_Data`).
- Automatic OAuth 2.0 callback relay through INTERA Core's `oauth-callback` webhook handler (`PUT /oauth/redirect-uri`, `GET /oauth/authorize-url` with single-use `state`, `GET /oauth/callback`, `registerWebhook`, `onWebhook`).
- `needs_authorization` + `authorizeUrl` handshake in `testConnection` and mandatory `intera_service_token` bearer authentication across all service endpoints (requires Core `>=0.5.94`).
- In-memory mTLS client certificate loading from PEM certificate + private key (`EUROBANK__CLIENTCERTIFICATEPEM` + `EUROBANK__CLIENTPRIVATEKEYPEM`) or Base64 PKCS#12 (`EUROBANK__CLIENTCERTIFICATEPFXBASE64`), plus startup configuration validation (`ValidateOnStart`).
