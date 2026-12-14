const test = require('node:test');
const assert = require('node:assert/strict');
const inventory = require('../lib/inventory');
const orders = require('../lib/orders');

function product(stock = 1, reserved = 0) {
  return { id: 7, sku: 'TEA', name: 'Tea', hsn: '0902', price: 50, stock, reserved };
}

function line({ id, sku, name, hsn, price }, qty) {
  return { id, sku, name, hsn, price, qty };
}

const shortage = { ok: false, msg: 'Tea is out of stock (1 sellable available)' };

test('Allows exactly the sellable total across lines', () => {
  const p = product(5, 2);
  assert.equal(inventory.check([p], [line(p, 1), line(p, 2)]).ok, true);
  assert.equal(inventory.check([p], [line(p, 2), line(p, 2)]).ok, false);
  assert.equal(inventory.check([p], [line(p, 3)]).ok, true);
});

test('Restores stock exactly once', () => {
  const p = product(5, 2);
  const items = [line(p, 3)];
  const db = { products: [p], orders: [{ id: 101, status: 'pending', items }] };
  inventory.reserve(db.products, items);
  assert.equal(orders.cancel(db, 101).ok, true);
  assert.equal(orders.cancel(db, 101).ok, false);
  assert.deepEqual(p, product(5, 2));
});

test('Accepts the last unit', () => {
  const p = product();
  assert.deepEqual(inventory.check([p], [line(p, 1)]), { ok: true });
});

test('Rejects two when one is sellable', () => {
  const p = product();
  assert.deepEqual(inventory.check([p], [line(p, 2)]), shortage);
});

test('CURRENT BEHAVIOUR: accepts zero directly', () => {
  const p = product();
  assert.deepEqual(inventory.check([p], [line(p, 0)]), { ok: true });
});

test('Accepts the last unreserved unit', () => {
  const p = product(4, 3);
  assert.equal(inventory.getSellableStock(p), 1);
  assert.deepEqual(inventory.check([p], [line(p, 1)]), { ok: true });
  assert.deepEqual(inventory.check([p], [line(p, 2)]), shortage);
});

test('Cancellation restores physical stock', () => {
  const p = product(6, 3);
  const db = { products: [p], orders: [] };
  const items = [line(p, 2)];
  const snapshot = () => ({ stock: p.stock, reserved: p.reserved });
  assert.deepEqual(snapshot(), { stock: 6, reserved: 3 });
  inventory.reserve(db.products, items);
  db.orders.push({ id: 101, status: 'pending', paymentMode: 'cash', items });
  assert.deepEqual(snapshot(), { stock: 4, reserved: 3 });
  assert.equal(orders.cancel(db, 101).ok, true);
  assert.deepEqual(snapshot(), { stock: 6, reserved: 3 });
});
