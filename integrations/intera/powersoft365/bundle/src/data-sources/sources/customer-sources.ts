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
  resolveDateWindow,
  str,
  systemFields,
  systemValues,
  text,
  type IPowersoft365SourceDefinition,
} from '../source-definition';

export const customersSource: IPowersoft365SourceDefinition = {
  id: 'ps_customers',
  name: 'Customers',
  description:
    'Customer directory and outstanding balance from `POST /list_customers` (`active_type=all`, `display_b2b_fields=true`). Covers customers only (`is_supplier=false`); Powersoft365 has no public suppliers directory endpoint.',
  providesGlobal: POWERSOFT365_FINANCE_PROVISIONS.ps_customers,
  fields: [
    text('customer_code_365', 'Customer code', { identity: true }),
    text('customer_code_secondary', 'Secondary code'),
    text('account_code_365', 'GL account code', { lookup: LOOKUP.account }),
    text('display_name', 'Display name'),
    flag('is_company', 'Is company'),
    text('company_name', 'Company name'),
    text('first_name', 'First name'),
    text('last_name', 'Last name'),
    text('email', 'Email'),
    text('tel_1', 'Phone'),
    text('mobile', 'Mobile'),
    text('vat_registration_number', 'VAT registration number'),
    text('status', 'Status'),
    flag('active', 'Active'),
    flag('is_customer', 'Is customer'),
    flag('is_supplier', 'Is supplier'),
    text('currency_code', 'Currency', { lookup: LOOKUP.currency }),
    number('balance', 'Customer balance'),
    number('credit_limit_amount', 'Credit limit'),
    text('store_code_365', 'Store code'),
    text('country_code_iso2', 'Country (ISO-2)'),
    text('town', 'Town'),
    text('category_code_365', 'Category code'),
    text('category_name', 'Category name'),
    text('agent_code_365', 'Agent code'),
    text('agent_name', 'Agent name'),
    flag('b2b', 'B2B customer'),
    text('general_ledger_header_code_365', 'GL header code'),
    text('detail_account_header_code_365', 'Detail account header code'),
    ...systemFields(),
  ],
  async load(reader, _shape, _params, readAtIso) {
    const [customersRes, meta] = await Promise.all([reader.customers(), reader.companyMetadata()]);

    return customersRes.items.map((customer) => {
      const code = codeStr(customer.customer_code_365);
      const companyName = str(customer.company_name);
      const firstName = str(customer.first_name);
      const lastName = str(customer.last_name);
      const personName = [firstName, lastName].filter((part): part is string => part !== null).join(' ').trim();
      const displayName = companyName ?? (personName.length > 0 ? personName : code);
      const active = bool(customer.active);

      return {
        customer_code_365: code,
        customer_code_secondary: codeStr(customer.customer_code_secondary),
        account_code_365: codeStr(customer.account_code_365),
        display_name: displayName,
        is_company: bool(customer.is_company),
        company_name: companyName,
        first_name: firstName,
        last_name: lastName,
        email: str(customer.email),
        tel_1: str(customer.tel_1),
        mobile: str(customer.mobile),
        vat_registration_number: codeStr(customer.vat_registration_number),
        status: activeStatus(active),
        active,
        is_customer: true,
        is_supplier: false,
        currency_code: meta.defaultCurrency,
        balance: num(customer.balance),
        credit_limit_amount: num(customer.credit_limit_amount),
        store_code_365: codeStr(customer.store_code_365),
        country_code_iso2: codeStr(customer.country_code_iso2),
        town: str(customer.town),
        category_code_365: codeStr(customer.category_code_1_365 ?? customer.category_code_365),
        category_name: str(customer.category_1_name ?? customer.category_name),
        agent_code_365: codeStr(customer.agent_code_365),
        agent_name: str(customer.agent_name),
        b2b: bool(customer.b2b),
        general_ledger_header_code_365: codeStr(customer.general_ledger_header_code_365),
        detail_account_header_code_365: codeStr(customer.detail_account_header_code_365),
        ...systemValues(meta, readAtIso),
      };
    });
  },
};

export const customerReceiptsSource: IPowersoft365SourceDefinition = {
  id: 'ps_customer_receipts',
  name: 'Customer Receipts',
  description:
    'Customer receipts and customer refunds from `POST /list_customer_receipts`, enriched with payment-type bank accounts from `GET /list_payment_types`. Covers customer payments only; supplier payments are not available as a dedicated endpoint.',
  providesGlobal: POWERSOFT365_FINANCE_PROVISIONS.ps_customer_receipts,
  fields: [
    text('transaction_code_365', 'Transaction code', { identity: true }),
    text('payment_direction', 'Payment direction'),
    date('receipt_date_local', 'Receipt date (local)'),
    date('receipt_date_utc0', 'Receipt date (UTC)'),
    text('customer_code_365', 'Customer code', { lookup: LOOKUP.customer }),
    text('customer_name', 'Customer name'),
    text('bank_account_id', 'Bank account', { lookup: LOOKUP.bank }),
    number('amount', 'Amount'),
    number('signed_amount', 'Signed amount'),
    text('currency_code', 'Currency', { lookup: LOOKUP.currency }),
    text('bank_currency_code', 'Bank currency', { lookup: LOOKUP.currency }),
    text('reference_number', 'Reference number'),
    text('payment_type_code_365', 'Payment type code'),
    text('payment_type_name', 'Payment type name'),
    text('cheque_number', 'Cheque number'),
    date('cheque_date', 'Cheque date'),
    ...systemFields(),
  ],
  async load(reader, shape, params, readAtIso) {
    const window = resolveDateWindow(
      shape,
      params,
      ['receipt_date_local', 'receipt_date_utc0'],
      reader.config.historyDays,
    );

    const [receiptsRes, paymentTypes, meta] = await Promise.all([
      reader.customerReceipts(window),
      reader.paymentTypes(),
      reader.companyMetadata(),
    ]);

    const bankByPaymentType = new Map<
      string,
      {
        receiptBankCode: string | null;
        receiptCurrency: string | null;
        paymentBankCode: string | null;
        paymentCurrency: string | null;
      }
    >();

    for (const pt of paymentTypes) {
      const code = codeStr(pt.payment_type_code_365);
      if (code === null) continue;
      const bankAccounts = obj(pt.bank_accounts);
      const receiptBank = obj(bankAccounts?.receipts);
      const paymentBank = obj(bankAccounts?.payments);
      bankByPaymentType.set(code, {
        receiptBankCode: codeStr(receiptBank?.bank_code_365),
        receiptCurrency: codeStr(receiptBank?.currency_code_365),
        paymentBankCode: codeStr(paymentBank?.bank_code_365),
        paymentCurrency: codeStr(paymentBank?.currency_code_365),
      });
    }

    return receiptsRes.items.map((receipt) => {
      const signedAmount = num(receipt.amount);
      const isDisbursement = signedAmount !== null && signedAmount < 0;
      const direction =
        signedAmount === null ? null : isDisbursement ? 'disbursement' : 'receipt';
      const absAmount = signedAmount === null ? null : Math.abs(signedAmount);
      const paymentTypeCode = codeStr(receipt.payment_type_code_365);
      const bankInfo = paymentTypeCode !== null ? bankByPaymentType.get(paymentTypeCode) : undefined;
      const bankAccountId = isDisbursement
        ? (bankInfo?.paymentBankCode ?? bankInfo?.receiptBankCode ?? null)
        : (bankInfo?.receiptBankCode ?? bankInfo?.paymentBankCode ?? null);
      const bankCurrencyCode = isDisbursement
        ? (bankInfo?.paymentCurrency ?? bankInfo?.receiptCurrency ?? null)
        : (bankInfo?.receiptCurrency ?? bankInfo?.paymentCurrency ?? null);

      return {
        transaction_code_365: codeStr(receipt.transaction_code_365),
        payment_direction: direction,
        receipt_date_local: psDate(receipt.receipt_date_local),
        receipt_date_utc0: psDate(receipt.receipt_date_utc0, { utc: true }),
        customer_code_365: codeStr(receipt.customer_code_365),
        customer_name: str(receipt.customer_name),
        bank_account_id: bankAccountId,
        amount: absAmount,
        signed_amount: signedAmount,
        currency_code: meta.defaultCurrency,
        bank_currency_code: bankCurrencyCode,
        reference_number: codeStr(receipt.reference_number),
        payment_type_code_365: paymentTypeCode,
        payment_type_name: str(receipt.payment_type_name),
        cheque_number: codeStr(receipt.cheque_number),
        cheque_date: psDate(receipt.cheque_date),
        ...systemValues(meta, readAtIso),
      };
    });
  },
};
