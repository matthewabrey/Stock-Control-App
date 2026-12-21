'use strict';
// Business rules for staff, items, deliveries and issues.
// Every function takes the database as its first argument so it can be
// tested against an in-memory database.

const { transaction } = require('./db');

class UserError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const today = () => new Date().toISOString().slice(0, 10);

function text(value, field, { required = false } = {}) {
  const v = value == null ? '' : String(value).trim();
  if (required && !v) throw new UserError(`${field} is required`);
  return v || null;
}

function date(value, field) {
  const v = text(value, field) || today();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) {
    throw new UserError(`${field} must be a date like 2026-01-31`);
  }
  return v;
}

function positiveInt(value, field) {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new UserError(`${field} must be a whole number above 0`);
  return n;
}

function lines(rawLines) {
  if (!Array.isArray(rawLines) || rawLines.length === 0) {
    throw new UserError('Add at least one item');
  }
  // Merge repeated sizes so stock checks see the full quantity.
  const merged = new Map();
  for (const l of rawLines) {
    const id = positiveInt(l.item_size_id, 'Item size');
    const qty = positiveInt(l.quantity, 'Quantity');
    merged.set(id, (merged.get(id) || 0) + qty);
  }
  return [...merged].map(([item_size_id, quantity]) => ({ item_size_id, quantity }));
}

// ---------- Staff ----------

function listStaff(db, { includeInactive = false } = {}) {
  const where = includeInactive ? '' : 'WHERE active = 1';
  return db.prepare(`SELECT * FROM staff ${where} ORDER BY name COLLATE NOCASE`).all();
}

function addStaff(db, body) {
  const name = text(body.name, 'Name', { required: true });
  const department = text(body.department, 'Department');
  const r = db.prepare('INSERT INTO staff (name, department) VALUES (?, ?)').run(name, department);
  return getStaff(db, r.lastInsertRowid);
}

function getStaff(db, id) {
  const row = db.prepare('SELECT * FROM staff WHERE id = ?').get(id);
  if (!row) throw new UserError('Staff member not found', 404);
  return row;
}

function updateStaff(db, id, body) {
  const current = getStaff(db, id);
  const name = body.name !== undefined ? text(body.name, 'Name', { required: true }) : current.name;
  const department = body.department !== undefined ? text(body.department, 'Department') : current.department;
  const active = body.active !== undefined ? (body.active ? 1 : 0) : current.active;
  db.prepare('UPDATE staff SET name = ?, department = ?, active = ? WHERE id = ?')
    .run(name, department, active, id);
  return getStaff(db, id);
}

// Everything a member of staff has been given, newest first.
function staffHistory(db, id) {
  getStaff(db, id);
  return db.prepare(`
    SELECT iss.id AS issue_id, iss.issued_on, iss.issued_by, iss.notes,
           i.name AS item, s.size, l.quantity, c.name AS category
    FROM issues iss
    JOIN issue_lines l ON l.issue_id = iss.id
    JOIN item_sizes s  ON s.id = l.item_size_id
    JOIN items i       ON i.id = s.item_id
    JOIN categories c  ON c.id = i.category_id
    WHERE iss.staff_id = ?
    ORDER BY iss.issued_on DESC, iss.id DESC
  `).all(id);
}

// ---------- Categories and items ----------

function listCategories(db) {
  return db.prepare('SELECT * FROM categories ORDER BY id').all();
}

function addCategory(db, body) {
  const name = text(body.name, 'Category name', { required: true });
  try {
    const r = db.prepare('INSERT INTO categories (name) VALUES (?)').run(name);
    return { id: Number(r.lastInsertRowid), name };
  } catch (err) {
    if (/UNIQUE/.test(err.message)) throw new UserError('That category already exists');
    throw err;
  }
}

function listItems(db) {
  const items = db.prepare(`
    SELECT i.id, i.name, i.category_id, c.name AS category
    FROM items i JOIN categories c ON c.id = i.category_id
    WHERE i.active = 1
    ORDER BY c.id, i.name
  `).all();
  const sizes = db.prepare(`
    SELECT item_size_id AS id, item_id, size, reorder_level, in_stock
    FROM stock_levels ORDER BY sort_order, item_size_id
  `).all();
  for (const item of items) item.sizes = sizes.filter((s) => s.item_id === item.id);
  return items;
}

function addItem(db, body) {
  const name = text(body.name, 'Item name', { required: true });
  const categoryId = positiveInt(body.category_id, 'Category');
  if (!db.prepare('SELECT 1 FROM categories WHERE id = ?').get(categoryId)) {
    throw new UserError('Category not found');
  }
  let sizes = Array.isArray(body.sizes) ? body.sizes : String(body.sizes || '').split(',');
  sizes = [...new Set(sizes.map((s) => String(s).trim()).filter(Boolean))];
  if (sizes.length === 0) sizes = ['One size'];

  return transaction(db, () => {
    let itemId;
    try {
      itemId = db.prepare('INSERT INTO items (category_id, name) VALUES (?, ?)')
        .run(categoryId, name).lastInsertRowid;
    } catch (err) {
      if (/UNIQUE/.test(err.message)) throw new UserError('An item with that name already exists in this category');
      throw err;
    }
    const insert = db.prepare('INSERT INTO item_sizes (item_id, size, sort_order) VALUES (?, ?, ?)');
    sizes.forEach((size, i) => insert.run(itemId, size, i));
    return listItems(db).find((it) => it.id === Number(itemId));
  });
}

function addSize(db, itemId, body) {
  const size = text(body.size, 'Size', { required: true });
  if (!db.prepare('SELECT 1 FROM items WHERE id = ?').get(itemId)) throw new UserError('Item not found', 404);
  const next = db.prepare('SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM item_sizes WHERE item_id = ?').get(itemId).n;
  try {
    db.prepare('INSERT INTO item_sizes (item_id, size, sort_order) VALUES (?, ?, ?)').run(itemId, size, next);
  } catch (err) {
    if (/UNIQUE/.test(err.message)) throw new UserError('That size already exists for this item');
    throw err;
  }
  return listItems(db).find((it) => it.id === Number(itemId));
}

function setReorderLevel(db, itemSizeId, body) {
  const level = Number(body.reorder_level);
  if (!Number.isInteger(level) || level < 0) throw new UserError('Reorder level must be 0 or more');
  const r = db.prepare('UPDATE item_sizes SET reorder_level = ? WHERE id = ?').run(level, itemSizeId);
  if (r.changes === 0) throw new UserError('Item size not found', 404);
  return { id: itemSizeId, reorder_level: level };
}

// ---------- Stock ----------

function stockLevels(db) {
  return db.prepare(`
    SELECT *, (in_stock <= reorder_level AND reorder_level > 0) AS low
    FROM stock_levels ORDER BY category_id, item, sort_order
  `).all();
}

function inStock(db, itemSizeId) {
  const row = db.prepare('SELECT in_stock FROM stock_levels WHERE item_size_id = ?').get(itemSizeId);
  if (!row) throw new UserError(`Item size ${itemSizeId} not found`);
  return row.in_stock;
}

function describeSize(db, itemSizeId) {
  const r = db.prepare('SELECT item, size FROM stock_levels WHERE item_size_id = ?').get(itemSizeId);
  return r ? `${r.item} (${r.size})` : `item size ${itemSizeId}`;
}

// Opening stock or a stock-take correction. Quantity may be negative.
function addAdjustment(db, body) {
  const itemSizeId = positiveInt(body.item_size_id, 'Item size');
  const qty = Number(body.quantity);
  if (!Number.isInteger(qty) || qty === 0) throw new UserError('Quantity must be a whole number, not 0');
  const reason = text(body.reason, 'Reason', { required: true });
  const on = date(body.adjusted_on, 'Date');
  return transaction(db, () => {
    const current = inStock(db, itemSizeId);
    if (current + qty < 0) {
      throw new UserError(`That would take ${describeSize(db, itemSizeId)} below zero (${current} in stock)`);
    }
    db.prepare('INSERT INTO adjustments (item_size_id, quantity, reason, adjusted_on) VALUES (?, ?, ?, ?)')
      .run(itemSizeId, qty, reason, on);
    return { item_size_id: itemSizeId, in_stock: current + qty };
  });
}

// ---------- Deliveries ----------

function addDelivery(db, body) {
  const deliveredOn = date(body.delivered_on, 'Delivery date');
  const supplier = text(body.supplier, 'Supplier');
  const reference = text(body.reference, 'Reference');
  const notes = text(body.notes, 'Notes');
  const ls = lines(body.lines);
  return transaction(db, () => {
    for (const l of ls) inStock(db, l.item_size_id); // checks each size exists
    const id = db.prepare('INSERT INTO deliveries (delivered_on, supplier, reference, notes) VALUES (?, ?, ?, ?)')
      .run(deliveredOn, supplier, reference, notes).lastInsertRowid;
    const insert = db.prepare('INSERT INTO delivery_lines (delivery_id, item_size_id, quantity) VALUES (?, ?, ?)');
    for (const l of ls) insert.run(id, l.item_size_id, l.quantity);
    return getDelivery(db, id);
  });
}

function getDelivery(db, id) {
  const d = db.prepare('SELECT * FROM deliveries WHERE id = ?').get(id);
  if (!d) throw new UserError('Delivery not found', 404);
  d.lines = db.prepare(`
    SELECT l.item_size_id, l.quantity, i.name AS item, s.size
    FROM delivery_lines l JOIN item_sizes s ON s.id = l.item_size_id JOIN items i ON i.id = s.item_id
    WHERE l.delivery_id = ? ORDER BY l.id
  `).all(id);
  return d;
}

function listDeliveries(db, { limit = 100 } = {}) {
  const rows = db.prepare('SELECT id FROM deliveries ORDER BY delivered_on DESC, id DESC LIMIT ?').all(limit);
  return rows.map((r) => getDelivery(db, r.id));
}

// ---------- Issues ----------

function addIssue(db, body) {
  const issuedOn = date(body.issued_on, 'Issue date');
  const staffId = body.staff_id ? positiveInt(body.staff_id, 'Staff member') : null;
  const department = text(body.department, 'Department');
  if (!staffId && !department) throw new UserError('Choose a member of staff or a department');
  if (staffId) {
    const s = getStaff(db, staffId);
    if (!s.active) throw new UserError(`${s.name} is marked as left`);
  }
  const issuedBy = text(body.issued_by, 'Issued by');
  const notes = text(body.notes, 'Notes');
  const ls = lines(body.lines);

  return transaction(db, () => {
    const short = [];
    for (const l of ls) {
      const have = inStock(db, l.item_size_id);
      if (have < l.quantity) short.push(`${describeSize(db, l.item_size_id)}: ${have} in stock, ${l.quantity} wanted`);
    }
    if (short.length) throw new UserError(`Not enough stock. ${short.join('; ')}`, 409);

    const id = db.prepare('INSERT INTO issues (issued_on, staff_id, department, issued_by, notes) VALUES (?, ?, ?, ?, ?)')
      .run(issuedOn, staffId, department, issuedBy, notes).lastInsertRowid;
    const insert = db.prepare('INSERT INTO issue_lines (issue_id, item_size_id, quantity) VALUES (?, ?, ?)');
    for (const l of ls) insert.run(id, l.item_size_id, l.quantity);
    return getIssue(db, id);
  });
}

function getIssue(db, id) {
  const iss = db.prepare(`
    SELECT iss.*, st.name AS staff_name
    FROM issues iss LEFT JOIN staff st ON st.id = iss.staff_id WHERE iss.id = ?
  `).get(id);
  if (!iss) throw new UserError('Issue not found', 404);
  iss.lines = db.prepare(`
    SELECT l.item_size_id, l.quantity, i.name AS item, s.size
    FROM issue_lines l JOIN item_sizes s ON s.id = l.item_size_id JOIN items i ON i.id = s.item_id
    WHERE l.issue_id = ? ORDER BY l.id
  `).all(id);
  return iss;
}

function listIssues(db, { limit = 100 } = {}) {
  const rows = db.prepare('SELECT id FROM issues ORDER BY issued_on DESC, id DESC LIMIT ?').all(limit);
  return rows.map((r) => getIssue(db, r.id));
}

// Undo a mistaken issue: the stock goes back.
function deleteIssue(db, id) {
  getIssue(db, id);
  db.prepare('DELETE FROM issues WHERE id = ?').run(id);
}

// Undo a mistaken delivery, unless the stock has already been issued.
function deleteDelivery(db, id) {
  const d = getDelivery(db, id);
  transaction(db, () => {
    for (const l of d.lines) {
      if (inStock(db, l.item_size_id) < l.quantity) {
        throw new UserError(`Can't remove this delivery: some ${describeSize(db, l.item_size_id)} from it has already been issued`, 409);
      }
    }
    db.prepare('DELETE FROM deliveries WHERE id = ?').run(id);
  });
}

module.exports = {
  UserError,
  listStaff, addStaff, getStaff, updateStaff, staffHistory,
  listCategories, addCategory, listItems, addItem, addSize, setReorderLevel,
  stockLevels, addAdjustment,
  addDelivery, getDelivery, listDeliveries, deleteDelivery,
  addIssue, getIssue, listIssues, deleteIssue,
};
