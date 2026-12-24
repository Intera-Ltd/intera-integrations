import type { IPowersoft365Config } from '../config';
import {
  ACCOUNTS_MAX_PAGE_SIZE,
  CACHE_TTL_MS,
  COMPANY_ID_CONFIG_FIELD,
  REFERENCE_CACHE_TTL_MS,
  REQUEST_PASSWORD_CONFIG_FIELD,
} from '../constants';
import {
  Powersoft365Client,
  type IPaginatedResult,
  type PowersoftObject,
} from './client';

export interface IDateWindow {
  fromDate: string;
  toDate: string;
}

export interface ICompanyMetadata {
  sourceCompanyId: string;
  defaultCurrency: string | null;
  totalDecimals: number;
}

function asObject(value: unknown): PowersoftObject | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as PowersoftObject)
    : undefined;
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function asArrayOfObjects(value: unknown, label: string): PowersoftObject[] {
  if (!Array.isArray(value)) {
    throw new Error(`Powersoft365 response is missing expected array field "${label}"`);
  }
  return value.filter((item): item is PowersoftObject => asObject(item) !== undefined);
}

/**
 * Domain-level cached reader over {@link Powersoft365Client}.
 *
 * Reference tables (`settings`, `list_banks`, `list_currencies`, `list_vat`,
 * `list_payment_types`, `list_accounting_transactions_types`, `list_accounts`)
 * are cached for {@link REFERENCE_CACHE_TTL_MS}; transactional datasets use
 * {@link CACHE_TTL_MS}.
 *
 * Cached reads take no caller `AbortSignal` on purpose: concurrent callers
 * share one in-flight upstream load, and cancelling one caller must not abort
 * the fetch for the others. Each datasource call stops waiting independently
 * via `awaitWithSignal`.
 */
export class Powersoft365Reader {
  readonly client: Powersoft365Client;

  constructor(readonly config: IPowersoft365Config) {
    this.client = new Powersoft365Client(config);
  }

  async testConnection(signal?: AbortSignal): Promise<void> {
    await this.client.get('/test_connection', {}, { includeToken: false, signal });
  }

  async testLogin(signal?: AbortSignal): Promise<void> {
    await this.client.get('/test_login', {}, { includeToken: true, signal });
  }

  settings(): Promise<PowersoftObject> {
    return this.client.cachedRead('settings', REFERENCE_CACHE_TTL_MS, async () => {
      const response = await this.client.get('/settings');
      const settings = asObject(response.settings);
      if (settings === undefined) {
        throw new Error('Powersoft365 response for GET /settings is missing "settings" object');
      }
      return settings;
    });
  }

  async companyMetadata(): Promise<ICompanyMetadata> {
    const settings = await this.settings();
    const companyInfo = asObject(settings.company_info);
    const defaultCurrencyObj = asObject(settings.default_currency);
    const sourceCompanyId =
      this.config.companyId ??
      asNonEmptyString(companyInfo?.vat_registration_number) ??
      asNonEmptyString(companyInfo?.tax_identification_number) ??
      asNonEmptyString(settings.store_code_365);
    if (sourceCompanyId === null) {
      throw new Error(
        `Powersoft365 GET /settings did not return a company identifier (vat_registration_number, tax_identification_number, or store_code_365) — set "${COMPANY_ID_CONFIG_FIELD}" in the connection settings`,
      );
    }
    const defaultCurrency = asNonEmptyString(defaultCurrencyObj?.currency_code_365);
    const rawDecimals = settings.total_decimals;
    const totalDecimals =
      typeof rawDecimals === 'number' && Number.isInteger(rawDecimals) && rawDecimals >= 0 && rawDecimals <= 6
        ? rawDecimals
        : 2;
    return { sourceCompanyId, defaultCurrency, totalDecimals };
  }

  accounts(): Promise<IPaginatedResult<PowersoftObject>> {
    const pageSize = Math.min(this.config.pageSize, ACCOUNTS_MAX_PAGE_SIZE);
    const cacheKey = `accounts:${pageSize}:${this.config.maxPages}`;
    return this.client.cachedRead(cacheKey, REFERENCE_CACHE_TTL_MS, () =>
      this.client.paginatePost<PowersoftObject>({
        path: '/list_accounts',
        filterDefine: {
          active_type: 'all',
          nominal_type: 'all',
          account_code_365_selection: '',
          header_code_365_selection: '',
          vat_code_365_selection: '',
          account_type_selection: '',
        },
        listField: 'list_accounts',
        countField: 'total_accounts',
        pageSize,
        narrowHint: `raise max_pages (POST /list_accounts caps page_size at ${ACCOUNTS_MAX_PAGE_SIZE})`,
      }),
    );
  }

  banks(): Promise<IPaginatedResult<PowersoftObject>> {
    const cacheKey = `banks:${this.config.pageSize}:${this.config.maxPages}`;
    return this.client.cachedRead(cacheKey, REFERENCE_CACHE_TTL_MS, () =>
      this.client.paginateGet<PowersoftObject>({
        path: '/list_banks',
        query: { active_type: 'all' },
        listField: 'list_banks',
        countField: 'total_count_list_banks',
      }),
    );
  }

  currencies(): Promise<PowersoftObject[]> {
    return this.client.cachedRead('currencies', REFERENCE_CACHE_TTL_MS, async () => {
      const response = await this.client.get('/list_currencies');
      return asArrayOfObjects(response.list_currencies, 'list_currencies');
    });
  }

  vatRates(): Promise<PowersoftObject[]> {
    return this.client.cachedRead('vat:all', REFERENCE_CACHE_TTL_MS, async () => {
      const response = await this.client.get('/list_vat', { active_type: 'all' });
      return asArrayOfObjects(response.list_vat, 'list_vat');
    });
  }

  paymentTypes(): Promise<PowersoftObject[]> {
    return this.client.cachedRead('payment_types:all', REFERENCE_CACHE_TTL_MS, async () => {
      const response = await this.client.get('/list_payment_types', { active_type: 'all' });
      return asArrayOfObjects(response.list_payment_types, 'list_payment_types');
    });
  }

  accountingTransactionTypes(): Promise<PowersoftObject[]> {
    return this.client.cachedRead('accounting_transaction_types', REFERENCE_CACHE_TTL_MS, async () => {
      const response = await this.client.get('/list_accounting_transactions_types');
      return asArrayOfObjects(response.list_transactions_types, 'list_transactions_types');
    });
  }

  customers(): Promise<IPaginatedResult<PowersoftObject>> {
    const cacheKey = `customers:${this.config.pageSize}:${this.config.maxPages}`;
    return this.client.cachedRead(cacheKey, CACHE_TTL_MS, () =>
      this.client.paginatePost<PowersoftObject>({
        path: '/list_customers',
        filterDefine: {
          active_type: 'all',
          company_type: 'all',
          b2b_type: 'all',
          display_b2b_fields: true,
        },
        listField: 'list_customers',
        countField: 'total_count_list_customers',
      }),
    );
  }

  customerReceipts(window: IDateWindow): Promise<IPaginatedResult<PowersoftObject>> {
    const cacheKey = `customer_receipts:${window.fromDate}:${window.toDate}:${this.config.pageSize}:${this.config.maxPages}`;
    return this.client.cachedRead(cacheKey, CACHE_TTL_MS, () =>
      this.client.paginatePost<PowersoftObject>({
        path: '/list_customer_receipts',
        filterDefine: {
          receipt_type: 'all',
          receipt_customer_selection: '',
          receipt_reference_number_selection: '',
          receipt_payment_type_selection: '',
          receipt_cheque_number_selection: '',
          from_date: window.fromDate,
          to_date: window.toDate,
          sorting_by: 'ReceiptDate',
          sorting_type: 'descending',
        },
        listField: 'list_receipts',
        countField: 'total_count_receipts',
        narrowHint: 'narrow the date filter or raise max_pages / page_size',
      }),
    );
  }

  journalEntries(): Promise<IPaginatedResult<PowersoftObject>> {
    const cacheKey = `journal_entries:${this.config.pageSize}:${this.config.maxPages}`;
    return this.client.cachedRead(cacheKey, CACHE_TTL_MS, () =>
      this.client.paginateGet<PowersoftObject>({
        path: '/list_journal_entries',
        query: {
          interface_flag: 'all',
          interface_status: 'all',
        },
        listField: 'list_journal_entries',
        countField: 'total_count_list_journal_entries',
      }),
    );
  }

  /**
   * Always sends `interface_flag=all&interface_status=all` so Powersoft365 returns
   * the full schema (`cost_center`, `vat_code_365`, `vat_value`, `payment`,
   * `is_customer`, `is_supplier`, `customer_supplier_code_365`).
   */
  accountingTransactions(): Promise<IPaginatedResult<PowersoftObject>> {
    const cacheKey = `accounting_transactions:${this.config.pageSize}:${this.config.maxPages}`;
    return this.client.cachedRead(cacheKey, CACHE_TTL_MS, () =>
      this.client.paginateGet<PowersoftObject>({
        path: '/list_accounting_transactions',
        query: {
          interface_flag: 'all',
          interface_status: 'all',
        },
        listField: 'list_transactions',
        countField: 'total_count_list_transactions',
      }),
    );
  }

  sales(window: IDateWindow): Promise<IPaginatedResult<PowersoftObject>> {
    const password = this.config.requestPassword365;
    if (password === undefined) {
      return Promise.reject(
        new Error(
          `Powersoft365 datasource "ps_sales" requires the optional "${REQUEST_PASSWORD_CONFIG_FIELD}" ` +
            '(Sales Cost Password, Base64-encoded) in the connection settings to retrieve cost and profit figures.',
        ),
      );
    }
    const cacheKey = `sales:${window.fromDate}:${window.toDate}:${this.config.pageSize}:${this.config.maxPages}`;
    return this.client.cachedRead(cacheKey, CACHE_TTL_MS, () =>
      this.client.paginatePost<PowersoftObject>({
        path: '/list_sales',
        filterDefine: {
          from_date: window.fromDate,
          to_date: window.toDate,
          items_selection: '',
          models_selection: '',
          stores_selection: '',
          include_returns: true,
          is_summary: false,
          profit_based_on: 87,
          includes_vat: false,
          request_password_365: password,
        },
        listField: 'list_sales',
        countField: 'total_count_list_sales',
        narrowHint: 'narrow the date filter or raise max_pages / page_size',
      }),
    );
  }

  loyaltyInvoices(window: IDateWindow): Promise<IPaginatedResult<PowersoftObject>> {
    const cacheKey = `loyalty_invoices:${window.fromDate}:${window.toDate}:${this.config.pageSize}:${this.config.maxPages}`;
    return this.client.cachedRead(cacheKey, CACHE_TTL_MS, () =>
      this.client.paginatePost<PowersoftObject>({
        path: '/list_loyalty_invoices',
        filterDefine: {
          invoice_type: 'all',
          invoice_number_selection: '',
          invoice_customer_code_selection: '',
          invoice_customer_name_selection: '',
          invoice_customer_email_selection: '',
          invoice_customer_phone_selection: '',
          invoice_agent_code_selection: '',
          from_date: window.fromDate,
          to_date: window.toDate,
          sorting: [{ field_name: 'SessionDateTime', sorting_direction: 'descending' }],
        },
        listField: 'list_invoices',
        countField: 'total_count_list_invoices',
        narrowHint: 'narrow the date filter or raise max_pages / page_size',
      }),
    );
  }
}
