# Changelog

All notable changes to this integration are documented here. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the
version follows [Semantic Versioning](https://semver.org/).

## [1.4.2] - 2026-12-15

### Added

- Connection setup guide (`setup.md`) inlined into `manifest.setup_guide` at bundle build time via `scripts/build-bundle.mjs`.
## [1.4.1] - 2026-12-07

### Fixed

- A list whose host name does not resolve in Core (`EAI_AGAIN` / `ENOTFOUND`) is downloaded again over IPv4 only. On Alpine-based Core behind Docker's DNS the UK Sanctions List (`sanctionslist.fcdo.gov.uk`) failed with `fetch failed`: the AAAA lookup errors and musl drops the IPv4 answer with it.

## [1.4.0] - 2026-12-07

### Added

- `sanctioned_vessels` data source: ships of the OFAC SDN list and of the UK Sanctions List, one row per IMO number per list, keyed by (`imo`, `list_source`). Use it to screen a fleet by IMO number: the EU list has no vessel entries.
- `ofac_list_url` and `uk_list_url` configuration fields to override the download addresses.

### Changed

- The connection test also downloads and checks the OFAC and UK files.

## [1.3.0] - 2026-12-07

### Added

- `eu_sanctions_imo` data source: the IMO numbers of the EU list, one row per listed subject and IMO number, with the subject's name, programme, legal act and remarks. A reconciliation or filter can match a vessel register's `imo` against it directly: the source is a few dozen rows instead of tens of thousands of name variants, and needs no splitting of the `"; "`-joined `imo_numbers` column.

### Changed

- IMO numbers are read without an `IMO` prefix or inner spaces (`IMO 9123456` → `9123456`), in `imo_numbers` as well.
- The connection test reports the number of IMO rows.

## [1.2.2] - 2026-12-01

### Added

- Added `assets/icon.svg` with normalized optical `viewBox` padding and wired `iconFile` into the bundle manifest.

## [1.2.1] - 2026-11-23

### Fixed

- Enforced `LIST_MAX_STALE_MS` during `retryAfter` backoff and avoided repeated failed downloads during backoff by caching the last error reason.
- Guarded XML numeric character entity decoding against out-of-range code points and UTF-16 surrogates, replacing invalid references with `U+FFFD`.
- Added a 64 MiB streaming download cap, detached extracted record strings from the source XML buffer, and released intermediate XML nodes immediately after parsing.
- Required `https:` for `eu_list_url` (allowing `http:` only on loopback `localhost`, `127.0.0.1`, `[::1]`) and rejected URL userinfo and fragments.

## [1.2.0] - 2026-11-21

### Added

- Integration Contract 2 catalog manifest (`manifest.yaml`) and packaging for `intera-integrations`.
- Query Contract 1.5.0 support: `snapEdge` + `offset` relative dates, field-to-field comparisons (`FieldRefValue`), `dateDiff` / `now` row formulas, expression filter conditions, and `context.signal` cancellation.
