import {
  LOOKUP,
  codeStr,
  date,
  num,
  number,
  obj,
  psDate,
  resolveDateWindow,
  roundDecimal,
  str,
  systemFields,
  systemValues,
  text,
  type IPowersoft365SourceDefinition,
} from '../source-definition';

export const salesSource: IPowersoft365SourceDefinition = {
  id: 'ps_sales',
  name: 'Sales by Item',
  description:
    'Daily item-level sales, cost, VAT, and profit from `POST /list_sales` (`is_summary=false`, weighted average cost). Requires the optional `request_password_365` secret in connection settings. Native datasource kept separate from accounting revenue.',
  fields: [
    text('sale_row_id', 'Sale row ID', { identity: true }),
    date('sale_date_local', 'Sale date (local)'),
    text('item_code_365', 'Item code'),
    text('item_name', 'Item name'),
    number('qty_sold', 'Quantity sold'),
    number('total_cost', 'Total cost'),
    number('total_net', 'Total net'),
    number('total_discount', 'Total discount'),
    number('total_before_vat', 'Total before VAT'),
    number('total_vat', 'Total VAT'),
    number('total_gross', 'Total gross'),
    number('total_profit', 'Total profit'),
    ...systemFields(),
  ],
  async load(reader, shape, params, readAtIso) {
    const window = resolveDateWindow(
      shape,
      params,
      ['sale_date_local'],
      reader.config.historyDays,
    );

    const [salesRes, meta] = await Promise.all([reader.sales(window), reader.companyMetadata()]);
    const sys = systemValues(meta, readAtIso);

    return salesRes.items.map((row, index) => {
      const saleDate = psDate(row.sale_date_local);
      const itemCode = codeStr(row.item_code_365);
      const saleRowId = `${saleDate ?? 'summary'}:${itemCode ?? index}`;
      return {
        sale_row_id: saleRowId,
        sale_date_local: saleDate,
        item_code_365: itemCode,
        item_name: str(row.item_name),
        qty_sold: num(row.qty_sold),
        total_cost: num(row.total_cost),
        total_net: num(row.total_net),
        total_discount: num(row.total_discount),
        total_before_vat: num(row.total_before_vat),
        total_vat: num(row.total_vat),
        total_gross: num(row.total_gross),
        total_profit: num(row.total_profit),
        ...sys,
      };
    });
  },
};

export const loyaltyInvoicesSource: IPowersoft365SourceDefinition = {
  id: 'ps_loyalty_invoices',
  name: 'Loyalty Invoices',
  description:
    'Completed retail/loyalty invoice headers with line and payment summaries from `POST /list_loyalty_invoices`. Native datasource (not mapped to `fin_invoices`).',
  fields: [
    text('invoice_no_365', 'Invoice number', { identity: true }),
    text('invoice_type', 'Invoice type'),
    date('invoice_date_local', 'Invoice date (local)'),
    date('invoice_date_utc0', 'Invoice date (UTC)'),
    text('customer_code_365', 'Customer code', { lookup: LOOKUP.customer }),
    text('customer_name', 'Customer name'),
    text('customer_email', 'Customer email'),
    text('agent_code_365', 'Agent code'),
    text('agent_name', 'Agent name'),
    text('store_code_365', 'Store code'),
    text('user_code_365', 'User code'),
    number('points_earned', 'Points earned'),
    number('points_redeemed', 'Points redeemed'),
    number('total_sub', 'Subtotal'),
    number('total_discount', 'Total discount'),
    number('total_vat', 'Total VAT'),
    number('total_grand', 'Grand total'),
    number('paid_amount', 'Paid amount'),
    number('payment_count', 'Payment count'),
    number('line_count', 'Line count'),
    ...systemFields(),
  ],
  async load(reader, shape, params, readAtIso) {
    const window = resolveDateWindow(
      shape,
      params,
      ['invoice_date_local', 'invoice_date_utc0'],
      reader.config.historyDays,
    );

    const [invoicesRes, meta] = await Promise.all([
      reader.loyaltyInvoices(window),
      reader.companyMetadata(),
    ]);
    const sys = systemValues(meta, readAtIso);

    return invoicesRes.items.map((entry) => {
      const invoice = obj(entry.invoice) ?? entry;
      const header = obj(invoice.invoice_header) ?? {};
      const details = Array.isArray(invoice.list_invoice_details) ? invoice.list_invoice_details : [];
      const payments = Array.isArray(invoice.list_invoice_payments) ? invoice.list_invoice_payments : [];

      let paidTotal = 0;
      let hasPaymentAmount = false;
      for (const payment of payments) {
        const paymentObj = obj(payment);
        const amount = num(paymentObj?.payment_amount);
        if (amount !== null) {
          paidTotal += amount;
          hasPaymentAmount = true;
        }
      }

      return {
        invoice_no_365: codeStr(header.invoice_no_365),
        invoice_type: str(header.invoice_type),
        invoice_date_local: psDate(header.invoice_date_local),
        invoice_date_utc0: psDate(header.invoice_date_utc0, { utc: true }),
        customer_code_365: codeStr(header.customer_code_365),
        customer_name: str(header.customer_name),
        customer_email: str(header.customer_email),
        agent_code_365: codeStr(header.agent_code_365),
        agent_name: str(header.agent_name),
        store_code_365: codeStr(header.store_code_365),
        user_code_365: codeStr(header.user_code_365),
        points_earned: num(header.points_earned),
        points_redeemed: num(header.points_redeemed),
        total_sub: num(header.total_sub),
        total_discount: num(header.total_discount),
        total_vat: num(header.total_vat),
        total_grand: num(header.total_grand),
        paid_amount: hasPaymentAmount ? roundDecimal(paidTotal, meta.totalDecimals) : 0,
        payment_count: payments.length,
        line_count: details.length,
        ...sys,
      };
    });
  },
};
