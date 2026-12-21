'use strict';
const path = require('node:path');
const { openDb } = require('./db');
const { createApp } = require('./app');

const dbFile = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'stock.db');
const port = Number(process.env.PORT) || 3000;

const db = openDb(dbFile);
createApp(db).listen(port, () => {
  console.log(`Stock app running at http://localhost:${port} (database: ${dbFile})`);
});
