import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  AUTO_BACKUP_SUGGESTED_NAME,
  autoBackupDownloadName,
  canUseFilePicker,
  deliverAutoBackup,
  shouldAutoBackup,
} from '../src/js/auto-backup.js';
import { parseBackup, serializeBackup } from '../src/js/backup.js';
import { epochDay } from '../src/js/dates.js';
import { viewHtml } from '../src/js/ui.js';

function sampleBudget() {
  return {
    theme: 'DARK',
    events: [
      {
        id: 1,
        name: 'Electric',
        amountCents: 8640,
        kind: 'BILL',
        recurrence: 'MONTHLY',
        interval: 1,
        customUnit: 'MONTHS',
        startEpochDay: epochDay('2026-11-12'),
        endEpochDay: null,
        notes: '',
        paidThroughEpochDay: null,
        autoPay: false,
      },
    ],
    cards: [],
  };
}

function settingsState(extra = {}) {
  return {
    failed: false,
    ready: true,
    route: { name: 'settings' },
    theme: 'SYSTEM',
    textSize: 'default',
    persisted: false,
    events: [],
    cards: [],
    today: '2026-12-23',
    snoozed: new Set(),
    ...extra,
  };
}

function memoryHandle({ permission = 'granted', request = 'granted', failWrite = false } = {}) {
  const writes = [];
  return {
    name: AUTO_BACKUP_SUGGESTED_NAME,
    writes,
    async queryPermission() { return permission; },
    async requestPermission() { return request; },
    async createWritable() {
      return {
        async write(value) {
          if (failWrite) throw new Error('disk full');
          writes.push(value);
        },
        async close() {},
        async abort() {},
      };
    },
  };
}

test('auto-backup stays off until it is turned on', () => {
  const html = viewHtml(settingsState());
  assert.match(html, /Auto-backup on settings change/);
  assert.match(html, /name="autoBackup"/);
  assert.doesNotMatch(html, /name="autoBackup" checked/);
  assert.match(html, /more than one file in Downloads/);
  assert.doesNotMatch(html, /Choose backup file/);
  assert.equal(shouldAutoBackup({ enabled: false }), false);
  assert.equal(shouldAutoBackup({}), false);
});

test('the file picker control appears only when the browser can save a file', () => {
  assert.equal(canUseFilePicker({}), false);
  assert.equal(canUseFilePicker({ showSaveFilePicker() {} }), true);
  const withPicker = viewHtml(settingsState({ canPickBackupFile: true }));
  assert.match(withPicker, /Choose backup file/);
  assert.doesNotMatch(withPicker, /Clear backup file/);
  const chosen = viewHtml(settingsState({
    canPickBackupFile: true,
    autoBackup: true,
    autoBackupFileName: 'auto_backup.json',
  }));
  assert.match(chosen, /name="autoBackup" checked/);
  assert.match(chosen, /Backup file: auto_backup.json/);
  assert.match(chosen, /Clear backup file/);
});

test('auto-backup runs for a settings change and not when the switch turns off', () => {
  assert.equal(shouldAutoBackup({ enabled: true }), true);
  assert.equal(shouldAutoBackup({ enabled: true, turningOff: true }), false);
  assert.equal(shouldAutoBackup({ enabled: false, turningOff: true }), false);

  const app = readFileSync(new URL('../src/js/app.js', import.meta.url), 'utf8');
  assert.match(fnSource(app, 'async function setTheme', 'function currentBackupJson'), /runAutoBackup\(/);
  assert.match(fnSource(app, 'function setTextSize', 'function mirrorTheme'), /runAutoBackup\(/);
  assert.match(fnSource(app, 'async function setAutoBackup', 'async function chooseBackupFile'), /runAutoBackup\(\{ turningOff \}\)/);
  assert.doesNotMatch(fnSource(app, 'async function saveEventForm', 'async function saveCardForm'), /runAutoBackup/);
  assert.doesNotMatch(fnSource(app, 'async function saveCardForm', 'async function saveStatementForm'), /runAutoBackup/);
  assert.doesNotMatch(fnSource(app, 'async function markPaid', 'async function undoPaid'), /runAutoBackup/);
  assert.doesNotMatch(fnSource(app, 'async function saveStatementForm', 'async function markPaid'), /runAutoBackup/);
});

function fnSource(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start + 1);
  assert.ok(start >= 0 && end > start, `${startMarker} is missing`);
  return source.slice(start, end);
}

test('a chosen file is overwritten when write permission is granted', async () => {
  const json = serializeBackup({ ...sampleBudget(), exportedAt: '2026-12-23T00:00:00.000Z' });
  const handle = memoryHandle({ permission: 'prompt', request: 'granted' });
  const downloads = [];
  const result = await deliverAutoBackup({
    json,
    today: '2026-12-23',
    handle,
    download: (body, name) => downloads.push({ body, name }),
  });
  assert.equal(result.method, 'file');
  assert.deepEqual(handle.writes, [json]);
  assert.equal(downloads.length, 0);
  const parsed = parseBackup(handle.writes[0]);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.data.events[0].amountCents, 8640);
  assert.equal(parsed.data.theme, 'DARK');
});

test('auto-backup downloads a dated file when overwrite is unavailable', async () => {
  const json = serializeBackup({ ...sampleBudget(), exportedAt: '2026-12-23T00:00:00.000Z' });
  const cases = [
    { handle: null },
    { handle: memoryHandle({ permission: 'denied', request: 'denied' }) },
    { handle: memoryHandle({ permission: 'prompt', request: 'denied' }) },
    { handle: memoryHandle({ permission: 'granted', failWrite: true }) },
  ];
  for (const entry of cases) {
    const downloads = [];
    const result = await deliverAutoBackup({
      json,
      today: '2026-12-23',
      handle: entry.handle,
      download: (body, name) => downloads.push({ body, name }),
    });
    assert.equal(result.method, 'download');
    assert.equal(downloads.length, 1);
    assert.equal(downloads[0].name, 'auto_backup_2026-12-23.json');
    assert.equal(downloads[0].name, autoBackupDownloadName('2026-12-23'));
    assert.equal(downloads[0].body, json);
    const parsed = parseBackup(downloads[0].body);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.data.theme, 'DARK');
  }
});

test('an automatic backup uses the same JSON format as a manual export', () => {
  const payload = { ...sampleBudget(), exportedAt: '2026-12-23T12:00:00.000Z' };
  const manual = serializeBackup(payload);
  const automatic = serializeBackup(payload);
  assert.equal(automatic, manual);
  const parsed = parseBackup(automatic);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.data.events[0].name, 'Electric');
  const raw = JSON.parse(automatic);
  assert.equal(raw.app, 'calbudget');
  assert.equal(raw.version, 1);
  assert.equal(raw.settings.theme, 'DARK');
});

function createFakeIndexedDB() {
  const databases = new Map();

  function wrapStore(store) {
    return {
      createIndex() {},
      getAll() {
        return requestOf(() => [...store.rows.values()].map((row) => structuredClone(row)));
      },
      get(key) {
        return requestOf(() => {
          const row = store.rows.get(key);
          return row == null ? undefined : structuredClone(row);
        });
      },
      put(value) {
        return requestOf(() => {
          const row = structuredClone(value);
          let key = store.keyPath ? row[store.keyPath] : undefined;
          if (key == null && store.autoIncrement) {
            store.nextKey += 1;
            key = store.nextKey;
            if (store.keyPath) row[store.keyPath] = key;
          }
          if (typeof key === 'number' && key > store.nextKey) store.nextKey = key;
          store.rows.set(key, row);
          return key;
        });
      },
      delete(key) {
        return requestOf(() => {
          store.rows.delete(key);
        });
      },
      clear() {
        return requestOf(() => {
          store.rows.clear();
        });
      },
    };
  }

  function requestOf(work) {
    const request = { result: undefined, error: null, onsuccess: null, onerror: null };
    queueMicrotask(() => {
      try {
        request.result = work();
        request.onsuccess?.({ target: request });
      } catch (error) {
        request.error = error;
        request.onerror?.({ target: request });
      }
    });
    return request;
  }

  function wrapDb(record) {
    return {
      createObjectStore(name, options = {}) {
        const store = {
          keyPath: options.keyPath || null,
          autoIncrement: Boolean(options.autoIncrement),
          nextKey: 0,
          rows: new Map(),
        };
        record.stores.set(name, store);
        return wrapStore(store);
      },
      transaction(storeNames) {
        const names = Array.isArray(storeNames) ? storeNames : [storeNames];
        const tx = {
          error: null,
          oncomplete: null,
          onerror: null,
          onabort: null,
          objectStore(name) {
            if (!names.includes(name)) throw new Error(`Store ${name} is not in this transaction`);
            return wrapStore(record.stores.get(name));
          },
        };
        queueMicrotask(() => tx.oncomplete?.({ target: tx }));
        return tx;
      },
    };
  }

  return {
    open(name, version) {
      const request = { result: null, error: null, onupgradeneeded: null, onsuccess: null, onerror: null };
      queueMicrotask(() => {
        let record = databases.get(name);
        const oldVersion = record ? record.version : 0;
        if (!record) {
          record = { name, version, stores: new Map() };
          databases.set(name, record);
        }
        const db = wrapDb(record);
        request.result = db;
        try {
          if (version > oldVersion) {
            record.version = version;
            request.onupgradeneeded?.({ oldVersion, target: request });
          }
          request.onsuccess?.({ target: request });
        } catch (error) {
          request.error = error;
          request.onerror?.({ target: request });
        }
      });
      return request;
    },
  };
}

test('the auto-backup setting defaults off and stays after a reload', async () => {
  globalThis.indexedDB = createFakeIndexedDB();
  const store = await import(`../src/js/store.js?persist=${Date.now()}`);
  const first = await store.loadAll();
  assert.equal(first.autoBackup, false);
  assert.equal(first.autoBackupHandle, null);
  assert.equal(first.theme, 'SYSTEM');

  await store.saveEvent({
    id: 1,
    name: 'Electric',
    amountCents: 8640,
    kind: 'BILL',
    recurrence: 'MONTHLY',
    interval: 1,
    customUnit: 'MONTHS',
    startEpochDay: epochDay('2026-11-12'),
    endEpochDay: null,
    notes: '',
    paidThroughEpochDay: null,
    autoPay: false,
  });
  await store.saveAutoBackup(true);
  const handle = { name: 'auto_backup.json' };
  await store.saveAutoBackupHandle(handle, 'auto_backup.json');

  const saved = await store.loadAll();
  assert.equal(saved.autoBackup, true);
  assert.equal(saved.autoBackupFileName, 'auto_backup.json');
  assert.equal(saved.autoBackupHandle.name, 'auto_backup.json');
  assert.equal(saved.events.length, 1);
  assert.equal(saved.events[0].name, 'Electric');

  await store.saveAutoBackup(false);
  await store.clearAutoBackupHandle();
  const cleared = await store.loadAll();
  assert.equal(cleared.autoBackup, false);
  assert.equal(cleared.autoBackupHandle, null);
  assert.equal(cleared.autoBackupFileName, '');
  assert.equal(cleared.events[0].amountCents, 8640);
});
