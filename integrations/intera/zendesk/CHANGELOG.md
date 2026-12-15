# Changelog

All notable changes to this integration are documented here. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the
version follows [Semantic Versioning](https://semver.org/).

## [4.4.1] - 2026-12-15

### Added

- Connection setup guide (`setup.md`) inlined into `manifest.setup_guide` at bundle build time via `scripts/build-bundle.mjs`.
## [4.4.0] - 2026-12-02

### Changed

- Simplified container settings (`deployment.settings`) to `subdomain`, `client_id`, `client_secret`, and optional `ticket_custom_fields`, keeping `redirect_uri`, `base_url`, `use_incremental_export`, and `scopes` as service defaults.

## [4.3.2] - 2026-12-01

### Added

- Added `assets/icon.svg` with normalized optical `viewBox` padding and wired `iconFile` into the bundle manifest.

## [4.3.1] - 2026-11-30

### Changed

- Renamed the Customer Support System integration standard from `csm@1.0.0` to `css@1.0.0` (`provides: [css@1.0.0]`, `providesGlobal` declarations for `css.*`, and normalized columns `css_status`, `css_channel`, `css_role`).

## [4.3.0] - 2026-11-30

### Added

- Implemented the Customer Support Management (`csm@1.0.0`) Integration Standard (`provides: [csm@1.0.0]` and `providesGlobal` declarations across 12 datasources; requires Core `>=0.5.177`).
- Added `zendesk_ticket_sla` (aggregated SLA cycles from `ticket_metric_events`), `zendesk_ticket_audits` (flattened field-change audit events), and `zendesk_ticket_attachments` (attachment metadata from ticket comments).
- Added on-demand `metric_sets` sideloading on `zendesk_tickets` (`first_response_at`, `solved_at`, `closed_at`) and canonical columns (`ticket_number`, `csm_status`, `csm_channel`, `csm_role`, `is_active`, `score_percent`).

## [4.2.0] - 2026-11-24

### Changed

- Adopted platform-managed `INTERA_SERVICE_TOKEN` (`intera_service_token`) authentication on every service endpoint except `GET /health`, and removed manual `api_access_token` / `apiBaseUrl` / `accessToken` settings (requires Core `>=0.5.94`).
- Enabled persistent volume storage (`deployment.data_path: /app/App_Data`) with AES-256-GCM encrypted OAuth token persistence via `INTERA_SERVICE_DATA_KEY` and startup path-traversal validation.

## [4.1.1] - 2026-11-23

### Changed

- Return `{ status: 'needs_authorization', authorizeUrl }` from `testConnection` instead of throwing, auto-registering `oauth-callback` from `context.webhookUrls` when needed (requires Core `>=0.5.25`).
- Report Marketplace container environment variable names (`ZENDESK__CLIENTID`, `ZENDESK__CLIENTSECRET`, `ZENDESK__REDIRECTURI`) in diagnostics.
- Add startup configuration and HTTPS validation (`ValidateOnStart`) and pin `.NET 10` container base image digests.

## [4.1.0] - 2026-11-21

### Added

- Integration Contract 2 catalog manifest (`manifest.yaml`), containerized .NET 10 service (`service/Dockerfile`), and `intera_service_url` support.
- `context.signal` cancellation forwarding and Query Contract 1.5.0 support (`snapEdge` + `offset`, `FieldRefValue`, `dateDiff` / `now` row formulas, expression filters).
