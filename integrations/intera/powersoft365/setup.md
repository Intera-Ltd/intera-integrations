**Obtain Powersoft365 API credentials**

1. Request a read-only API token from Powersoft Computer Solutions for your target company, database, store, and station (see the Powersoft365 API documentation at https://doc4api.powersoft365.com/Contact.aspx).
2. Confirm the API endpoint URL for your environment — the default public URL is `https://api.powersoft365.com`, or use the tenant-specific `https://` URL provided by Powersoft.
3. If you plan to use the native `ps_sales` item cost and profit data source, also request the Base64-encoded `request_password_365` secret from Powersoft.

**Configure the connection in INTERA**

1. Paste the issued token into **API Token**.
2. Leave **API Base URL** at `https://api.powersoft365.com` unless Powersoft gave you a dedicated `https://` host.
3. Optionally set **Source Company Identifier** if you want a custom identifier instead of the VAT/tax number or store code returned by `GET /settings`.
4. Optionally paste the Base64 password into **Sales Cost Password (request_password_365, Base64 — optional, for ps_sales only)**. Leaving it empty does not affect connection checks or any other data source.
5. Click **Check connection** (verifies `GET /test_connection`, `GET /test_login`, and `GET /settings`) and save.

**Supported standard tables and API limits**

- This integration implements 8 verified tables of `financial_accounting@1.0.0`: `fin_organisation`, `fin_accounts`, `fin_bank_accounts`, `fin_currencies`, `fin_tax_rates`, `fin_contacts` (customers only), `fin_payments` (customer receipts/refunds only), and `fin_ledger_entries`.
- Tables without a reliable public Powersoft365 API source (suppliers, supplier bills/payments, payment allocations, financial statements, budgets, and per-customer ageing) are intentionally not mapped, so metrics requiring them remain `not-configured` rather than showing zeroes.
- `GET /list_journal_entries` and `GET /list_accounting_transactions` do not support date filters in Powersoft365. Tune **Maximum pages per endpoint (bounds unfiltered ledger/transaction reads)** (default `50`), **Page size (10–500; clamped to 100 for list_accounts)** (default `100`), and **Pagination budget in seconds (5–25)** (default `20`) to stay within INTERA Core's 30-second read timeout on large databases.
- Date-filtered sources (`ps_customer_receipts`, `ps_sales`, `ps_loyalty_invoices`) use **Default history days (when a query has no start date)** (default `90`) whenever a metric filter does not specify a start date.
