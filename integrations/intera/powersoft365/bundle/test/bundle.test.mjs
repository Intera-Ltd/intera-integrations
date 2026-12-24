import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const builtBundle = require(path.resolve(__dirname, '../dist/index.js'));
const harness = require(path.resolve(__dirname, './dist/harness.cjs'));

const TEST_TOKEN = 'ps365_secret_token_9f8e7d6c';
const TEST_SALES_PASSWORD = 'c2FsZXNfc2VjcmV0X3Bhc3M=';
let tokenCounter = 0;

function freshConfig(overrides = {}) {
  tokenCounter += 1;
  return {
    token: `${TEST_TOKEN}_${tokenCounter}`,
    base_url: 'https://api.powersoft365.com',
    ...overrides,
  };
}

/**
 * Canonical `financial_accounting@1.0.0` field definitions for the 8 supported
 * tables (mirrors `intera-core/core/test/fixtures/demo-finance/financial_accounting.hub-contract.yaml`).
 */
const EXPECTED_STANDARD_SCHEMAS = {
  'financial_accounting.fin_organisation': {
    organisation_id: 'string',
    name: 'string',
    legal_name: 'string',
    country_code: 'string',
    base_currency: 'string',
    financial_year_end_day: 'number',
    financial_year_end_month: 'number',
    tax_basis: 'string',
    period_lock_date: 'date',
    end_of_year_lock_date: 'date',
    source_company_id: 'string',
    source_system: 'string',
    source_updated_at: 'date',
    intera_read_at: 'date',
  },
  'financial_accounting.fin_accounts': {
    account_id: 'string',
    code: 'string',
    name: 'string',
    description: 'string',
    account_class: 'string',
    account_type: 'string',
    parent_account_id: 'string',
    status: 'string',
    currency_code: 'string',
    tax_code: 'string',
    is_bank_account: 'boolean',
    source_company_id: 'string',
    source_system: 'string',
    source_updated_at: 'date',
    intera_read_at: 'date',
  },
  'financial_accounting.fin_bank_accounts': {
    bank_account_id: 'string',
    account_id: 'string',
    code: 'string',
    name: 'string',
    bank_name: 'string',
    account_number_masked: 'string',
    currency_code: 'string',
    status: 'string',
    source_company_id: 'string',
    source_system: 'string',
    source_updated_at: 'date',
    intera_read_at: 'date',
  },
  'financial_accounting.fin_currencies': {
    code: 'string',
    name: 'string',
    symbol: 'string',
    source_company_id: 'string',
    source_system: 'string',
    source_updated_at: 'date',
    intera_read_at: 'date',
  },
  'financial_accounting.fin_tax_rates': {
    tax_code: 'string',
    name: 'string',
    status: 'string',
    display_tax_rate: 'number',
    effective_rate: 'number',
    report_tax_type: 'string',
    source_company_id: 'string',
    source_system: 'string',
    source_updated_at: 'date',
    intera_read_at: 'date',
  },
  'financial_accounting.fin_contacts': {
    contact_id: 'string',
    contact_number: 'string',
    account_number: 'string',
    name: 'string',
    email: 'string',
    tax_number: 'string',
    status: 'string',
    is_customer: 'boolean',
    is_supplier: 'boolean',
    currency_code: 'string',
    receivable_outstanding: 'number',
    payable_outstanding: 'number',
    receivable_overdue: 'number',
    payable_overdue: 'number',
    source_company_id: 'string',
    source_system: 'string',
    source_updated_at: 'date',
    intera_read_at: 'date',
  },
  'financial_accounting.fin_payments': {
    payment_id: 'string',
    payment_direction: 'string',
    payment_date: 'date',
    contact_id: 'string',
    bank_account_id: 'string',
    amount: 'number',
    currency_code: 'string',
    bank_amount: 'number',
    bank_currency_code: 'string',
    reference: 'string',
    status: 'string',
    is_reconciled: 'boolean',
    currency_rate: 'number',
    source_company_id: 'string',
    source_system: 'string',
    source_updated_at: 'date',
    intera_read_at: 'date',
  },
  'financial_accounting.fin_ledger_entries': {
    ledger_entry_id: 'string',
    entry_number: 'string',
    posting_date: 'date',
    document_id: 'string',
    document_number: 'string',
    source_document_type: 'string',
    account_id: 'string',
    account_code: 'string',
    description: 'string',
    debit: 'number',
    credit: 'number',
    amount_base: 'number',
    base_currency_code: 'string',
    contact_id: 'string',
    source_company_id: 'string',
    source_system: 'string',
    source_updated_at: 'date',
    intera_read_at: 'date',
  },
};

function okResponse(payload) {
  return {
    api_response: {
      response_code: '1',
      response_msg: 'OK',
      response_id: '',
    },
    ...payload,
  };
}

function jsonHttpResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const FIXTURES = {
  settings: okResponse({
    settings: {
      store_code_365: '111',
      station_code_365: '1003',
      quantity_decimals: 0,
      price_decimals: 2,
      total_decimals: 2,
      weighted_decimals: 4,
      default_currency: {
        currency_code_365: 'EUR',
        currency_name: 'EURO',
        currency_symbol: '€',
        currency_unit_name: 'euro',
        currency_division_name: 'cent',
      },
      company_info: {
        company_name: 'Powersoft Demo Ltd',
        company_name_in_reports: 'Powersoft Demo',
        vat_registration_number: 'CY10300001X',
        tax_identification_number: '12304000Y',
        iban: 'CY17002001280000001200527600',
        bic: 'BCYPCY2N',
        email: 'finance@example.com',
        website: 'https://example.com',
      },
    },
  }),
  accounts: [
    {
      account_code_365: '001110',
      account_name: 'GOODWILL (COST)',
      account_short_name: 'GOODWILL-C',
      account_type_code_365: 'AS',
      account_type_name: 'FixedAssets',
      is_active: true,
      is_nominal: true,
      balance_type: 'DR',
      header_code_365: '111',
      header_name: 'INTANGIBLE FIXED ASSETS',
      hierarchy_level: 4,
      linked_account_code_365: '',
      vat_code_365: '',
      vat_percent: 0,
    },
    {
      account_code_365: '124001',
      account_name: 'CASH A/C',
      account_short_name: 'CASH',
      account_type_code_365: 'CA',
      account_type_name: 'CashAccounts',
      is_active: true,
      is_nominal: true,
      balance_type: 'DR',
      header_code_365: '124',
      header_name: 'CASH AND BANK',
      hierarchy_level: 3,
      linked_account_code_365: '',
      vat_code_365: '',
      vat_percent: 0,
    },
    {
      account_code_365: '411108',
      account_name: 'LOCAL SALES - 19%',
      account_short_name: 'SALES19',
      account_type_code_365: 'SA',
      account_type_name: 'Sales',
      is_active: false,
      is_nominal: true,
      balance_type: 'CR',
      header_code_365: '411',
      header_name: 'SALES',
      hierarchy_level: 3,
      linked_account_code_365: '',
      vat_code_365: '019',
      vat_percent: 19,
    },
  ],
  banks: [
    {
      bank_code_365: '111-11-11',
      account_code_365: '213001',
      bank_name: 'BANK OF CYPRUS',
      account_type_code_365: 'OVER',
      account_type_name: 'OVERDRAFT ACCOUNT',
      currency_code_365: 'EUR',
      currency_name: 'EURO',
      currency_symbol: '€',
      active: true,
      limit_amount: 50000,
      expiry_date: '',
      requires_reconciliation: true,
      requires_cheque_printing: true,
      notes: 'Main operating account',
    },
    {
      bank_code_365: 'CASH',
      account_code_365: '124001',
      bank_name: 'CASH A/C',
      account_type_code_365: 'CSH',
      account_type_name: 'CASH ACCOUNT',
      currency_code_365: 'USD',
      currency_name: 'US DOLLAR',
      currency_symbol: '$',
      active: false,
      limit_amount: 0,
      expiry_date: '1899-12-30',
      requires_reconciliation: false,
      requires_cheque_printing: false,
      notes: '',
    },
  ],
  currencies: [
    {
      currency_code_365: 'CYP',
      currency_name: 'CYPRUS POUND       ',
      currency_symbol: '£',
      currency_unit_name: 'pound',
      currency_division_name: 'cent',
    },
    {
      currency_code_365: 'EUR',
      currency_name: 'EURO',
      currency_symbol: '€',
      currency_unit_name: 'euro',
      currency_division_name: 'cent',
    },
  ],
  vat: [
    {
      vat_code_365: '000',
      vat_name: '0%',
      vat_percent: 0,
      vat_exempt: false,
      vat_active: true,
      vat_secondary_code: '',
      vat_account_code_365_in: '216115',
      vat_account_code_365_out: '216215',
    },
    {
      vat_code_365: '019',
      vat_name: '19%',
      vat_percent: 19,
      vat_exempt: false,
      vat_active: true,
      vat_secondary_code: 'S19',
      vat_account_code_365_in: '216110',
      vat_account_code_365_out: '216210',
    },
    {
      vat_code_365: 'EXM',
      vat_name: 'EXEMPT',
      vat_percent: 0,
      vat_exempt: true,
      vat_active: false,
      vat_secondary_code: '',
      vat_account_code_365_in: '',
      vat_account_code_365_out: '',
    },
  ],
  paymentTypes: [
    {
      payment_type_code_365: 'CASH',
      payment_type_name: 'CASH',
      active: true,
      bank_accounts: {
        receipts: { bank_code_365: 'CASH', account_code_365: '124001', currency_code_365: 'EUR' },
        payments: { bank_code_365: 'CASH', account_code_365: '124001', currency_code_365: 'EUR' },
      },
    },
    {
      payment_type_code_365: 'VIVA',
      payment_type_name: 'VIVA WALLET',
      active: true,
      bank_accounts: {
        receipts: { bank_code_365: '111-11-11', account_code_365: '213001', currency_code_365: 'EUR' },
        payments: { bank_code_365: '111-11-11', account_code_365: '213001', currency_code_365: 'EUR' },
      },
    },
  ],
  customers: [
    {
      customer_code_365: '00100010',
      customer_code_secondary: 'SEC-10',
      account_code_365: '1221102',
      is_company: false,
      company_name: '',
      first_name: 'ALEX',
      last_name: 'BALDWIN',
      store_code_365: '001',
      active: true,
      email: 'alex@example.com',
      tel_1: '22000001',
      mobile: '99000001',
      vat_registration_number: '',
      credit_limit_amount: 5000,
      balance: 245.5,
      country_code_iso2: 'CY',
      town: 'Nicosia',
      category_code_1_365: 'RET',
      category_1_name: 'Retail',
      agent_code_365: 'AG1',
      agent_name: 'Agent One',
      b2b: false,
      general_ledger_header_code_365: '4111',
      detail_account_header_code_365: '1221',
    },
    {
      customer_code_365: '10000099',
      customer_code_secondary: '',
      account_code_365: '1221199',
      is_company: true,
      company_name: 'Acme Trading Ltd',
      first_name: '',
      last_name: '',
      store_code_365: '100',
      active: false,
      email: 'billing@example.com',
      tel_1: '',
      mobile: '',
      vat_registration_number: 'CY10999999X',
      credit_limit_amount: 25000,
      balance: -47,
      country_code_iso2: 'CY',
      town: 'Limassol',
      category_code_1_365: 'B2B',
      category_1_name: 'Wholesale',
      agent_code_365: '',
      agent_name: '',
      b2b: true,
      general_ledger_header_code_365: '4111',
      detail_account_header_code_365: '1221',
    },
  ],
  receipts: [
    {
      customer_code_365: '00100010',
      customer_name: 'ALEX BALDWIN',
      receipt_date_local: '2026-11-27 09:48:35',
      receipt_date_utc0: '2026-11-27 07:48:35',
      transaction_code_365: '00100002',
      reference_number: 'REC-001',
      amount: 111,
      payment_type_code_365: 'CASH',
      payment_type_name: 'CASH',
      cheque_number: '',
      cheque_date: '',
    },
    {
      customer_code_365: '10000099',
      customer_name: 'Acme Trading Ltd',
      receipt_date_local: '2026-11-28',
      receipt_date_utc0: '2026-11-28 11:12:16',
      transaction_code_365: '10002569',
      reference_number: 'REF-002',
      amount: -1000,
      payment_type_code_365: 'VIVA',
      payment_type_name: 'VIVA WALLET',
      cheque_number: '',
      cheque_date: '1899-12-30',
    },
  ],
  journalEntries: [
    {
      journal_entry_id_365: '31',
      transaction_code_365: '10000010',
      reference_number: 'IN10000007',
      transaction_date_local: '2026-11-18',
      transaction_date_utc0: '2026-11-18 08:38:45',
      type_code_365: 'SI',
      type_description: 'Sales Invoices From Stock',
      cost_center: '100',
      interface_flag: 'Unprocessed',
      interface_status: 'Open',
      interface_date: '',
      account_code_365: '122102',
      account_name: 'PANOS',
      debit_credit: 'DR',
      amount: 100,
    },
    {
      journal_entry_id_365: '32',
      transaction_code_365: '10000010',
      reference_number: 'IN10000007',
      transaction_date_local: '2026-11-18',
      transaction_date_utc0: '2026-11-18 08:38:45',
      type_code_365: 'SI',
      type_description: 'Sales Invoices From Stock',
      cost_center: '100',
      interface_flag: 'Unprocessed',
      interface_status: 'Open',
      interface_date: '1899-12-30',
      account_code_365: '411401',
      account_name: 'SALES SERVICES - 0%',
      debit_credit: 'CR',
      amount: 100,
    },
  ],
  accountingTransactions: [
    {
      transaction_header: {
        transaction_code_365: '00100001',
        transaction_description: 'Total for 27/11/2026 Cust 122103',
        reference_number: '00100001',
        transaction_date_local: '2026-11-27 09:48:35',
        transaction_date_utc0: '2026-11-27 07:48:35',
        transaction_value: 111,
        store_code_365: '001',
        cost_center: 'CC-01',
        interface_flag: 'Unprocessed',
        interface_status: 'Open',
        fiscal_period: '2026-11',
        vat_period: null,
        type_code_365: 'BI',
        type_name: 'Batch Sales Invoices',
        is_euc: false,
      },
      list_transaction_details: [
        {
          account_code_365: '122103',
          account_secondary_code: '',
          account_code_name: 'CASH CUSTOMER',
          debit_credit: 'DR',
          amount: 111,
          details: 'Invoice total',
          vat_code_365: '',
          vat_value: 0,
          payment: false,
          eucAccount: false,
          is_supplier: false,
          is_customer: true,
          customer_supplier_code_365: '100000125',
        },
        {
          account_code_365: '411108',
          account_secondary_code: 'S-17',
          account_code_name: 'LOCAL SALES - 17%',
          debit_credit: 'CR',
          amount: 94.87,
          details: 'Net revenue',
          vat_code_365: '017',
          vat_value: 0.17,
          payment: false,
          eucAccount: false,
          is_supplier: false,
          is_customer: false,
          customer_supplier_code_365: '',
        },
        {
          account_code_365: '216208',
          account_secondary_code: '',
          account_code_name: 'VAT 17%-OUT',
          debit_credit: 'CR',
          amount: 16.13,
          details: 'VAT output',
          vat_code_365: '017',
          vat_value: 0.17,
          payment: false,
          eucAccount: false,
          is_supplier: false,
          is_customer: false,
          customer_supplier_code_365: '',
        },
      ],
    },
  ],
  transactionTypes: [
    { transaction_type_code_365: 'BI', transaction_type_name: 'Batch Sales Invoices' },
    { transaction_type_code_365: 'SI', transaction_type_name: 'Sales Invoices From Stock' },
    { transaction_type_code_365: 'RC', transaction_type_name: 'Receipts From Customers' },
  ],
  sales: [
    {
      sale_date_local: '2026-11-27',
      item_code_365: 'ARTICLE01-BLK-290',
      item_name: 'ARTICLE 01',
      qty_sold: 4,
      total_cost: 67.24,
      total_net: 50.43,
      total_discount: 0,
      total_before_vat: 50.43,
      total_vat: 9.57,
      total_gross: 60,
      total_profit: -16.81,
    },
  ],
  loyaltyInvoices: [
    {
      invoice: {
        invoice_header: {
          invoice_no_365: 'CC10000075',
          invoice_type: 'SALE',
          invoice_date_local: '2026-11-25',
          invoice_date_utc0: '2026-11-25 12:28:17',
          customer_code_365: '00100010',
          customer_name: 'ALEX BALDWIN',
          customer_email: 'alex@example.com',
          agent_code_365: 'AG1',
          agent_name: 'Agent One',
          points_earned: 15,
          points_redeemed: 0,
          store_code_365: '100',
          user_code_365: 'cashier1',
          total_sub: 42.02,
          total_discount: 2.52,
          total_vat: 7.5,
          total_grand: 47,
        },
        list_invoice_details: [
          { line_number: 1, item_code_365: 'ART1', line_quantity: 1 },
          { line_number: 2, item_code_365: 'ART2', line_quantity: 2 },
        ],
        list_invoice_payments: [
          { payment_code_365: 'P1', payment_amount: 20.5 },
          { payment_code_365: 'P2', payment_amount: 26.5 },
        ],
      },
    },
  ],
};

function createMockFetch(recorder = [], overrides = {}, expectedToken = null) {
  return async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    const method = (init.method ?? 'GET').toUpperCase();
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    recorder.push({ method, pathname: url.pathname, searchParams: Object.fromEntries(url.searchParams), body, signal: init.signal });

    if (overrides[url.pathname]) {
      return overrides[url.pathname](url, method, body, init);
    }

    switch (url.pathname) {
      case '/test_connection':
        assert.equal(url.searchParams.has('token'), false, 'test_connection must not send token');
        return jsonHttpResponse({ response_code: '1', response_msg: 'OK', response_id: '' });
      case '/test_login':
        if (expectedToken !== null) assert.equal(url.searchParams.get('token'), expectedToken);
        return jsonHttpResponse({ response_code: '1', response_msg: 'OK', response_id: '' });
      case '/settings':
        return jsonHttpResponse(FIXTURES.settings);
      case '/list_accounts': {
        assert.equal(method, 'POST');
        if (expectedToken !== null) assert.equal(body.api_credentials.token, expectedToken);
        if (body.filter_define.only_counted === 'Y') {
          return jsonHttpResponse(okResponse({ total_accounts: FIXTURES.accounts.length, list_accounts: null }));
        }
        return jsonHttpResponse(okResponse({ total_accounts: FIXTURES.accounts.length, list_accounts: FIXTURES.accounts }));
      }
      case '/list_banks': {
        if (!url.searchParams.has('page_number')) {
          return jsonHttpResponse(okResponse({ total_count_list_banks: FIXTURES.banks.length }));
        }
        return jsonHttpResponse(okResponse({ list_banks: FIXTURES.banks }));
      }
      case '/list_currencies':
        return jsonHttpResponse(okResponse({ list_currencies: FIXTURES.currencies }));
      case '/list_vat':
        return jsonHttpResponse(okResponse({ list_vat: FIXTURES.vat }));
      case '/list_payment_types':
        return jsonHttpResponse(okResponse({ list_payment_types: FIXTURES.paymentTypes }));
      case '/list_accounting_transactions_types':
        return jsonHttpResponse(
          okResponse({
            total_transactions_types: FIXTURES.transactionTypes.length,
            list_transactions_types: FIXTURES.transactionTypes,
          }),
        );
      case '/list_customers': {
        assert.equal(method, 'POST');
        if (body.filter_define.only_counted === 'Y') {
          return jsonHttpResponse(
            okResponse({ total_count_list_customers: FIXTURES.customers.length, list_customers: null }),
          );
        }
        return jsonHttpResponse(
          okResponse({ total_count_list_customers: FIXTURES.customers.length, list_customers: FIXTURES.customers }),
        );
      }
      case '/list_customer_receipts': {
        assert.equal(method, 'POST');
        if (body.filter_define.only_counted === 'Y') {
          return jsonHttpResponse(
            okResponse({ total_count_receipts: FIXTURES.receipts.length, list_receipts: null }),
          );
        }
        return jsonHttpResponse(
          okResponse({ total_count_receipts: FIXTURES.receipts.length, list_receipts: FIXTURES.receipts }),
        );
      }
      case '/list_journal_entries': {
        if (!url.searchParams.has('page_number')) {
          return jsonHttpResponse(
            okResponse({ total_count_list_journal_entries: FIXTURES.journalEntries.length }),
          );
        }
        return jsonHttpResponse(okResponse({ list_journal_entries: FIXTURES.journalEntries }));
      }
      case '/list_accounting_transactions': {
        if (!url.searchParams.has('page_number')) {
          return jsonHttpResponse(
            okResponse({ total_count_list_transactions: FIXTURES.accountingTransactions.length }),
          );
        }
        return jsonHttpResponse(okResponse({ list_transactions: FIXTURES.accountingTransactions }));
      }
      case '/list_sales': {
        assert.equal(method, 'POST');
        if (body.filter_define.only_counted === 'Y') {
          return jsonHttpResponse(
            okResponse({ total_count_list_sales: FIXTURES.sales.length, list_sales: null }),
          );
        }
        return jsonHttpResponse(
          okResponse({ total_count_list_sales: FIXTURES.sales.length, list_sales: FIXTURES.sales }),
        );
      }
      case '/list_loyalty_invoices': {
        assert.equal(method, 'POST');
        if (body.filter_define.only_counted === 'Y') {
          return jsonHttpResponse(
            okResponse({ total_count_list_invoices: FIXTURES.loyaltyInvoices.length, list_invoices: null }),
          );
        }
        return jsonHttpResponse(
          okResponse({
            total_count_list_invoices: FIXTURES.loyaltyInvoices.length,
            list_invoices: FIXTURES.loyaltyInvoices,
          }),
        );
      }
      default:
        return jsonHttpResponse({ api_response: { response_code: '0', response_msg: `Unexpected path ${url.pathname}` } }, 404);
    }
  };
}

/**
 * Minimal parser for `financial_accounting.hub-contract.yaml` so tests also
 * cross-check against the live `intera-core` fixture whenever it is present on disk.
 */
function parseHubContractYaml(filePath) {
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  let contractKey = '';
  const schemas = {};
  let currentDs = null;
  let currentField = null;
  for (const line of lines) {
    let m;
    if ((m = /^contractKey:\s*(\S+)/.exec(line))) {
      contractKey = m[1];
    } else if ((m = /^  - key:\s*(\S+)/.exec(line))) {
      currentDs = `${contractKey}.${m[1]}`;
      schemas[currentDs] = {};
      currentField = null;
    } else if (currentDs && (m = /^      - key:\s*(\S+)/.exec(line))) {
      currentField = m[1];
    } else if (currentDs && currentField && (m = /^        type:\s*(\S+)/.exec(line))) {
      schemas[currentDs][currentField] = m[1];
    }
  }
  return { contractKey, schemas };
}

function getSource(id) {
  const ds = builtBundle.dataSources.find((s) => s.id === id);
  assert.ok(ds, `Missing dataSource "${id}"`);
  return ds;
}

describe('Powersoft365 integration bundle', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    harness.clearResponseCache();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('exports valid Contract 2 manifest, setup_guide, and 12 datasources', () => {
    const { manifest, dataSources, getDataSources, testConnection } = builtBundle;
    assert.equal(manifest.id, 'intera-powersoft365-integration');
    assert.equal(manifest.name, 'Powersoft365');
    assert.equal(manifest.version, '1.0.0');
    assert.equal(manifest.kind, 'readonly_api');
    assert.equal(manifest.compatibility.integration_contract, 2);
    assert.deepEqual(manifest.capabilities, ['datasource']);
    assert.equal(typeof testConnection, 'function');
    assert.equal(getDataSources(), dataSources);
    assert.equal(dataSources.length, 12);

    assert.equal(typeof manifest.setup_guide, 'string');
    assert.ok(manifest.setup_guide.length > 50);

    for (const ds of dataSources) {
      if (ds.id === 'ps_sales') {
        assert.equal(
          ds.fields.some((f) => f.identity === true),
          false,
          'ps_sales is an aggregated report without a stable row identity',
        );
        assert.equal(
          ds.fields.some((f) => f.name === 'sale_row_id'),
          false,
          'ps_sales must not expose a synthetic sale_row_id column',
        );
      } else {
        assert.ok(
          ds.fields.some((f) => f.identity === true),
          `${ds.id} must declare at least one identity field`,
        );
      }
      assert.equal(ds.parameters, undefined, `${ds.id} must not declare unbound parameters`);
    }
  });

  it('declares strictly injective providesGlobal mappings matching financial_accounting@1.0.0', () => {
    const provided = builtBundle.dataSources.filter((s) => s.providesGlobal !== undefined);
    const nativeOnly = builtBundle.dataSources.filter((s) => s.providesGlobal === undefined);

    assert.equal(provided.length, 8);
    assert.deepEqual(
      nativeOnly.map((s) => s.id).sort(),
      [
        'ps_accounting_transaction_types',
        'ps_accounting_transactions',
        'ps_loyalty_invoices',
        'ps_sales',
      ],
    );

    const standardIds = provided.map((s) => s.providesGlobal.integrationStandardId).sort();
    assert.deepEqual(standardIds, Object.keys(EXPECTED_STANDARD_SCHEMAS).sort());

    // Also verify against the live intera-core hub contract YAML when checked out next to intera-integrations.
    const coreContractPath = path.resolve(
      __dirname,
      '../../../../../../intera-core/core/test/fixtures/demo-finance/financial_accounting.hub-contract.yaml',
    );
    const liveSchemas = fs.existsSync(coreContractPath)
      ? parseHubContractYaml(coreContractPath).schemas
      : null;

    for (const source of provided) {
      const { integrationStandardId, fieldMap } = source.providesGlobal;
      const expectedFields = EXPECTED_STANDARD_SCHEMAS[integrationStandardId];
      assert.ok(expectedFields, `Unexpected standard id ${integrationStandardId}`);

      const localFieldTypes = new Map(source.fields.map((f) => [f.name, f.type]));
      const entries = Object.entries(fieldMap);
      assert.ok(entries.length > 0, `${source.id} fieldMap must not be empty`);

      // Strict 1:1 injectivity (FR-08): no two global fields share one local column.
      const localTargets = entries.map(([, local]) => local);
      assert.equal(
        new Set(localTargets).size,
        localTargets.length,
        `${source.id} providesGlobal.fieldMap must be strictly injective`,
      );

      for (const [globalField, localField] of entries) {
        assert.ok(
          globalField in expectedFields,
          `${source.id}: unknown standard field "${globalField}" in ${integrationStandardId}`,
        );
        const localType = localFieldTypes.get(localField);
        assert.ok(
          localType !== undefined,
          `${source.id}: mapped local field "${localField}" missing from datasource.fields`,
        );
        assert.equal(
          localType,
          expectedFields[globalField],
          `${source.id}: type mismatch for ${globalField} -> ${localField}`,
        );

        if (liveSchemas !== null) {
          assert.ok(
            integrationStandardId in liveSchemas,
            `Live intera-core contract missing ${integrationStandardId}`,
          );
          assert.equal(
            liveSchemas[integrationStandardId][globalField],
            localType,
            `Live intera-core contract mismatch for ${integrationStandardId}.${globalField}`,
          );
        }
      }
    }
  });

  it('validates config URL safety, token presence, and numeric bounds', () => {
    assert.throws(() => harness.parsePowersoft365Config({}), /token/);
    assert.throws(
      () => harness.parsePowersoft365Config({ token: 't', base_url: 'http://api.example.com' }),
      /https/,
    );
    assert.throws(
      () => harness.parsePowersoft365Config({ token: 't', base_url: 'https://user:pass@api.example.com' }),
      /userinfo/,
    );
    assert.throws(
      () => harness.parsePowersoft365Config({ token: 't', base_url: 'https://api.example.com?token=abc' }),
      /query/,
    );
    assert.throws(
      () => harness.parsePowersoft365Config({ token: 't', base_url: 'https://api.example.com#frag' }),
      /fragment/,
    );
    assert.throws(() => harness.parsePowersoft365Config({ token: 't', max_pages: 0 }), /max_pages/);
    assert.throws(() => harness.parsePowersoft365Config({ token: 't', page_size: 5 }), /page_size/);
    assert.throws(
      () => harness.parsePowersoft365Config({ token: 't', pagination_timeout_sec: 30 }),
      /pagination_timeout_sec/,
    );

    const loopback = harness.parsePowersoft365Config({
      token: 't',
      base_url: 'http://127.0.0.1:8080/',
    });
    assert.equal(loopback.baseUrl, 'http://127.0.0.1:8080');
  });

  it('runs testConnection without request_password_365 and verifies test_connection -> test_login -> settings', async () => {
    const config = freshConfig();
    const calls = [];
    globalThis.fetch = createMockFetch(calls, {}, config.token);

    const result = await builtBundle.testConnection({
      config,
      instanceId: 'inst-1',
      instanceSlug: 'ps',
    });

    assert.deepEqual(
      calls.map((c) => `${c.method} ${c.pathname}`),
      ['GET /test_connection', 'GET /test_login', 'GET /settings'],
    );
    assert.match(result.detail, /Powersoft Demo/);
    assert.match(result.detail, /EUR/);
    assert.match(result.detail, /store 111/);
    assert.match(result.detail, /station 1003/);
  });

  it('rejects non-1 api_response and redacts token and request_password_365 from every error path', async () => {
    const config = freshConfig();
    // 1. Upstream business error echoing secrets
    globalThis.fetch = createMockFetch([], {
      '/test_login': () =>
        jsonHttpResponse({
          response_code: '0',
          response_msg: `Invalid token ${config.token} at https://api.powersoft365.com/test_login?token=${config.token}`,
        }),
    });

    await assert.rejects(
      () => builtBundle.testConnection({ config, instanceId: null, instanceSlug: null }),
      (error) => {
        assert.match(error.message, /response_code=0/);
        assert.equal(error.message.includes(config.token), false, 'token must be redacted');
        assert.match(error.message, /\[REDACTED\]/);
        return true;
      },
    );

    // 2. Network error echoing URL with query token
    const netConfig = freshConfig();
    globalThis.fetch = async (url) => {
      throw new TypeError(`fetch failed for ${url}`);
    };
    const banksSource = getSource('ps_bank_accounts');
    await assert.rejects(
      () => banksSource.getData({}, { config: netConfig }),
      (error) => {
        assert.equal(error.message.includes(netConfig.token), false, 'token must never leak from network errors');
        assert.match(error.message, /\[REDACTED\]/);
        return true;
      },
    );

    // 3. Redaction helper scrubs both raw and URL-encoded secrets
    const encoded = encodeURIComponent(TEST_SALES_PASSWORD);
    const scrubbed = harness.redactSecrets(
      `err ${TEST_SALES_PASSWORD} and ${encoded} and ?token=abc123`,
      [TEST_SALES_PASSWORD],
    );
    assert.equal(scrubbed.includes(TEST_SALES_PASSWORD), false);
    assert.equal(scrubbed.includes(encoded), false);
    assert.equal(scrubbed.includes('abc123'), false);
  });

  it('loads all 8 financial_accounting datasources with exact Powersoft365 normalizations', async () => {
    const config = freshConfig();
    const calls = [];
    globalThis.fetch = createMockFetch(calls, {}, config.token);

    // 1. ps_organisation
    const orgRows = await getSource('ps_organisation').getData({}, { config });
    assert.equal(orgRows.length, 1);
    assert.equal(orgRows[0].organisation_id, 'CY10300001X');
    assert.equal(orgRows[0].name, 'Powersoft Demo');
    assert.equal(orgRows[0].legal_name, 'Powersoft Demo Ltd');
    assert.equal(orgRows[0].base_currency, 'EUR');
    assert.equal(orgRows[0].source_system, 'powersoft365');

    // 2. ps_accounts — verifies POST /list_accounts + page_size clamped to 100 + bank enrichment
    const accountRows = await getSource('ps_accounts').getData(
      {},
      { config: { ...config, page_size: 250 } },
    );
    const accountsCall = calls.find((c) => c.pathname === '/list_accounts' && c.body.filter_define.only_counted === 'N');
    assert.equal(accountsCall.body.filter_define.page_size, 100, 'list_accounts page_size must be clamped to 100');
    assert.equal(accountRows.length, 3);
    const goodwill = accountRows.find((r) => r.account_id === '001110');
    assert.equal(goodwill.account_code_365, '001110'); // preserves leading zeros
    assert.equal(goodwill.account_class, 'ASSET');
    assert.equal(goodwill.is_bank_account, false);
    assert.equal(goodwill.currency_code, null); // non-bank accounts carry no currency in list_accounts
    const cashAcc = accountRows.find((r) => r.account_id === '124001');
    assert.equal(cashAcc.is_bank_account, true);
    assert.equal(cashAcc.currency_code, 'USD'); // inherited from list_banks
    const salesAcc = accountRows.find((r) => r.account_id === '411108');
    assert.equal(salesAcc.status, 'inactive');
    assert.equal(salesAcc.account_class, 'REVENUE');

    // 3. ps_bank_accounts — strips Delphi sentinel date 1899-12-30
    const bankRows = await getSource('ps_bank_accounts').getData({}, { config });
    assert.equal(bankRows.length, 2);
    const cashBank = bankRows.find((r) => r.bank_account_id === 'CASH');
    assert.equal(cashBank.bank_code_365, 'CASH');
    assert.equal(cashBank.name, 'CASH A/C');
    assert.equal(cashBank.bank_name, 'CASH A/C');
    assert.equal(cashBank.expiry_date, null);
    assert.equal(cashBank.status, 'inactive');

    // 4. ps_currencies — trims trailing whitespace
    const currencyRows = await getSource('ps_currencies').getData({}, { config });
    assert.equal(currencyRows.find((r) => r.currency_code_365 === 'CYP').currency_name, 'CYPRUS POUND');

    // 5. ps_tax_rates — distinguishes zero vs exempt vs domestic
    const vatRows = await getSource('ps_tax_rates').getData({}, { config });
    assert.equal(vatRows.find((r) => r.vat_code_365 === '000').report_tax_type, 'zero');
    assert.equal(vatRows.find((r) => r.vat_code_365 === '019').report_tax_type, 'domestic');
    const exempt = vatRows.find((r) => r.vat_code_365 === 'EXM');
    assert.equal(exempt.report_tax_type, 'exempt');
    assert.equal(exempt.effective_rate, 0);
    assert.equal(exempt.status, 'inactive');

    // 6. ps_customers — customers only, balance mapped, person vs company display_name, no fabricated currency_code
    const customersSource = getSource('ps_customers');
    assert.equal(
      customersSource.fields.some((f) => f.name === 'currency_code'),
      false,
      'ps_customers must leave currency_code unmapped when API omits it',
    );
    assert.equal('currency_code' in customersSource.providesGlobal.fieldMap, false);
    const customerRows = await customersSource.getData({}, { config });
    assert.equal(customerRows.length, 2);
    const alex = customerRows.find((r) => r.customer_code_365 === '00100010');
    assert.equal(alex.display_name, 'ALEX BALDWIN');
    assert.equal(alex.is_customer, true);
    assert.equal(alex.is_supplier, false);
    assert.equal(alex.balance, 245.5);
    assert.equal(alex.account_code_365, '1221102');
    assert.equal('currency_code' in alex, false);
    const acme = customerRows.find((r) => r.customer_code_365 === '10000099');
    assert.equal(acme.display_name, 'Acme Trading Ltd');
    assert.equal(acme.status, 'inactive');

    // 7. ps_customer_receipts — direction + positive magnitude + signed_amount + bank_account_id, no fabricated currency_code
    const receiptsSource = getSource('ps_customer_receipts');
    assert.equal(
      receiptsSource.fields.some((f) => f.name === 'currency_code'),
      false,
      'ps_customer_receipts must leave currency_code unmapped when API omits it',
    );
    assert.equal('currency_code' in receiptsSource.providesGlobal.fieldMap, false);
    assert.equal(receiptsSource.providesGlobal.fieldMap.bank_currency_code, 'bank_currency_code');
    const paymentRows = await receiptsSource.getData({}, { config });
    assert.equal(paymentRows.length, 2);
    const receipt = paymentRows.find((r) => r.transaction_code_365 === '00100002');
    assert.equal(receipt.payment_direction, 'receipt');
    assert.equal(receipt.amount, 111);
    assert.equal(receipt.signed_amount, 111);
    assert.equal(receipt.bank_account_id, 'CASH');
    assert.equal(receipt.bank_currency_code, 'EUR');
    assert.equal('currency_code' in receipt, false);
    const refund = paymentRows.find((r) => r.transaction_code_365 === '10002569');
    assert.equal(refund.payment_direction, 'disbursement');
    assert.equal(refund.amount, 1000);
    assert.equal(refund.signed_amount, -1000);
    assert.equal(refund.bank_account_id, '111-11-11');
    assert.equal(refund.cheque_date, null);

    // 8. ps_journal_entries — DR/CR split + distinct account_id & account_code_365
    const jeRows = await getSource('ps_journal_entries').getData({}, { config });
    assert.equal(jeRows.length, 2);
    const dr = jeRows.find((r) => r.journal_entry_id_365 === '31');
    assert.equal(dr.entry_number, '31');
    assert.equal(dr.account_id, '122102');
    assert.equal(dr.account_code_365, '122102');
    assert.equal(dr.debit, 100);
    assert.equal(dr.credit, 0);
    assert.equal(dr.amount_base, 100);
    const cr = jeRows.find((r) => r.journal_entry_id_365 === '32');
    assert.equal(cr.debit, 0);
    assert.equal(cr.credit, 100);
    assert.equal(cr.amount_base, -100);
    assert.equal(cr.interface_date, null);
  });

  it('passes interface_flag=all&interface_status=all on list_accounting_transactions and maps vat_value as vat_rate (not tax_amount)', async () => {
    const config = freshConfig();
    const calls = [];
    globalThis.fetch = createMockFetch(calls, {}, config.token);

    const txSource = getSource('ps_accounting_transactions');
    assert.equal(
      txSource.fields.some((f) => f.name === 'tax_amount'),
      false,
      'vat_value must never be exposed as tax_amount',
    );
    assert.equal(
      txSource.fields.some((f) => f.name === 'vat_rate'),
      true,
      'vat_value must be exposed as vat_rate',
    );

    const rows = await txSource.getData({}, { config });
    assert.equal(rows.length, 3);

    const txCalls = calls.filter((c) => c.pathname === '/list_accounting_transactions');
    assert.equal(txCalls.length, 2); // count + page 1
    for (const call of txCalls) {
      assert.equal(call.searchParams.interface_flag, 'all');
      assert.equal(call.searchParams.interface_status, 'all');
    }

    const salesLine = rows.find((r) => r.account_code_365 === '411108');
    assert.equal(salesLine.line_id, '00100001:2');
    assert.equal(salesLine.amount, 94.87);
    assert.equal(salesLine.credit, 94.87);
    assert.equal(salesLine.debit, 0);
    assert.equal(salesLine.vat_code_365, '017');
    assert.equal(salesLine.vat_rate, 0.17);
    assert.equal(salesLine.cost_center, 'CC-01');

    const custLine = rows.find((r) => r.account_code_365 === '122103');
    assert.equal(custLine.is_customer, true);
    assert.equal(custLine.customer_supplier_code_365, '100000125');
  });

  it('loads native ps_accounting_transaction_types, ps_loyalty_invoices, and enforces request_password_365 only on ps_sales', async () => {
    const config = freshConfig();
    const calls = [];
    globalThis.fetch = createMockFetch(calls, {}, config.token);

    const types = await getSource('ps_accounting_transaction_types').getData({}, { config });
    assert.equal(types.length, 3);
    assert.equal(types[0].transaction_type_code_365, 'BI');

    const invoices = await getSource('ps_loyalty_invoices').getData({}, { config });
    assert.equal(invoices.length, 1);
    assert.equal(invoices[0].invoice_no_365, 'CC10000075');
    assert.equal(invoices[0].paid_amount, 47);
    assert.equal(invoices[0].payment_count, 2);
    assert.equal(invoices[0].line_count, 2);

    // ps_sales fails cleanly when request_password_365 is omitted
    await assert.rejects(
      () => getSource('ps_sales').getData({}, { config }),
      /request_password_365/,
    );

    // ps_sales succeeds when request_password_365 is supplied
    const sales = await getSource('ps_sales').getData(
      {},
      { config: { ...config, request_password_365: TEST_SALES_PASSWORD } },
    );
    assert.equal(sales.length, 1);
    assert.equal(sales[0].item_code_365, 'ARTICLE01-BLK-290');
    assert.equal(sales[0].total_cost, 67.24);
    assert.equal(sales[0].total_profit, -16.81);
    const salesCall = calls.find((c) => c.pathname === '/list_sales' && c.body.filter_define.only_counted === 'N');
    assert.equal(salesCall.body.filter_define.request_password_365, TEST_SALES_PASSWORD);
  });

  it('fails rather than truncates when max_pages or pagination_timeout_sec is exceeded, and isolates caller cancellation across shared in-flight loads', async () => {
    // 1. Fail-fast when GET count exceeds max_pages * page_size (both ps_journal_entries and ps_accounting_transactions)
    const config = freshConfig({ page_size: 10, max_pages: 2 });
    const calls = [];
    globalThis.fetch = createMockFetch(calls, {
      '/list_journal_entries': (url) => {
        if (!url.searchParams.has('page_number')) {
          return jsonHttpResponse(okResponse({ total_count_list_journal_entries: 500 }));
        }
        throw new Error('should not fetch data pages after count exceeds max_pages * page_size');
      },
      '/list_accounting_transactions': (url) => {
        if (!url.searchParams.has('page_number')) {
          return jsonHttpResponse(okResponse({ total_count_list_transactions: 25 }));
        }
        throw new Error('should not fetch data pages after count exceeds max_pages * page_size');
      },
    });

    await assert.rejects(
      () => getSource('ps_journal_entries').getData({}, { config }),
      /500 records.*max_pages=2.*page_size=10.*raise max_pages or page_size/,
    );
    await assert.rejects(
      () => getSource('ps_accounting_transactions').getData({}, { config }),
      /25 records.*max_pages=2.*page_size=10.*raise max_pages or page_size/,
    );
    assert.equal(
      calls.filter((c) => c.pathname === '/list_journal_entries').length,
      1,
      'must fail immediately after the count call without fetching wasted pages',
    );
    assert.equal(
      calls.filter((c) => c.pathname === '/list_accounting_transactions').length,
      1,
    );

    // 2. Fail on POST count overflow too (ps_customers)
    const postConfig = freshConfig({ page_size: 10, max_pages: 2 });
    globalThis.fetch = createMockFetch([], {
      '/list_customers': (_url, _method, body) => {
        if (body.filter_define.only_counted === 'Y') {
          return jsonHttpResponse(okResponse({ total_count_list_customers: 21, list_customers: null }));
        }
        throw new Error('should fail fast on count overflow');
      },
    });
    await assert.rejects(
      () => getSource('ps_customers').getData({}, { config: postConfig }),
      /21 records.*max_pages=2.*page_size=10/,
    );

    // 3. Fail when pagination time budget expires mid-read (never silently return partial pages)
    const client = new harness.Powersoft365Client(
      harness.parsePowersoft365Config(freshConfig({ page_size: 10, max_pages: 50 })),
    );
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      if (!url.searchParams.has('page_number')) {
        return jsonHttpResponse(okResponse({ total_count_list_journal_entries: 30 }));
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
      const batch = Array.from({ length: 10 }, (_, idx) => ({ journal_entry_id_365: String(idx + 1) }));
      return jsonHttpResponse(okResponse({ list_journal_entries: batch }));
    };
    await assert.rejects(
      () =>
        client.paginateGet({
          path: '/list_journal_entries',
          query: { interface_flag: 'all', interface_status: 'all' },
          listField: 'list_journal_entries',
          countField: 'total_count_list_journal_entries',
          pageSize: 10,
          maxPages: 50,
          paginationTimeoutMs: 15,
        }),
      /exceeded the pagination time budget/,
    );

    // 4. Shared in-flight load: cancelling the first caller must NOT abort concurrent callers on the same key
    const sharedConfig = freshConfig();
    let resolveCurrencies;
    let currencyFetches = 0;
    globalThis.fetch = createMockFetch([], {
      '/list_currencies': () => {
        currencyFetches += 1;
        return new Promise((resolve) => {
          resolveCurrencies = () => resolve(jsonHttpResponse(okResponse({ list_currencies: FIXTURES.currencies })));
        });
      },
    });

    const controller1 = new AbortController();
    const controller2 = new AbortController();
    const firstCall = getSource('ps_currencies').getData(
      {},
      { config: sharedConfig, signal: controller1.signal },
    );
    const secondCall = getSource('ps_currencies').getData(
      {},
      { config: sharedConfig, signal: controller2.signal },
    );

    // Wait a microtask so both callers share the same in-flight fetch, then cancel only caller 1
    await new Promise((resolve) => setTimeout(resolve, 10));
    controller1.abort(new DOMException('Caller 1 cancelled', 'AbortError'));
    await assert.rejects(() => firstCall, /Abort|cancelled/i);

    resolveCurrencies();
    const secondRows = await secondCall;
    assert.equal(currencyFetches, 1, 'both callers must share one upstream request');
    assert.equal(secondRows.length, 2, 'caller 2 must succeed even after caller 1 was cancelled');

    // 5. Direct uncached client.get still respects an explicit AbortSignal
    const directClient = new harness.Powersoft365Client(harness.parsePowersoft365Config(freshConfig()));
    const directController = new AbortController();
    globalThis.fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        if (init?.signal?.aborted) {
          reject(init.signal.reason ?? new DOMException('Aborted', 'AbortError'));
          return;
        }
        init?.signal?.addEventListener(
          'abort',
          () => reject(init.signal.reason ?? new DOMException('Aborted', 'AbortError')),
          { once: true },
        );
      });
    const directPending = directClient.get('/test_login', {}, { signal: directController.signal });
    directController.abort(new DOMException('Direct abort', 'AbortError'));
    await assert.rejects(() => directPending, /Abort|Direct abort/i);
  });

  it('requires company_id when GET /settings omits VAT, TIN, and store_code_365', async () => {
    const emptySettings = okResponse({
      settings: {
        store_code_365: '',
        station_code_365: '1003',
        total_decimals: 2,
        default_currency: { currency_code_365: 'EUR' },
        company_info: {
          company_name: 'Unnamed Co',
          company_name_in_reports: '',
          vat_registration_number: '',
          tax_identification_number: '',
        },
      },
    });
    globalThis.fetch = createMockFetch([], {
      '/settings': () => jsonHttpResponse(emptySettings),
    });

    const missingIdConfig = freshConfig();
    await assert.rejects(
      () => builtBundle.testConnection({ config: missingIdConfig, instanceId: null, instanceSlug: null }),
      /company_id/,
    );
    await assert.rejects(
      () => getSource('ps_organisation').getData({}, { config: missingIdConfig }),
      /company_id/,
    );

    const explicitIdConfig = freshConfig({ company_id: 'tenant-cy-01' });
    const conn = await builtBundle.testConnection({
      config: explicitIdConfig,
      instanceId: 'inst-2',
      instanceSlug: 'ps2',
    });
    assert.match(conn.detail, /Unnamed Co/);
    const orgRows = await getSource('ps_organisation').getData({}, { config: explicitIdConfig });
    assert.equal(orgRows[0].organisation_id, 'tenant-cy-01');
    assert.equal(orgRows[0].source_company_id, 'tenant-cy-01');
  });

  it('computes resolveDateWindow accurately when only an upper bound is provided', () => {
    const nowMs = Date.parse('2026-12-24T12:00:00Z');
    const emptyShape = harness.analyzeQuery({});

    // Upper bound older than now - historyDays must anchor lower bound at upper - historyDays
    const historicalUpper = harness.resolveDateWindow(
      emptyShape,
      { to: '2025-01-31' },
      ['receipt_date_local'],
      90,
      nowMs,
    );
    assert.deepEqual(historicalUpper, { fromDate: '2024-11-02', toDate: '2025-02-01' });

    // Same via query filter upper bound (`<=`)
    const filterUpperShape = harness.analyzeQuery(
      {
        filter: {
          type: 'condition',
          field: 'receipt_date_local',
          operator: '<=',
          value: '2025-01-31',
        },
      },
      undefined,
      undefined,
      'UTC',
    );
    const filterUpper = harness.resolveDateWindow(
      filterUpperShape,
      {},
      ['receipt_date_local'],
      90,
      nowMs,
    );
    assert.deepEqual(filterUpper, { fromDate: '2024-11-02', toDate: '2025-02-01' });

    // Upper bound in the future still anchors lower bound at now - historyDays (never pushes lower into the future)
    const futureUpper = harness.resolveDateWindow(
      emptyShape,
      { to: '2027-06-01' },
      ['receipt_date_local'],
      90,
      nowMs,
    );
    assert.deepEqual(futureUpper, { fromDate: '2026-09-25', toDate: '2027-06-02' });

    // Both bounds explicit
    const explicitBoth = harness.resolveDateWindow(
      emptyShape,
      { from: '2025-01-10', to: '2025-01-31' },
      ['receipt_date_local'],
      90,
      nowMs,
    );
    assert.deepEqual(explicitBoth, { fromDate: '2025-01-09', toDate: '2025-02-01' });
  });

  it('executes evaluateDataQuery filters, grouping, aggregates, and sorting over loaded rows', async () => {
    const config = freshConfig();
    globalThis.fetch = createMockFetch();

    const aggregated = await getSource('ps_accounting_transactions').getData(
      {
        filter: {
          type: 'condition',
          field: 'debit_credit',
          operator: '=',
          value: 'CR',
        },
        groupBy: ['vat_code_365'],
        expressions: [
          {
            alias: 'vat_code_365',
            expression: { type: 'field', field: 'vat_code_365' },
          },
          {
            alias: 'total_credit',
            expression: { type: 'aggregate', action: 'sum', field: 'credit' },
          },
          {
            alias: 'line_count',
            expression: { type: 'aggregate', action: 'count' },
          },
        ],
      },
      { config },
    );

    assert.equal(aggregated.length, 1);
    assert.equal(aggregated[0].vat_code_365, '017');
    assert.equal(Number(aggregated[0].total_credit.toFixed(2)), 111);
    assert.equal(aggregated[0].line_count, 2);

    // Paging and sorting check
    const sorted = await getSource('ps_accounts').getData(
      {
        orderBy: [{ field: 'account_code_365', direction: 'desc' }],
        limit: 2,
        offset: 0,
      },
      { config },
    );
    assert.deepEqual(sorted.rows ? sorted.rows.map((r) => r.account_code_365) : sorted.map((r) => r.account_code_365), [
      '411108',
      '124001',
    ]);
  });

  it('deduplicates concurrent reads in response cache and isolates credentials', async () => {
    const configA = freshConfig();
    const configB = freshConfig();
    let currencyHits = 0;
    globalThis.fetch = createMockFetch([], {
      '/list_currencies': () => {
        currencyHits += 1;
        return jsonHttpResponse(okResponse({ list_currencies: FIXTURES.currencies }));
      },
    });

    const source = getSource('ps_currencies');
    await Promise.all([
      source.getData({}, { config: configA }),
      source.getData({}, { config: configA }),
    ]);
    assert.equal(currencyHits, 1, 'concurrent calls with same token must share one in-flight fetch');

    // Different token must not reuse previous credential's cache entry
    await source.getData({}, { config: configB });
    assert.equal(currencyHits, 2);
  });
});
