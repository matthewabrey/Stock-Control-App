'use strict';
// Fills an empty database with categories, items and sizes based on the
// current PPE spreadsheet layout, plus a few MADE-UP staff for trying the
// app out. Never put real staff names in this file: the repository is public.
const path = require('node:path');
const { openDb } = require('./db');
const stock = require('./stock');

const LETTER = 'S,M,L,XL,XXL,XXXL,XXXXL';
const TROUSERS = '31S,31R,33S,33R,33L,34S,34R,34L,36S,36R,36L,38S,38R,38L,40S,40R,40L,42S,42R,42L,46S,46R,48S';
const DUNGAREES = '30S,30R,30L,33S,33R,33L,34S,34R,34L,36S,36R,36L,38S,38R,38L,40S,40R,40L,42S,42R,42L,46S,56R';
const OVERALLS = '30S,30R,30L,32S,32R,32L,34S,34R,34L,36S,36R,36L,38S,38R,38L,40S,40R,40L,42S,42R,42L';

// Mirrors the sheets and size columns of the Jan 2026 PPE spreadsheet.
// An empty string means the item has no sizes ("One size").
const CATALOGUE = {
  Uniform: {
    'Polo Tops': LETTER,
    Jumpers: LETTER,
    Jackets: LETTER,
    Trousers: TROUSERS,
  },
  PPE: {
    'Thin Hi-Viz': LETTER,
    'Orange Hi-Viz': LETTER,
    Dungarees: DUNGAREES,
    Overalls: OVERALLS,
  },
  'Other Clothing': {
    Goggles: '', Caps: '', Beanies: '', 'Lunch Bags': '',
    'Tyre Pressure Gauge': '', 'First Aid Kit': '', 'Pickenham Key': '',
  },
  'General Supplies': {
    'B/R Gloves': '8,9,10',
    'Disposable Masks': '', 'Temp Orange Hi-Viz': '', 'Pink Spray': '', 'Blue Spray': '',
    Bleach: '', 'Toilet Bleach': '', 'Green Hand Towels': '', 'Jumbo Loo Roll': '',
    'Loo Roll (4 pack)': '', 'Kitchen Roll': '', 'Cloths (50 pack)': '', 'Bin Bags': '',
    'Zebra Labels': '', 'Zebra Ribbons': '', 'A4 Paper': '', Pens: '', 'Marker Pens': '',
    'Washing Up Liquid': '', 'Nitrile Gloves': '', 'Safety Glasses': '',
    'First Aid Kit': '', 'Pickenham Key': '',
  },
  // Ready for workshop stock later.
  Workshop: {},
};

const SAMPLE_STAFF = [
  { name: 'Sample Person A', department: 'Packhouse' },
  { name: 'Sample Person B', department: 'Workshop' },
  { name: 'Sample Person C', department: 'Office' },
];

function seed(db, { sampleStaff = true } = {}) {
  if (stock.listCategories(db).length > 0) return false;
  for (const [category, items] of Object.entries(CATALOGUE)) {
    const c = stock.addCategory(db, { name: category });
    for (const [name, sizes] of Object.entries(items)) {
      stock.addItem(db, { name, category_id: c.id, sizes });
    }
  }
  if (sampleStaff) for (const s of SAMPLE_STAFF) stock.addStaff(db, s);
  return true;
}

if (require.main === module) {
  const file = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'stock.db');
  const db = openDb(file);
  console.log(seed(db, { sampleStaff: process.env.NO_SAMPLE_STAFF !== '1' })
    ? `Seeded ${file}` : `${file} already has data, nothing changed`);
}

module.exports = { seed };
