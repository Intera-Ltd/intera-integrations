# Powersoft365

Read-only bundle-only integration for **Powersoft365 ERP & Accounting** built against Powersoft365 REST API `v2026.020`. Exposes 8 data sources mapped to the `financial_accounting@1.0.0` Integration Standard plus 4 native Powersoft365 operational and accounting data sources, with zero runtime dependencies and no companion Docker service.

| | |
| --- | --- |
| Catalog id | `intera.powersoft365` |
| Runtime id | `intera-powersoft365-integration` |
| Version | 1.0.0 |
| INTERA Core | `>=0.5.320` |
| Integration Contract | 2 |
| Standards | `financial_accounting@1.0.0` (partial — 8 verified tables) |
| License | Apache-2.0 |
| Deployment | Bundle-only (`type: none`) |

## Connection configuration (`configSchema`)

| Field | Kind | Required | Default | Description |
| --- | --- | --- | --- | --- |
| `token` | `secret` | yes | — | Powersoft365 API token (issued per company, database, store, and station). Passed as `?token=...` on `GET` and `api_credentials.token` on `POST`. |
| `base_url` | `string` | no | `https://api.powersoft365.com` | Powersoft365 API base URL. Must use `https://` (`http://` is only allowed on loopback hosts `localhost`, `127.0.0.1`, `[::1]`). |
| `company_id` | `string` | no | auto | Company identifier override for `source_company_id` / `organisation_id`. Defaults to `company_info.vat_registration_number`, `tax_identification_number`, or `store_code_365` from `GET /settings`; must be set if all three are blank. |
| `request_password_365` | `secret` | no | — | Optional Base64-encoded request password issued by Powersoft. Required **only** by `ps_sales` to read cost and profit values; `testConnection` and all other 11 data sources work without it. |
| `history_days` | `number` | no | `90` | Default lookback window in days (`1`–`3650`) for date-filtered sources (`ps_customer_receipts`, `ps_sales`, `ps_loyalty_invoices`) when a query specifies no start date. |
| `max_pages` | `number` | no | `50` | Maximum number of pages fetched per paginated endpoint (`1`–`500`). Reads fail with an error (never truncate silently) when an endpoint exceeds `max_pages * page_size`. |
| `page_size` | `number` | no | `100` | Rows requested per page (`10`–`500`). Automatically clamped to `100` on `POST /list_accounts`, which enforces a 100-row API maximum. |
| `pagination_timeout_sec` | `number` | no | `20` | Time budget in seconds (`5`–`25`) for multi-page reads so pagination fails cleanly within Core's 30-second execution timeout instead of returning partial rows. |

## Data sources

### Mapped to `financial_accounting@1.0.0` (`providesGlobal`)

Every `fieldMap` is strictly 1:1 injective (`globalField -> localField`) and maps only fields genuinely supplied by Powersoft365.

| Data source | Integration Standard | Powersoft365 API | Notes |
| --- | --- | --- | --- |
| `ps_organisation` | `financial_accounting.fin_organisation` | `GET /settings` | Company profile, default currency, decimal settings. Financial-year end and lock dates are not exposed by the API. |
| `ps_accounts` | `financial_accounting.fin_accounts` | `POST /list_accounts` + `GET /list_banks` | Active and inactive GL accounts (`max page_size = 100`), enriched with `is_bank_account` and bank currency. |
| `ps_bank_accounts` | `financial_accounting.fin_bank_accounts` | `GET /list_banks` | Bank, overdraft, card, loan, and cash accounts. Delphi sentinel dates (`1899-12-30`) are normalized to `null`. |
| `ps_currencies` | `financial_accounting.fin_currencies` | `GET /list_currencies` | Currency catalog with trailing whitespace trimmed. |
| `ps_tax_rates` | `financial_accounting.fin_tax_rates` | `GET /list_vat` | Active and inactive VAT rates distinguishing `exempt`, `zero`, and `domestic`. |
| `ps_customers` | `financial_accounting.fin_contacts` | `POST /list_customers` | Customer directory (`is_customer=true`, `is_supplier=false`) with `balance` mapped to `receivable_outstanding`. Suppliers have no public endpoint; `currency_code` is left unmapped because `list_customers` returns no customer currency. |
| `ps_customer_receipts` | `financial_accounting.fin_payments` | `POST /list_customer_receipts` + `GET /list_payment_types` | Customer receipts (`receipt`) and customer returns (`disbursement`, positive `amount`, signed value in `signed_amount`), with `bank_account_id` and `bank_currency_code` resolved via payment types. `currency_code` is left unmapped because `list_customer_receipts` returns no receipt currency. |
| `ps_journal_entries` | `financial_accounting.fin_ledger_entries` | `GET /list_journal_entries` | General ledger journal entries (`interface_flag=all&interface_status=all`). See API limitations below. |

### Native Powersoft365 data sources (no `providesGlobal`)

| Data source | Powersoft365 API | Notes |
| --- | --- | --- |
| `ps_accounting_transactions` | `GET /list_accounting_transactions` | Always queried with `interface_flag=all&interface_status=all` so the full line schema is returned. Flattened header + detail rows; `vat_rate` preserves Powersoft365 `vat_value` as a rate fraction (e.g. `0.17`), **not** a tax amount. |
| `ps_accounting_transaction_types` | `GET /list_accounting_transactions_types` | Transaction type classifier (`BI`, `SI`, `BC`, `RC`, etc.). |
| `ps_sales` | `POST /list_sales` | Daily item-level sales, cost (weighted average), VAT, and profit. Requires optional `request_password_365`. Kept separate from GL revenue. |
| `ps_loyalty_invoices` | `POST /list_loyalty_invoices` | Completed retail/loyalty invoice headers with aggregated `paid_amount`, `payment_count`, and `line_count`. |

## Known Powersoft365 API limitations

- **No date filter on ledger/transaction lists:** `GET /list_journal_entries` and `GET /list_accounting_transactions` accept only `interface_flag`, `interface_status`, `page_number`, and `page_size`. On large databases, reads fail with a clear error rather than silently truncating if the dataset exceeds `max_pages * page_size` or `pagination_timeout_sec` (results are cached in memory: `60s` TTL for transactional reads, `300s` for reference catalogs).
- **Partial `financial_accounting@1.0.0` coverage:** Public Powersoft365 API `v2026.020` does not provide endpoints for suppliers, supplier bills/payments, payment or credit allocations, exchange rates, aged payables, financial reports (Trial Balance, P&L, Balance Sheet, Cash Flow), or budgets. `customer_statement_of_account` is per-customer (`N+1`) and is intentionally not queried in bulk. Unmapped standard tables stay `not-configured` in INTERA instead of reporting fabricated zeroes.
- **Read-only guarantee:** Only read endpoints are called; no `PUT` / `PATCH` / `DELETE` or mutating `POST` operations (`list_sync_changes_applied`, `accounting_transaction` create/update, etc.) are used.

## Build and test locally

```bash
cd integrations/intera/powersoft365/bundle
npm ci
npm test
cd -
node scripts/validate-manifest.mjs integrations/intera/powersoft365
```

## License

Apache-2.0, see [LICENSE](../../../LICENSE).
