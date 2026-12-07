# SanctionsCheck

Downloads official sanctions lists straight from the publisher once per day and evaluates searches, aggregations, and joins locally inside INTERA Core — no counterparty, entity, or vessel identifiers leave the installation.

| | |
| --- | --- |
| Catalog id | `intera.sanctions` |
| Runtime id | `intera-sanctions-integration` |
| Version | 1.4.0 |
| Integration Contract | 2 |
| License | Apache-2.0 |
| Deployment | Bundle-only (`deployment.type: none`) |

## Connection configuration (`configSchema`)

| Field | Kind | Required | Description |
| --- | --- | --- | --- |
| `eu_list_url` | `string` | no | Optional override URL for the EU FSF XML export (defaults to the European Commission DG FISMA XML 1.1 endpoint) |
| `ofac_list_url` | `string` | no | Optional override URL for the OFAC SDN list (defaults to `SDN.XML` of the OFAC Sanctions List Service) |
| `uk_list_url` | `string` | no | Optional override URL for the UK Sanctions List (defaults to the FCDO XML export) |

## Data sources

- `eu_sanctions_list` — EU Consolidated List of Financial Sanctions (one row per name variant of a listed individual or enterprise, with normalized names, EU/UN reference numbers, legal act details, birth dates, citizenships, addresses, and IMO/identification numbers).
- `eu_sanctions_imo` — the IMO numbers of the same list, one row per listed subject and IMO number (`imo`, the subject, its programme, legal act and remarks). Use it to match a vessel or company register by IMO: it is small, and every row holds a single number. The EU file has no vessel subject type and carries IMO numbers for only a few dozen subjects, mostly shipping companies; vessels designated in the acts themselves are not in it. To screen ships, use `sanctioned_vessels`.
- `sanctioned_vessels` — ships designated on the OFAC SDN list (entries of type `Vessel`) and on the UK Sanctions List (designations of type `Ship`). One row per IMO number per list; a ship on both lists is two rows with different `list_source`. The record key is (`imo`, `list_source`).

  | Field | Type | Description |
  | --- | --- | --- |
  | `imo` | `string` | IMO ship number, 7 digits, no `IMO` prefix |
  | `list_source` | `string` | `OFAC` or `UK` |
  | `vessel_name` | `string` | Name the ship is listed under |
  | `other_names` | `string` | Former names and aliases, `; `-separated |
  | `flag` | `string` | Flag as listed (UK: current believed flag) |
  | `vessel_type` | `string` | Vessel type |
  | `programme` | `string` | OFAC programmes or UK regime, `; `-separated |
  | `listed_on` | `date` | Designation date; empty for OFAC, whose SDN file does not carry it |
  | `remark` | `string` | Remarks (UK: sanctions imposed and other information) |
  | `entity_id` | `string` | The list's own id of the entry (OFAC `uid`, UK unique id) |
  | `list_generated_at` | `date` | When the publisher generated the file |

  As of December 2026 this is about 1 560 OFAC rows and 690 UK rows. When one list names an IMO number in several entries, they are merged into one row. The EU ship list (Annex XLII to Regulation 833/2014) has no machine-readable export and is not included; most of its ships are also on the OFAC or UK list.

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
