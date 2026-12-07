# SanctionsCheck

Downloads official sanctions lists straight from the publisher once per day and evaluates searches, aggregations, and joins locally inside INTERA Core — no counterparty or entity names leave the installation.

| | |
| --- | --- |
| Catalog id | `intera.sanctions` |
| Runtime id | `intera-sanctions-integration` |
| Version | 1.3.0 |
| Integration Contract | 2 |
| License | Apache-2.0 |
| Deployment | Bundle-only (`deployment.type: none`) |

## Connection configuration (`configSchema`)

| Field | Kind | Required | Description |
| --- | --- | --- | --- |
| `eu_list_url` | `string` | no | Optional override URL for the EU FSF XML export (defaults to the European Commission DG FISMA XML 1.1 endpoint) |

## Data sources

- `eu_sanctions_list` — EU Consolidated List of Financial Sanctions (one row per name variant of a listed individual or enterprise, with normalized names, EU/UN reference numbers, legal act details, birth dates, citizenships, addresses, and IMO/identification numbers).
- `eu_sanctions_imo` — the IMO numbers of the same list, one row per listed subject and IMO number (`imo`, the subject, its programme, legal act and remarks). Use it to match a vessel or company register by IMO: it is small, and every row holds a single number. The EU file has no vessel subject type and carries IMO numbers for only a few dozen subjects, mostly shipping companies; vessels designated in the acts themselves are not in it.

## Build and test locally

```bash
cd integrations/intera/sanctions/bundle
npm ci
npm test
cd -
node scripts/validate-manifest.mjs integrations/intera/sanctions
```

## License

Apache-2.0, see [LICENSE](../../../LICENSE).
