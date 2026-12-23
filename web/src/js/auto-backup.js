/**
 * Auto-backup after a settings change.
 *
 * Desktop Chromium can overwrite one chosen file through the File System
 * Access API. Other browsers download auto_backup_{YYYY-MM-DD}.json.
 * This module does not read or write IndexedDB.
 */

export const AUTO_BACKUP_SUGGESTED_NAME = 'auto_backup.json';

export function autoBackupDownloadName(today) {
  return `auto_backup_${today}.json`;
}

export function canUseFilePicker(win = globalThis) {
  return typeof win?.showSaveFilePicker === 'function';
}

/** Backup runs only while the setting is on. Turning it off does not export. */
export function shouldAutoBackup({ enabled, turningOff = false } = {}) {
  return Boolean(enabled) && !turningOff;
}

export async function ensureWritePermission(handle) {
  if (!handle || typeof handle.queryPermission !== 'function') return false;
  const options = { mode: 'readwrite' };
  try {
    if (await handle.queryPermission(options) === 'granted') return true;
    if (typeof handle.requestPermission !== 'function') return false;
    return await handle.requestPermission(options) === 'granted';
  } catch {
    return false;
  }
}

export async function writeBackupToHandle(handle, json) {
  const writable = await handle.createWritable();
  try {
    await writable.write(json);
  } catch (error) {
    try { await writable.abort(); } catch { /* The fallback download still runs. */ }
    throw error;
  }
  await writable.close();
}

/**
 * Overwrite the chosen file when permission and writing succeed.
 * Otherwise download auto_backup_{YYYY-MM-DD}.json.
 */
export async function deliverAutoBackup({ json, today, handle, download }) {
  if (handle) {
    try {
      if (await ensureWritePermission(handle)) {
        await writeBackupToHandle(handle, json);
        return { ok: true, method: 'file', name: handle.name || AUTO_BACKUP_SUGGESTED_NAME };
      }
    } catch {
      /* Fall through to a standard download. */
    }
  }
  const name = autoBackupDownloadName(today);
  download(json, name);
  return { ok: true, method: 'download', name };
}
