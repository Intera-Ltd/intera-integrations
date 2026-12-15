# Changelog

All notable changes to this integration are documented here. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the
version follows [Semantic Versioning](https://semver.org/).

## [3.5.1] - 2026-12-15

### Added

- Connection setup guide (`setup.md`) inlined into `manifest.setup_guide` at bundle build time via `scripts/build-bundle.mjs`.
## [3.5.0] - 2026-12-02

### Added

- Added `auth_type` (`oauth2` | `api_token`, defaulting to `oauth2` to preserve existing OAuth 2.0 Jira installations on upgrade — whereas `intera.jira-service-management` defaults to `api_token`) with conditional `visible_when` fields in `deployment.settings` and full API-token Basic authentication support in `.NET` alongside Atlassian OAuth 2.0 (3LO) (`KKK-31`, requires Core `>=0.5.320`).

### Changed

- Kept deployment-level `jql_scope` and `issue_custom_fields` while removing low-level OAuth protocol overrides (`redirect_uri`, `scopes`, OAuth container `site_url`) from the Marketplace install form.

## [3.4.2] - 2026-12-01

### Changed

- Normalized optical `viewBox` padding on `assets/icon.svg` so catalog and instance tiles render with uniform margins.

## [3.4.1] - 2026-12-01

### Changed

- Narrowed catalog `categories` to `[project-management]` so `intera.jira` represents Jira Project Management while `intera.jira-service-management` covers Customer Support.
- Extracted shared Atlassian 3LO OAuth, JQL, ADF-to-text, JSON, response caching, and query field-reference helpers into `Intera.Common`.

## [3.4.0] - 2026-11-24

### Changed

- Adopted platform-managed `INTERA_SERVICE_TOKEN` (`intera_service_token`) authentication on every service endpoint except `GET /health`, and removed manual `api_access_token` / `apiBaseUrl` / `accessToken` settings (requires Core `>=0.5.94`).
- Enabled persistent volume storage (`deployment.data_path: /app/App_Data`) with AES-256-GCM encrypted OAuth token persistence via `INTERA_SERVICE_DATA_KEY` and startup path-traversal validation.

## [3.3.0] - 2026-11-23

### Added

- Automatic OAuth 2.0 callback relay through INTERA Core's `oauth-callback` webhook handler (`PUT /oauth/redirect-uri`, `registerWebhook`, `onWebhook`), making `redirect_uri` optional.
- `needs_authorization` + `authorizeUrl` handshake in `testConnection` and pre-sign-in `provisionInstance` fallback (requires Core `>=0.5.25`).
- Startup configuration and HTTPS validation (`ValidateOnStart`) and pinned `.NET 10` container base image digests.

## [3.2.0] - 2026-11-21

### Added

- Integration Contract 2 catalog manifest (`manifest.yaml`), containerized .NET 10 service (`service/Dockerfile`), and `intera_service_url` support.
- `context.signal` cancellation forwarding and Query Contract 1.5.0 support (`snapEdge` + `offset`, `FieldRefValue`, `dateDiff` / `now` row formulas, expression filters).
