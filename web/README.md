# Cal Budget for the web

A static, installable copy of Cal Budget. It opens from a link, can be added to an iPhone or Android home screen, and keeps every bill, card, and paycheck date on that device. There is no account, no server, and no analytics.

The numbers match the pay windows in the Android app. Automatic payment drops a bill, housing payment, or card remainder on its due date. With automatic payment off, the item stays until you mark it paid, and it is labeled Overdue starting the day after its due date. Amounts are integer cents.

## Run locally

Node.js 22 or newer. No packages to install.

```bash
cd web
npm test
npm start
```

`npm start` writes `web/dist` and serves it at <http://localhost:4173>. Use that address rather than opening the HTML file directly, so the service worker and modules can load.

## Deploy to Cloudflare Pages

The site is the contents of `web/dist`.

- Root directory: `web`
- Build command: `npm run build`
- Build output directory: `dist`

No environment variables. Attach the custom subdomain in the Pages project. The app uses hash URLs (`/#/bills`), so the host only has to serve the files.

`/_headers` asks the browser not to cache `sw.js` or `index.html`. The service worker caches the rest. A new build changes the cache name, the new worker takes over, and IndexedDB is left alone.

## Backups

Settings → Export backup downloads a JSON file. Import backup replaces the data on this device after you confirm. That is the way to move a budget between phones, because nothing is synced. The Android app does not write this file, so an Android install cannot be imported here.

Auto-backup on settings change is off by default. When it is on, a settings change writes the same JSON backup. If a backup file is chosen in a browser that supports `showSaveFilePicker`, that file is overwritten. Otherwise the browser downloads `auto_backup_YYYY-MM-DD.json`.

## Data

IndexedDB database `calbudget`, schema version 1 (`events`, `cards`, `meta`). The `meta` store also keeps the auto-backup switch and, when chosen, the backup file handle. Later versions may only add stores or fields. On startup the app checks `navigator.storage.persisted()` and, when that is not granted, calls `navigator.storage.persist()`. If the browser has no persist API or refuses the request, a dismissible notice warns that site data may be deleted (Brave’s “forget this site” setting is the example) and points at Export backup. Dismissing it hides the notice for 7 days. The notice preference is a localStorage timestamp and is not part of the budget database. Browsers can still delete site data; the JSON backup is the durable copy.
