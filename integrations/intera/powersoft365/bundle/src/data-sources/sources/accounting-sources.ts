import { POWERSOFT365_FINANCE_PROVISIONS } from '../finance-provisions';
import {
  LOOKUP,
  bool,
  codeStr,
  date,
  flag,
  num,
  number,
  obj,
  psDate,
  roundDecimal,
  str,
  systemFields,
  systemValues,
  text,
  type IPowersoft365SourceDefinition,
} from '../source-definition';

function splitDebitCredit(
  direction: string | null,
  amount: number | null,
  decimals: number,
): { debit: number | null; credit: number | null; amountBase: number | null } {
  if (amount === null || direction === null) {
    return { debit: null, credit: null, amountBase: null };
  }
  const upper = direction.toUpperCase();
  if (upper === 'DR') {
    const debit = roundDecimal(amount, decimals);
    return { debit, credit: 0, amountBase: debit };
  }
  if (upper === 'CR') {
    const credit = roundDecimal(amount, decimals);
    return { debit: 0, credit, amountBase: roundDecimal(-credit, decimals) };
  }
  return { debit: null, credit: null, amountBase: null };
}

export const journalEntriesSource: IPowersoft365SourceDefinition = {
  id: 'ps_journal_entries',
  name: 'General Ledger Journal Entries',
  description:
    'Accounting journal entries from `GET /list_journal_entries?interface_flag=all&interface_status=all`. Powersoft365 does not support date-range filtering on this endpoint; reads fail with an error (never truncate silently) if they exceed `max_pages * page_size` or `pagination_timeout_sec`.',
  providesGlobal: POWERSOFT365_FINANCE_PROVISIONS.ps_journal_entries,
  fields: [
    text('journal_entry_id_365', 'Journal entry ID', { identity: true }),
    text('entry_number', 'Entry number'),
    date('transaction_date_local', 'Posting date (local)'),
    date('transaction_date_utc0', 'Transaction date (UTC)'),
    text('transaction_code_365', 'Transaction code'),
    text('reference_number', 'Reference number'),
    text('type_code_365', 'Transaction type code', { lookup: LOOKUP.transactionType }),
    text('type_description', 'Transaction type description'),
    text('account_id', 'Account ID'),
    text('account_code_365', 'Account code', { lookup: LOOKUP.account }),
    text('account_name', 'Account name'),
    text('debit_credit', 'Debit / Credit'),
    number('debit', 'Debit'),
    number('credit', 'Credit'),
    number('amount_base', 'Net base amount (DR - CR)'),
    text('base_currency_code', 'Base currency', { lookup: LOOKUP.currency }),
    text('cost_center', 'Cost center'),
    text('interface_flag', 'Interface flag'),
    text('interface_status', 'Interface status'),
    date('interface_date', 'Interface date'),
    ...systemFields(),
  ],
  async load(reader, _shape, _params, readAtIso) {
    const [entriesRes, meta] = await Promise.all([
      reader.journalEntries(),
      reader.companyMetadata(),
    ]);

    return entriesRes.items.map((entry) => {
      const entryId = codeStr(entry.journal_entry_id_365);
      const accountCode = codeStr(entry.account_code_365);
      const direction = str(entry.debit_credit);
      const amount = num(entry.amount);
      const { debit, credit, amountBase } = splitDebitCredit(direction, amount, meta.totalDecimals);

      return {
        journal_entry_id_365: entryId,
        entry_number: entryId,
        transaction_date_local: psDate(entry.transaction_date_local),
        transaction_date_utc0: psDate(entry.transaction_date_utc0, { utc: true }),
        transaction_code_365: codeStr(entry.transaction_code_365),
        reference_number: codeStr(entry.reference_number),
        type_code_365: codeStr(entry.type_code_365),
        type_description: str(entry.type_description),
        account_id: accountCode,
        account_code_365: accountCode,
        account_name: str(entry.account_name),
        debit_credit: direction,
        debit,
        credit,
        amount_base: amountBase,
        base_currency_code: meta.defaultCurrency,
        cost_center: codeStr(entry.cost_center),
        interface_flag: str(entry.interface_flag),
        interface_status: str(entry.interface_status),
        interface_date: psDate(entry.interface_date),
        ...systemValues(meta, readAtIso),
      };
    });
  },
};

export const accountingTransactionsSource: IPowersoft365SourceDefinition = {
  id: 'ps_accounting_transactions',
  name: 'Accounting Transactions (Flattened Lines)',
  description:
    'Accounting transaction headers and flattened detail lines from `GET /list_accounting_transactions?interface_flag=all&interface_status=all`. Native datasource; `vat_rate` preserves Powersoft365 `vat_value` as a rate fraction (e.g. `0.17`), not a tax amount. Fails rather than truncates if `max_pages * page_size` or `pagination_timeout_sec` is exceeded.',
  fields: [
    text('line_id', 'Transaction line ID', { identity: true }),
    text('transaction_code_365', 'Transaction code'),
    number('line_number', 'Line number'),
    text('transaction_description', 'Transaction description'),
    text('reference_number', 'Reference number'),
    date('transaction_date_local', 'Transaction date (local)'),
    date('transaction_date_utc0', 'Transaction date (UTC)'),
    number('transaction_value', 'Transaction value'),
    text('store_code_365', 'Store code'),
    text('cost_center', 'Cost center'),
    text('interface_flag', 'Interface flag'),
    text('interface_status', 'Interface status'),
    text('fiscal_period', 'Fiscal period'),
    text('vat_period', 'VAT period'),
    text('type_code_365', 'Transaction type code', { lookup: LOOKUP.transactionType }),
    text('type_name', 'Transaction type name'),
    flag('is_euc', 'EU transaction'),
    text('account_code_365', 'Account code', { lookup: LOOKUP.account }),
    text('account_secondary_code', 'Account secondary code'),
    text('account_code_name', 'Account name'),
    text('debit_credit', 'Debit / Credit'),
    number('amount', 'Line amount'),
    number('debit', 'Debit'),
    number('credit', 'Credit'),
    text('details', 'Line details'),
    text('vat_code_365', 'VAT code', { lookup: LOOKUP.vat }),
    number('vat_rate', 'VAT rate (fraction)'),
    flag('payment', 'Payment line'),
    flag('euc_account', 'EU account'),
    flag('is_supplier', 'Is supplier line'),
    flag('is_customer', 'Is customer line'),
    text('customer_supplier_code_365', 'Customer / supplier code'),
    ...systemFields(),
  ],
  async load(reader, _shape, _params, readAtIso) {
    const [txRes, meta] = await Promise.all([
      reader.accountingTransactions(),
      reader.companyMetadata(),
    ]);
    const sys = systemValues(meta, readAtIso);
    const rows: Record<string, unknown>[] = [];

    for (const tx of txRes.items) {
      const header = obj(tx.transaction_header) ?? {};
      const txCode = codeStr(header.transaction_code_365);
      const headerFields = {
        transaction_code_365: txCode,
        transaction_description: str(header.transaction_description),
        reference_number: codeStr(header.reference_number),
        transaction_date_local: psDate(header.transaction_date_local),
        transaction_date_utc0: psDate(header.transaction_date_utc0, { utc: true }),
        transaction_value: num(header.transaction_value),
        store_code_365: codeStr(header.store_code_365),
        cost_center: codeStr(header.cost_center),
        interface_flag: str(header.interface_flag),
        interface_status: str(header.interface_status),
        fiscal_period: codeStr(header.fiscal_period),
        vat_period: codeStr(header.vat_period),
        type_code_365: codeStr(header.type_code_365),
        type_name: str(header.type_name),
        is_euc: bool(header.is_euc),
      };

      const details = Array.isArray(tx.list_transaction_details) ? tx.list_transaction_details : [];
      if (details.length === 0) {
        rows.push({
          line_id: txCode !== null ? `${txCode}:0` : null,
          ...headerFields,
          line_number: 0,
          account_code_365: null,
          account_secondary_code: null,
          account_code_name: null,
          debit_credit: null,
          amount: null,
          debit: null,
          credit: null,
          details: null,
          vat_code_365: null,
          vat_rate: null,
          payment: null,
          euc_account: null,
          is_supplier: null,
          is_customer: null,
          customer_supplier_code_365: null,
          ...sys,
        });
        continue;
      }

      for (let i = 0; i < details.length; i += 1) {
        const line = obj(details[i]);
        if (line === undefined) continue;
        const lineNumber = i + 1;
        const direction = str(line.debit_credit);
        const amount = num(line.amount);
        const { debit, credit } = splitDebitCredit(direction, amount, meta.totalDecimals);

        rows.push({
          line_id: txCode !== null ? `${txCode}:${lineNumber}` : null,
          ...headerFields,
          line_number: lineNumber,
          account_code_365: codeStr(line.account_code_365),
          account_secondary_code: codeStr(line.account_secondary_code),
          account_code_name: str(line.account_code_name),
          debit_credit: direction,
          amount,
          debit,
          credit,
          details: str(line.details),
          vat_code_365: codeStr(line.vat_code_365),
          // Powersoft365 returns `vat_value` as a rate fraction (e.g. 0.17 for 17%), never a monetary tax amount.
          vat_rate: num(line.vat_value),
          payment: bool(line.payment),
          euc_account: bool(line.eucAccount),
          is_supplier: bool(line.is_supplier),
          is_customer: bool(line.is_customer),
          customer_supplier_code_365: codeStr(line.customer_supplier_code_365),
          ...sys,
        });
      }
    }

    return rows;
  },
};
