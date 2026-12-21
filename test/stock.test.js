'use strict';
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../src/db');
const { seed } = require('../src/seed');
const stock = require('../src/stock');

let db;
const level = (item, size) =>
  stock.stockLevels(db).find((r) => r.item === item && r.size === size).in_stock;
const sizeId = (item, size) =>
  stock.stockLevels(db).find((r) => r.item === item && r.size === size).item_size_id;

beforeEach(() => {
  db = openDb(':memory:');
  seed(db);
});

test('seed creates categories, items and sizes with zero stock', () => {
  const cats = stock.listCategories(db).map((c) => c.name);
  assert.ok(cats.includes('Workshop'));
  assert.equal(level('Polo Tops', 'M'), 0);
  assert.equal(level('Caps', 'One size'), 0);
  assert.equal(seed(db), false, 'seeding twice does nothing');
});

test('a delivery adds stock', () => {
  stock.addDelivery(db, {
    delivered_on: '2026-01-05', supplier: 'Test Supplier',
    lines: [
      { item_size_id: sizeId('Polo Tops', 'M'), quantity: 10 },
      { item_size_id: sizeId('Polo Tops', 'L'), quantity: 4 },
    ],
  });
  assert.equal(level('Polo Tops', 'M'), 10);
  assert.equal(level('Polo Tops', 'L'), 4);
});

test('an issue deducts stock and is recorded against the staff member', () => {
  const m = sizeId('Polo Tops', 'M');
  stock.addDelivery(db, { lines: [{ item_size_id: m, quantity: 10 }] });
  const staff = stock.listStaff(db)[0];
  stock.addIssue(db, { staff_id: staff.id, issued_on: '2026-01-06', lines: [{ item_size_id: m, quantity: 3 }] });
  assert.equal(level('Polo Tops', 'M'), 7);
  const history = stock.staffHistory(db, staff.id);
  assert.equal(history.length, 1);
  assert.equal(history[0].item, 'Polo Tops');
  assert.equal(history[0].size, 'M');
  assert.equal(history[0].quantity, 3);
  assert.equal(history[0].issued_on, '2026-01-06');
});

test('cannot issue more than is in stock, and nothing is deducted', () => {
  const m = sizeId('Polo Tops', 'M');
  const l = sizeId('Polo Tops', 'L');
  stock.addDelivery(db, { lines: [{ item_size_id: m, quantity: 2 }, { item_size_id: l, quantity: 5 }] });
  const staff = stock.listStaff(db)[0];
  assert.throws(
    () => stock.addIssue(db, { staff_id: staff.id, lines: [{ item_size_id: l, quantity: 1 }, { item_size_id: m, quantity: 3 }] }),
    /Not enough stock/,
  );
  assert.equal(level('Polo Tops', 'M'), 2);
  assert.equal(level('Polo Tops', 'L'), 5);
  assert.equal(stock.listIssues(db).length, 0);
});

test('repeated lines for the same size are checked together', () => {
  const m = sizeId('Polo Tops', 'M');
  stock.addDelivery(db, { lines: [{ item_size_id: m, quantity: 3 }] });
  const staff = stock.listStaff(db)[0];
  assert.throws(() => stock.addIssue(db, {
    staff_id: staff.id, lines: [{ item_size_id: m, quantity: 2 }, { item_size_id: m, quantity: 2 }],
  }), /Not enough stock/);
});

test('issues can go to a department instead of a person', () => {
  const caps = sizeId('Bin Bags', 'One size');
  stock.addDelivery(db, { lines: [{ item_size_id: caps, quantity: 20 }] });
  const iss = stock.addIssue(db, { department: 'Packhouse', lines: [{ item_size_id: caps, quantity: 5 }] });
  assert.equal(iss.department, 'Packhouse');
  assert.equal(level('Bin Bags', 'One size'), 15);
  assert.throws(() => stock.addIssue(db, { lines: [{ item_size_id: caps, quantity: 1 }] }), /staff or a department/);
});

test('cannot issue to staff who have left', () => {
  const m = sizeId('Polo Tops', 'M');
  stock.addDelivery(db, { lines: [{ item_size_id: m, quantity: 5 }] });
  const staff = stock.listStaff(db)[0];
  stock.updateStaff(db, staff.id, { active: false });
  assert.throws(() => stock.addIssue(db, { staff_id: staff.id, lines: [{ item_size_id: m, quantity: 1 }] }), /left/);
  assert.equal(stock.listStaff(db).length, 2);
  assert.equal(stock.listStaff(db, { includeInactive: true }).length, 3);
});

test('deleting an issue puts the stock back', () => {
  const m = sizeId('Polo Tops', 'M');
  stock.addDelivery(db, { lines: [{ item_size_id: m, quantity: 5 }] });
  const iss = stock.addIssue(db, { staff_id: stock.listStaff(db)[0].id, lines: [{ item_size_id: m, quantity: 2 }] });
  assert.equal(level('Polo Tops', 'M'), 3);
  stock.deleteIssue(db, iss.id);
  assert.equal(level('Polo Tops', 'M'), 5);
});

test('a delivery whose stock was issued cannot be deleted', () => {
  const m = sizeId('Polo Tops', 'M');
  const d = stock.addDelivery(db, { lines: [{ item_size_id: m, quantity: 5 }] });
  stock.addIssue(db, { staff_id: stock.listStaff(db)[0].id, lines: [{ item_size_id: m, quantity: 2 }] });
  assert.throws(() => stock.deleteDelivery(db, d.id), /already been issued/);
  assert.equal(level('Polo Tops', 'M'), 3);
});

test('opening stock and stock-take adjustments', () => {
  const m = sizeId('Jumpers', 'M');
  stock.addAdjustment(db, { item_size_id: m, quantity: 12, reason: 'Opening stock' });
  assert.equal(level('Jumpers', 'M'), 12);
  stock.addAdjustment(db, { item_size_id: m, quantity: -2, reason: 'Stock take' });
  assert.equal(level('Jumpers', 'M'), 10);
  assert.throws(() => stock.addAdjustment(db, { item_size_id: m, quantity: -11, reason: 'x' }), /below zero/);
});

test('new items in new categories, with sizes', () => {
  const ws = stock.addCategory(db, { name: 'Workshop Consumables' });
  const item = stock.addItem(db, { name: 'Cable Ties', category_id: ws.id, sizes: '100mm, 200mm' });
  assert.deepEqual(item.sizes.map((s) => s.size), ['100mm', '200mm']);
  stock.addSize(db, item.id, { size: '300mm' });
  assert.equal(level('Cable Ties', '300mm'), 0);
  assert.throws(() => stock.addItem(db, { name: 'Cable Ties', category_id: ws.id }), /already exists/);
});

test('low stock is flagged against the reorder level', () => {
  const m = sizeId('Polo Tops', 'M');
  stock.setReorderLevel(db, m, { reorder_level: 5 });
  stock.addDelivery(db, { lines: [{ item_size_id: m, quantity: 5 }] });
  assert.equal(stock.stockLevels(db).find((r) => r.item_size_id === m).low, 1);
  stock.addDelivery(db, { lines: [{ item_size_id: m, quantity: 1 }] });
  assert.equal(stock.stockLevels(db).find((r) => r.item_size_id === m).low, 0);
});

test('bad input is rejected with a clear message', () => {
  assert.throws(() => stock.addDelivery(db, { lines: [] }), /at least one item/);
  assert.throws(() => stock.addDelivery(db, { lines: [{ item_size_id: 1, quantity: 0 }] }), /above 0/);
  assert.throws(() => stock.addDelivery(db, { delivered_on: '31/01/2026', lines: [{ item_size_id: 1, quantity: 1 }] }), /date/);
  assert.throws(() => stock.addStaff(db, { name: '  ' }), /Name is required/);
});
