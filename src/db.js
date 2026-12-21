'use strict';
// Database layer. Uses Node's built-in SQLite (node:sqlite), so there is
// nothing to compile and the whole database is a single file.
//
// Stock is never stored as a number that gets edited. It is worked out from
// the history: opening stock/stock-take adjustments + deliveries - issues.
// That way every change to stock has a record behind it.

const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

const SCHEMA = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS staff (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  department  TEXT,
  active      INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- General grouping, e.g. Uniform, PPE, General Supplies, and later Workshop.
CREATE TABLE IF NOT EXISTS categories (
  id    INTEGER PRIMARY KEY,
  name  TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS items (
  id           INTEGER PRIMARY KEY,
  category_id  INTEGER NOT NULL REFERENCES categories(id),
  name         TEXT NOT NULL,
  active       INTEGER NOT NULL DEFAULT 1,
  UNIQUE (category_id, name)
);

-- Each item has one or more sizes. Items without sizes get a single
-- size called "One size". Stock is tracked per item size.
CREATE TABLE IF NOT EXISTS item_sizes (
  id          INTEGER PRIMARY KEY,
  item_id     INTEGER NOT NULL REFERENCES items(id),
  size        TEXT NOT NULL,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  reorder_level INTEGER NOT NULL DEFAULT 0,
  UNIQUE (item_id, size)
);

CREATE TABLE IF NOT EXISTS deliveries (
  id          INTEGER PRIMARY KEY,
  delivered_on TEXT NOT NULL,
  supplier    TEXT,
  reference   TEXT,
  notes       TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS delivery_lines (
  id            INTEGER PRIMARY KEY,
  delivery_id   INTEGER NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
  item_size_id  INTEGER NOT NULL REFERENCES item_sizes(id),
  quantity      INTEGER NOT NULL CHECK (quantity > 0)
);

-- An issue goes to a named member of staff, or to a department
-- (the spreadsheet's General Supplies sheet issues by department).
CREATE TABLE IF NOT EXISTS issues (
  id          INTEGER PRIMARY KEY,
  issued_on   TEXT NOT NULL,
  staff_id    INTEGER REFERENCES staff(id),
  department  TEXT,
  issued_by   TEXT,
  notes       TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (staff_id IS NOT NULL OR department IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS issue_lines (
  id            INTEGER PRIMARY KEY,
  issue_id      INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  item_size_id  INTEGER NOT NULL REFERENCES item_sizes(id),
  quantity      INTEGER NOT NULL CHECK (quantity > 0)
);

-- Opening stock and stock-take corrections. quantity can be negative.
CREATE TABLE IF NOT EXISTS adjustments (
  id            INTEGER PRIMARY KEY,
  item_size_id  INTEGER NOT NULL REFERENCES item_sizes(id),
  quantity      INTEGER NOT NULL CHECK (quantity <> 0),
  reason        TEXT NOT NULL,
  adjusted_on   TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE VIEW IF NOT EXISTS stock_levels AS
SELECT
  s.id            AS item_size_id,
  i.id            AS item_id,
  c.id            AS category_id,
  c.name          AS category,
  i.name          AS item,
  s.size          AS size,
  s.sort_order    AS sort_order,
  s.reorder_level AS reorder_level,
  COALESCE((SELECT SUM(quantity) FROM adjustments    WHERE item_size_id = s.id), 0)
  + COALESCE((SELECT SUM(quantity) FROM delivery_lines WHERE item_size_id = s.id), 0)
  - COALESCE((SELECT SUM(quantity) FROM issue_lines    WHERE item_size_id = s.id), 0)
                  AS in_stock
FROM item_sizes s
JOIN items i      ON i.id = s.item_id
JOIN categories c ON c.id = i.category_id
WHERE i.active = 1;
`;

function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);
  return db;
}

// Runs fn inside a transaction, rolling back if it throws.
function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

module.exports = { openDb, transaction };
