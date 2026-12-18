import { db } from '../db.js';

const settingKey = 'theme_storage_mib_per_user';
const defaultStorageMiB = 100;
const readSetting = db.prepare('SELECT value_json FROM system_settings WHERE key = ?').pluck();
const saveSetting = db.prepare(`INSERT INTO system_settings(key, value_json, updated_at) VALUES (?, ?, ?)
  ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`);

export function isThemeStorageMiB(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 10240;
}

export function getThemeStorageMiB(): number {
  const saved = Number(readSetting.get(settingKey));
  return isThemeStorageMiB(saved) ? saved : defaultStorageMiB;
}

export function setThemeStorageMiB(value: number): void {
  saveSetting.run(settingKey, JSON.stringify(value), Date.now());
}

export function themeStorageBytes(): number {
  return getThemeStorageMiB() * 1024 * 1024;
}
