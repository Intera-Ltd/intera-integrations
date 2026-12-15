# Changelog

All notable changes to this integration are documented here. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the
version follows [Semantic Versioning](https://semver.org/).

## [3.3.1] - 2026-12-15

### Added

- Connection setup guide (`setup.md`) inlined into `manifest.setup_guide` at bundle build time via `scripts/build-bundle.mjs`.
## [3.3.0] - 2026-12-02

### Changed

- Simplified `deployment.settings` on the Marketplace install form by removing low-level endpoint overrides and internal page-limit settings (`api_base_url`, `oauth_endpoint`, `max_records_per_entity`) (`KKK-31`).

## [3.2.1] - 2026-12-01

### Added

- Added `assets/icon.svg` with normalized optical `viewBox` padding and wired `iconFile` into the bundle manifest.

## [3.2.0] - 2026-11-24

### Added

- Integration Contract 2 catalog manifest (`manifest.yaml`), containerized stateless .NET 10 service (`service/Dockerfile`), and platform-managed `intera_service_url` + `intera_service_token` (`INTERA_SERVICE_TOKEN`) authentication.
- Startup configuration and HTTPS endpoint validation (`BusinessCentralOptionsValidator` with `ValidateOnStart`).
- `testConnection` probe, `context.signal` cancellation forwarding, bounded response reading, and Query Contract 1.5.0 expression filter support on company-scoped data sources.
