# Changelog

All notable changes to this integration are documented here. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the
version follows [Semantic Versioning](https://semver.org/).

## [1.0.0] - 2026-12-23

### Added

- Initial read-only bundle-only Powersoft365 integration targeting Powersoft365 REST API `v2026.020`.
- Eight data sources mapped to `financial_accounting@1.0.0` via strictly injective `providesGlobal` declarations: `ps_organisation` (`fin_organisation`), `ps_accounts` (`fin_accounts`), `ps_bank_accounts` (`fin_bank_accounts`), `ps_currencies` (`fin_currencies`), `ps_tax_rates` (`fin_tax_rates`), `ps_customers` (`fin_contacts`), `ps_customer_receipts` (`fin_payments`), and `ps_journal_entries` (`fin_ledger_entries`).
- Four native Powersoft365 data sources without standard mappings: `ps_accounting_transactions`, `ps_accounting_transaction_types`, `ps_sales`, and `ps_loyalty_invoices`.
- Bounded single-flight in-memory response cache, `api_response.response_code === "1"` envelope validation, credential redaction from error messages, `AbortSignal` propagation, and `max_pages` / `pagination_timeout_sec` guards for unfiltered ledger and transaction endpoints.
- Connection setup guides (`setup.md`, `setup.ru.md`) inlined into `manifest.setup_guide` at bundle build time.
