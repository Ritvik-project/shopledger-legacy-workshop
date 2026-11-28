const assert = require('node:assert/strict');
const test = require('node:test');
const invoice = require('./lib/invoice');
const ledger = require('./lib/ledger');
const orders = require('./lib/orders');
const pricing = require('./lib/pricing');
const reports = require('./lib/reports');

function billOrder(items, coupon = '') {
  const customer = { id: 1, name: 'Test Customer' };
  const db = { nextOrderId: 1001, orders: [], customers: [customer] };
  const billed = pricing.computeTotals(items, coupon);
  assert.equal(ledger.chargeOrderToKhata(db, customer.id, billed.total).ok, true);
  const order = orders.add(db, {
    ...billed,
    items,
    coupon,
    customer: customer.name,
    customerId: customer.id,
    paymentMode: 'khata',
    date: '2026-11-28'
  });
  return { billed, order, db, customer };
}

test('invoice and billing agree at the default GST rate without a coupon', () => {
  const { order, customer } = billOrder([{ name: 'Item', price: 100, qty: 2 }]);
  const { subtotal, discount, tax, cgst, sgst, total } = invoice.computeInvoiceFigures(order);

  assert.deepEqual({ subtotal, discount, tax, cgst, sgst, total }, {
    subtotal: 200, discount: 0, tax: 36, cgst: 18, sgst: 18, total: 236
  });
  assert.equal(customer.totalBilled, 236);
  assert.doesNotMatch(invoice.render(order), /Accountant Reconciliation Notice/);
});

test('invoice and billing agree on mixed HSN rates and a capped percentage coupon', () => {
  const { billed, order, db, customer } = billOrder([
    { id: 1, name: 'Rice', hsn: '1006', price: 500, qty: 2 },
    { id: 2, name: 'Ghee', hsn: '0405', price: 1000, qty: 1 }
  ], 'SAVE10');

  assert.deepEqual(billed.lines.map(({ gstPercent, discount, taxable, tax }) => ({
    gstPercent, discount, taxable, tax
  })), [
    { gstPercent: 5, discount: 75, taxable: 925, tax: 46.25 },
    { gstPercent: 12, discount: 75, taxable: 925, tax: 111 }
  ]);
  assert.deepEqual(
    [order.subtotal, order.discount, order.tax, billed.cgst, billed.sgst, order.total],
    [2000, 150, 157.25, 78.63, 78.62, 2007.25]
  );
  assert.equal(customer.totalBilled, 2007.25);

  const { subtotal, discount, tax, cgst, sgst, total, rows } = invoice.computeInvoiceFigures(order);
  assert.deepEqual({ subtotal, discount, tax, cgst, sgst, total }, {
    subtotal: 2000, discount: 150, tax: 157.25, cgst: 78.63, sgst: 78.62, total: 2007.25
  });
  assert.deepEqual(rows.map(({ hsn, gstPercent, lineTax }) => ({ hsn, gstPercent, lineTax })), [
    { hsn: '1006', gstPercent: 5, lineTax: 46.25 },
    { hsn: '0405', gstPercent: 12, lineTax: 111 }
  ]);

  const html = invoice.render(order);
  assert.match(html, /CGST \+ SGST \(Total GST\)<\/td><td class="r">\u20b9157\.25/);
  assert.match(html, /Invoice Total<\/td><td class="r">\u20b92007\.25/);
  assert.doesNotMatch(html, /Accountant Reconciliation Notice/);

  assert.deepEqual(reports.getGstReconciliation(db), {
    totalChecked: 1,
    mismatchCount: 0,
    totalDelta: 0,
    rows: [{
      orderId: 1001,
      date: '2026-11-28',
      customer: 'Test Customer',
      coupon: 'SAVE10',
      ledgerSubtotal: 2000,
      ledgerDiscount: 150,
      ledgerTax: 157.25,
      ledgerTotal: 2007.25,
      invoiceDiscount: 150,
      invoiceTax: 157.25,
      invoiceTotal: 2007.25,
      delta: 0,
      matched: true
    }]
  });
});

test('invoice GST sums rounded line GST just like billing', () => {
  const { order } = billOrder([
    { name: 'First item', price: 0.03, qty: 1 },
    { name: 'Second item', price: 0.03, qty: 1 }
  ]);
  const figures = invoice.computeInvoiceFigures(order);

  assert.deepEqual(figures.rows.map(row => row.lineTax), [0.01, 0.01]);
  assert.deepEqual([order.tax, order.total], [0.02, 0.08]);
  assert.deepEqual([figures.tax, figures.cgst, figures.sgst, figures.total], [0.02, 0.01, 0.01, 0.08]);
  assert.doesNotMatch(invoice.render(order), /Accountant Reconciliation Notice/);
});

test('CURRENT BEHAVIOUR: a recorded tax-only mismatch is reported without an invoice notice', () => {
  const order = {
    id: 1001,
    items: [{ name: 'Item', price: 100, qty: 1 }],
    subtotal: 100,
    discount: 0,
    tax: 17,
    total: 118
  };

  const reconciliation = reports.getGstReconciliation({ orders: [order] });
  assert.equal(reconciliation.mismatchCount, 1);
  assert.equal(reconciliation.totalDelta, 0);
  assert.equal(reconciliation.rows[0].matched, false);
  assert.equal(reconciliation.rows[0].invoiceTax, 18);
  assert.doesNotMatch(invoice.render(order), /Accountant Reconciliation Notice/);
});

test('invoice applies GST to the discounted taxable amount for a flat coupon', () => {
  const { order } = billOrder([{ name: 'Item', price: 500, qty: 1 }], 'FLAT50');
  const { discount, tax, total, rows } = invoice.computeInvoiceFigures(order);

  assert.deepEqual({ total, tax, discount, lineTax: rows[0].lineTax }, {
    total: 531, tax: 81, discount: 50, lineTax: 81
  });
  assert.equal(total, order.total);
  assert.equal(tax, order.tax);
});

