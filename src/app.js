'use strict';
const express = require('express');
const path = require('node:path');
const stock = require('./stock');

function createApp(db) {
  const app = express();
  app.use(express.json());
  app.use(express.static(path.join(__dirname, '..', 'public')));

  // Wraps a handler so UserErrors become friendly JSON messages.
  const h = (fn) => (req, res) => {
    try {
      const out = fn(req);
      if (out === undefined) res.status(204).end();
      else res.status(req.method === 'POST' ? 201 : 200).json(out);
    } catch (err) {
      if (err instanceof stock.UserError) return res.status(err.status).json({ error: err.message });
      console.error(err);
      res.status(500).json({ error: 'Something went wrong' });
    }
  };
  const id = (req) => Number(req.params.id);

  app.get('/api/staff', h((req) => stock.listStaff(db, { includeInactive: req.query.all === '1' })));
  app.post('/api/staff', h((req) => stock.addStaff(db, req.body)));
  app.patch('/api/staff/:id', h((req) => stock.updateStaff(db, id(req), req.body)));
  app.get('/api/staff/:id/history', h((req) => stock.staffHistory(db, id(req))));

  app.get('/api/categories', h(() => stock.listCategories(db)));
  app.post('/api/categories', h((req) => stock.addCategory(db, req.body)));

  app.get('/api/items', h(() => stock.listItems(db)));
  app.post('/api/items', h((req) => stock.addItem(db, req.body)));
  app.post('/api/items/:id/sizes', h((req) => stock.addSize(db, id(req), req.body)));
  app.patch('/api/sizes/:id', h((req) => stock.setReorderLevel(db, id(req), req.body)));

  app.get('/api/stock', h(() => stock.stockLevels(db)));
  app.post('/api/adjustments', h((req) => stock.addAdjustment(db, req.body)));

  app.get('/api/deliveries', h(() => stock.listDeliveries(db)));
  app.post('/api/deliveries', h((req) => stock.addDelivery(db, req.body)));
  app.delete('/api/deliveries/:id', h((req) => stock.deleteDelivery(db, id(req))));

  app.get('/api/issues', h(() => stock.listIssues(db)));
  app.post('/api/issues', h((req) => stock.addIssue(db, req.body)));
  app.delete('/api/issues/:id', h((req) => stock.deleteIssue(db, id(req))));

  return app;
}

module.exports = { createApp };
