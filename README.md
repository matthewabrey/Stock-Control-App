# Stock Control

Keeps a record of uniform and PPE: what is in stock, what was delivered, and
what was issued to whom and when. Built so workshop stock can be added later
as another category.

- **Deliveries** add stock.
- **Issues** to a member of staff (or a department) take stock away. The app
  refuses an issue if there isn't enough in stock.
- **Stock** shows what is available to issue, per item and size, with
  optional reorder levels that flag low stock.
- **Staff** shows everyone, and what each person has been given. Staff who
  leave are marked as left, so their history is kept.
- **Opening stock / stock-take** adjustments set or correct a count.
- Mistaken issues or deliveries can be undone from **History**.

Stock is never typed in directly: it is always worked out from the records
(adjustments + deliveries − issues), so every change can be traced.

## Running it

Needs Node.js 22.13 or newer. No other database to install: data is kept in
one SQLite file (`data/stock.db` by default).

```sh
npm install
npm run seed     # first time only: adds the categories, items and sizes
npm start        # http://localhost:3000
npm test
```

Settings (environment variables): `PORT` (default 3000), `DB_FILE`
(default `data/stock.db`). `NO_SAMPLE_STAFF=1 npm run seed` seeds without the
three made-up sample staff.

## Data and privacy

This repository is public. Never commit real staff names or the PPE
spreadsheet. `data/`, database files and spreadsheets are git-ignored.

## Not done yet

- Logins (anyone who can reach the app can use it)
- Importing staff and opening stock from the spreadsheet
- Hosting
