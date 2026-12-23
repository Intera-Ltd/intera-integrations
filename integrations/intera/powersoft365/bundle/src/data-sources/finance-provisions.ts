import type { IDataSourceGlobalProvision } from '../types';

/**
 * Financial Accounting (`financial_accounting@1.0.0`) Integration Standard
 * provisions keyed by local Powersoft365 datasource id (`ps_*`).
 *
 * Strictly limited to the 8 datasources backed by documented Powersoft365
 * v2026.020 endpoints. Every `fieldMap` is 1:1 injective (`globalField -> localField`)
 * and omits fields that Powersoft365 does not supply, so metrics depending on
 * unavailable fields stay `not-configured` instead of returning fabricated values.
 */
export const POWERSOFT365_FINANCE_PROVISIONS: Readonly<Record<string, IDataSourceGlobalProvision>> = {
  ps_organisation: {
    integrationStandardId: 'financial_accounting.fin_organisation',
    fieldMap: {
      organisation_id: 'organisation_id',
      name: 'name',
      legal_name: 'legal_name',
      base_currency: 'base_currency',
      source_company_id: 'source_company_id',
      source_system: 'source_system',
      intera_read_at: 'intera_read_at',
    },
  },

  ps_accounts: {
    integrationStandardId: 'financial_accounting.fin_accounts',
    fieldMap: {
      account_id: 'account_id',
      code: 'account_code_365',
      name: 'account_name',
      account_class: 'account_class',
      account_type: 'account_type_name',
      parent_account_id: 'header_code_365',
      status: 'status',
      currency_code: 'currency_code',
      tax_code: 'vat_code_365',
      is_bank_account: 'is_bank_account',
      source_company_id: 'source_company_id',
      source_system: 'source_system',
      intera_read_at: 'intera_read_at',
    },
  },

  ps_bank_accounts: {
    integrationStandardId: 'financial_accounting.fin_bank_accounts',
    fieldMap: {
      bank_account_id: 'bank_account_id',
      account_id: 'account_code_365',
      code: 'bank_code_365',
      name: 'name',
      bank_name: 'bank_name',
      currency_code: 'currency_code_365',
      status: 'status',
      source_company_id: 'source_company_id',
      source_system: 'source_system',
      intera_read_at: 'intera_read_at',
    },
  },

  ps_currencies: {
    integrationStandardId: 'financial_accounting.fin_currencies',
    fieldMap: {
      code: 'currency_code_365',
      name: 'currency_name',
      symbol: 'currency_symbol',
      source_company_id: 'source_company_id',
      source_system: 'source_system',
      intera_read_at: 'intera_read_at',
    },
  },

  ps_tax_rates: {
    integrationStandardId: 'financial_accounting.fin_tax_rates',
    fieldMap: {
      tax_code: 'vat_code_365',
      name: 'vat_name',
      status: 'status',
      display_tax_rate: 'vat_percent',
      effective_rate: 'effective_rate',
      report_tax_type: 'report_tax_type',
      source_company_id: 'source_company_id',
      source_system: 'source_system',
      intera_read_at: 'intera_read_at',
    },
  },

  ps_customers: {
    integrationStandardId: 'financial_accounting.fin_contacts',
    fieldMap: {
      contact_id: 'customer_code_365',
      contact_number: 'customer_code_secondary',
      account_number: 'account_code_365',
      name: 'display_name',
      email: 'email',
      tax_number: 'vat_registration_number',
      status: 'status',
      is_customer: 'is_customer',
      is_supplier: 'is_supplier',
      currency_code: 'currency_code',
      receivable_outstanding: 'balance',
      source_company_id: 'source_company_id',
      source_system: 'source_system',
      intera_read_at: 'intera_read_at',
    },
  },

  ps_customer_receipts: {
    integrationStandardId: 'financial_accounting.fin_payments',
    fieldMap: {
      payment_id: 'transaction_code_365',
      payment_direction: 'payment_direction',
      payment_date: 'receipt_date_local',
      contact_id: 'customer_code_365',
      bank_account_id: 'bank_account_id',
      amount: 'amount',
      currency_code: 'currency_code',
      bank_currency_code: 'bank_currency_code',
      reference: 'reference_number',
      source_company_id: 'source_company_id',
      source_system: 'source_system',
      intera_read_at: 'intera_read_at',
    },
  },

  ps_journal_entries: {
    integrationStandardId: 'financial_accounting.fin_ledger_entries',
    fieldMap: {
      ledger_entry_id: 'journal_entry_id_365',
      entry_number: 'entry_number',
      posting_date: 'transaction_date_local',
      document_id: 'transaction_code_365',
      document_number: 'reference_number',
      source_document_type: 'type_code_365',
      account_id: 'account_id',
      account_code: 'account_code_365',
      debit: 'debit',
      credit: 'credit',
      amount_base: 'amount_base',
      base_currency_code: 'base_currency_code',
      source_company_id: 'source_company_id',
      source_system: 'source_system',
      intera_read_at: 'intera_read_at',
    },
  },
};
