import { POWERSOFT365_FINANCE_PROVISIONS } from '../finance-provisions';
import {
  LOOKUP,
  activeStatus,
  bool,
  codeStr,
  date,
  flag,
  num,
  number,
  obj,
  psDate,
  str,
  systemFields,
  systemValues,
  text,
  type IPowersoft365SourceDefinition,
} from '../source-definition';

/**
 * Classifies Powersoft365 account types into standard financial classes
 * (`ASSET`, `LIABILITY`, `EQUITY`, `REVENUE`, `EXPENSE`). Unambiguous documented
 * names/codes only; `MEMO` or unrecognized types remain `null`.
 */
export function classifyAccountClass(typeName: string | null, typeCode: string | null): string | null {
  const normalizedName = (typeName ?? '').toLowerCase().replace(/[^a-z]/g, '');
  const normalizedCode = (typeCode ?? '').toUpperCase().trim();

  if (
    normalizedName === 'assets' ||
    normalizedName === 'fixedassets' ||
    normalizedName === 'currentassets' ||
    normalizedName === 'debtors' ||
    normalizedName === 'cashaccounts' ||
    normalizedName === 'stockinhand' ||
    normalizedName === 'vatinput' ||
    normalizedCode === 'AS'
  ) {
    return 'ASSET';
  }
  if (
    normalizedName === 'liabilities' ||
    normalizedName === 'currentliabilities' ||
    normalizedName === 'currentliabilites' ||
    normalizedName === 'shorttermliabilities' ||
    normalizedName === 'longtermliabilities' ||
    normalizedName === 'creditors' ||
    normalizedName === 'bankoverdraft' ||
    normalizedName === 'loans' ||
    normalizedName === 'vatoutput'
  ) {
    return 'LIABILITY';
  }
  if (normalizedName === 'capitalandreserves' || normalizedName === 'equity') {
    return 'EQUITY';
  }
  if (normalizedName === 'sales' || normalizedName === 'income' || normalizedName === 'revenue') {
    return 'REVENUE';
  }
  if (
    normalizedName === 'expenses' ||
    normalizedName === 'costofsales' ||
    normalizedName === 'purchase' ||
    normalizedName === 'purchases' ||
    normalizedName === 'manufacturingexpenses' ||
    normalizedName === 'finances'
  ) {
    return 'EXPENSE';
  }
  return null;
}

export const organisationSource: IPowersoft365SourceDefinition = {
  id: 'ps_organisation',
  name: 'Organisation',
  description:
    'Company profile, default currency, decimal precision, and store/station context from `GET /settings`.',
  providesGlobal: POWERSOFT365_FINANCE_PROVISIONS.ps_organisation,
  fields: [
    text('organisation_id', 'Organisation ID', { identity: true }),
    text('name', 'Name'),
    text('legal_name', 'Legal name'),
    text('base_currency', 'Base currency', { lookup: LOOKUP.currency }),
    text('vat_registration_number', 'VAT registration number'),
    text('tax_identification_number', 'Tax identification number'),
    text('store_code_365', 'Store code'),
    text('station_code_365', 'Station code'),
    number('quantity_decimals', 'Quantity decimals'),
    number('price_decimals', 'Price decimals'),
    number('total_decimals', 'Total decimals'),
    number('weighted_decimals', 'Weighted decimals'),
    text('email', 'Email'),
    text('website', 'Website'),
    text('iban', 'IBAN'),
    text('bic', 'BIC'),
    ...systemFields(),
  ],
  async load(reader, _shape, _params, readAtIso) {
    const [settings, meta] = await Promise.all([reader.settings(), reader.companyMetadata()]);
    const companyInfo = obj(settings.company_info);
    const defaultCurrencyObj = obj(settings.default_currency);
    const legalName = str(companyInfo?.company_name);
    const reportName = str(companyInfo?.company_name_in_reports);

    return [
      {
        organisation_id: meta.sourceCompanyId,
        name: reportName ?? legalName ?? meta.sourceCompanyId,
        legal_name: legalName,
        base_currency: codeStr(defaultCurrencyObj?.currency_code_365),
        vat_registration_number: codeStr(companyInfo?.vat_registration_number),
        tax_identification_number: codeStr(companyInfo?.tax_identification_number),
        store_code_365: codeStr(settings.store_code_365),
        station_code_365: codeStr(settings.station_code_365),
        quantity_decimals: num(settings.quantity_decimals),
        price_decimals: num(settings.price_decimals),
        total_decimals: num(settings.total_decimals),
        weighted_decimals: num(settings.weighted_decimals),
        email: str(companyInfo?.email),
        website: str(companyInfo?.website),
        iban: codeStr(companyInfo?.iban),
        bic: codeStr(companyInfo?.bic),
        ...systemValues(meta, readAtIso),
      },
    ];
  },
};

export const accountsSource: IPowersoft365SourceDefinition = {
  id: 'ps_accounts',
  name: 'Chart of Accounts',
  description:
    'General ledger chart of accounts (`POST /list_accounts`, active and inactive, max 100 rows/page), enriched with bank-account linkage from `GET /list_banks`.',
  providesGlobal: POWERSOFT365_FINANCE_PROVISIONS.ps_accounts,
  fields: [
    text('account_id', 'Account ID', { identity: true }),
    text('account_code_365', 'Account code'),
    text('account_name', 'Account name'),
    text('account_short_name', 'Short name'),
    text('account_type_code_365', 'Account type code'),
    text('account_type_name', 'Account type'),
    text('account_class', 'Account class'),
    text('status', 'Status'),
    flag('is_active', 'Active'),
    flag('is_nominal', 'Nominal'),
    text('balance_type', 'Balance type'),
    text('header_code_365', 'Header / parent code'),
    text('header_name', 'Header name'),
    number('hierarchy_level', 'Hierarchy level'),
    text('linked_account_code_365', 'Linked account code'),
    text('vat_code_365', 'VAT code', { lookup: LOOKUP.vat }),
    number('vat_percent', 'VAT percent'),
    flag('is_bank_account', 'Bank / cash account'),
    text('currency_code', 'Currency', { lookup: LOOKUP.currency }),
    ...systemFields(),
  ],
  async load(reader, _shape, _params, readAtIso) {
    const [accountsRes, banksRes, meta] = await Promise.all([
      reader.accounts(),
      reader.banks(),
      reader.companyMetadata(),
    ]);

    const bankCurrencyByGlAccount = new Map<string, string | null>();
    for (const bank of banksRes.items) {
      const glAccount = codeStr(bank.account_code_365);
      if (glAccount !== null && !bankCurrencyByGlAccount.has(glAccount)) {
        bankCurrencyByGlAccount.set(glAccount, codeStr(bank.currency_code_365));
      }
    }

    return accountsRes.items.map((account) => {
      const accountCode = codeStr(account.account_code_365);
      const isActive = bool(account.is_active);
      const typeName = str(account.account_type_name);
      const typeCode = codeStr(account.account_type_code_365);
      const isBank = accountCode !== null && bankCurrencyByGlAccount.has(accountCode);
      // `POST /list_accounts` returns no per-account currency; only bank-linked
      // accounts carry an explicit currency from `GET /list_banks`.
      const currencyCode =
        accountCode !== null ? (bankCurrencyByGlAccount.get(accountCode) ?? null) : null;

      return {
        account_id: accountCode,
        account_code_365: accountCode,
        account_name: str(account.account_name),
        account_short_name: str(account.account_short_name),
        account_type_code_365: typeCode,
        account_type_name: typeName,
        account_class: classifyAccountClass(typeName, typeCode),
        status: activeStatus(isActive),
        is_active: isActive,
        is_nominal: bool(account.is_nominal),
        balance_type: str(account.balance_type),
        header_code_365: codeStr(account.header_code_365),
        header_name: str(account.header_name),
        hierarchy_level: num(account.hierarchy_level),
        linked_account_code_365: codeStr(account.linked_account_code_365),
        vat_code_365: codeStr(account.vat_code_365),
        vat_percent: num(account.vat_percent),
        is_bank_account: isBank,
        currency_code: currencyCode,
        ...systemValues(meta, readAtIso),
      };
    });
  },
};

export const bankAccountsSource: IPowersoft365SourceDefinition = {
  id: 'ps_bank_accounts',
  name: 'Bank and Cash Accounts',
  description:
    'Bank, overdraft, credit-card, loan, and cash accounts from `GET /list_banks` (`active_type=all`).',
  providesGlobal: POWERSOFT365_FINANCE_PROVISIONS.ps_bank_accounts,
  fields: [
    text('bank_account_id', 'Bank account ID', { identity: true }),
    text('bank_code_365', 'Bank code'),
    text('account_code_365', 'GL account code', { lookup: LOOKUP.account }),
    text('name', 'Name'),
    text('bank_name', 'Bank name'),
    text('account_type_code_365', 'Account type code'),
    text('account_type_name', 'Account type'),
    text('currency_code_365', 'Currency', { lookup: LOOKUP.currency }),
    text('currency_name', 'Currency name'),
    text('currency_symbol', 'Currency symbol'),
    text('status', 'Status'),
    flag('active', 'Active'),
    number('limit_amount', 'Credit limit'),
    date('expiry_date', 'Limit expiry date'),
    flag('requires_reconciliation', 'Requires reconciliation'),
    flag('requires_cheque_printing', 'Requires cheque printing'),
    text('notes', 'Notes'),
    ...systemFields(),
  ],
  async load(reader, _shape, _params, readAtIso) {
    const [banksRes, meta] = await Promise.all([reader.banks(), reader.companyMetadata()]);

    return banksRes.items.map((bank) => {
      const bankCode = codeStr(bank.bank_code_365);
      const bankName = str(bank.bank_name);
      const isActive = bool(bank.active);
      return {
        bank_account_id: bankCode,
        bank_code_365: bankCode,
        account_code_365: codeStr(bank.account_code_365),
        name: bankName,
        bank_name: bankName,
        account_type_code_365: codeStr(bank.account_type_code_365),
        account_type_name: str(bank.account_type_name),
        currency_code_365: codeStr(bank.currency_code_365),
        currency_name: str(bank.currency_name),
        currency_symbol: str(bank.currency_symbol),
        status: activeStatus(isActive),
        active: isActive,
        limit_amount: num(bank.limit_amount),
        expiry_date: psDate(bank.expiry_date),
        requires_reconciliation: bool(bank.requires_reconciliation),
        requires_cheque_printing: bool(bank.requires_cheque_printing),
        notes: str(bank.notes),
        ...systemValues(meta, readAtIso),
      };
    });
  },
};

export const currenciesSource: IPowersoft365SourceDefinition = {
  id: 'ps_currencies',
  name: 'Currencies',
  description: 'Configured currencies from `GET /list_currencies`.',
  providesGlobal: POWERSOFT365_FINANCE_PROVISIONS.ps_currencies,
  fields: [
    text('currency_code_365', 'Currency code', { identity: true }),
    text('currency_name', 'Currency name'),
    text('currency_symbol', 'Symbol'),
    text('currency_unit_name', 'Unit name'),
    text('currency_division_name', 'Division name'),
    ...systemFields(),
  ],
  async load(reader, _shape, _params, readAtIso) {
    const [currencies, meta] = await Promise.all([reader.currencies(), reader.companyMetadata()]);

    return currencies.map((currency) => ({
      currency_code_365: codeStr(currency.currency_code_365),
      currency_name: str(currency.currency_name),
      currency_symbol: str(currency.currency_symbol),
      currency_unit_name: str(currency.currency_unit_name),
      currency_division_name: str(currency.currency_division_name),
      ...systemValues(meta, readAtIso),
    }));
  },
};

export const taxRatesSource: IPowersoft365SourceDefinition = {
  id: 'ps_tax_rates',
  name: 'Tax Rates (VAT)',
  description:
    'VAT codes, percentages, exemption flags, and linked input/output GL accounts from `GET /list_vat` (`active_type=all`).',
  providesGlobal: POWERSOFT365_FINANCE_PROVISIONS.ps_tax_rates,
  fields: [
    text('vat_code_365', 'VAT code', { identity: true }),
    text('vat_name', 'VAT name'),
    text('status', 'Status'),
    number('vat_percent', 'VAT percent'),
    number('effective_rate', 'Effective VAT rate'),
    text('report_tax_type', 'Tax classification'),
    flag('vat_exempt', 'VAT exempt'),
    flag('vat_active', 'Active'),
    text('vat_secondary_code', 'Secondary code'),
    text('vat_account_code_365_in', 'Input VAT GL account', { lookup: LOOKUP.account }),
    text('vat_account_code_365_out', 'Output VAT GL account', { lookup: LOOKUP.account }),
    ...systemFields(),
  ],
  async load(reader, _shape, _params, readAtIso) {
    const [rates, meta] = await Promise.all([reader.vatRates(), reader.companyMetadata()]);

    return rates.map((rate) => {
      const vatActive = bool(rate.vat_active);
      const vatExempt = bool(rate.vat_exempt);
      const vatPercent = num(rate.vat_percent);
      const effectiveRate = vatExempt === true ? 0 : vatPercent;
      const reportTaxType =
        vatExempt === true ? 'exempt' : vatPercent === 0 ? 'zero' : vatPercent !== null ? 'domestic' : null;

      return {
        vat_code_365: codeStr(rate.vat_code_365),
        vat_name: str(rate.vat_name),
        status: activeStatus(vatActive),
        vat_percent: vatPercent,
        effective_rate: effectiveRate,
        report_tax_type: reportTaxType,
        vat_exempt: vatExempt,
        vat_active: vatActive,
        vat_secondary_code: codeStr(rate.vat_secondary_code),
        vat_account_code_365_in: codeStr(rate.vat_account_code_365_in),
        vat_account_code_365_out: codeStr(rate.vat_account_code_365_out),
        ...systemValues(meta, readAtIso),
      };
    });
  },
};

export const accountingTransactionTypesSource: IPowersoft365SourceDefinition = {
  id: 'ps_accounting_transaction_types',
  name: 'Accounting Transaction Types',
  description:
    'Accounting transaction type classifier (`GET /list_accounting_transactions_types`, e.g. `BI`, `SI`, `BC`, `RC`). Native reference datasource.',
  fields: [
    text('transaction_type_code_365', 'Transaction type code', { identity: true }),
    text('transaction_type_name', 'Transaction type name'),
    ...systemFields(),
  ],
  async load(reader, _shape, _params, readAtIso) {
    const [types, meta] = await Promise.all([
      reader.accountingTransactionTypes(),
      reader.companyMetadata(),
    ]);

    return types.map((entry) => ({
      transaction_type_code_365: codeStr(entry.transaction_type_code_365),
      transaction_type_name: str(entry.transaction_type_name),
      ...systemValues(meta, readAtIso),
    }));
  },
};
