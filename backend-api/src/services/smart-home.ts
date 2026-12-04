import {
  requestYandex,
  yandexSnapshot,
  yandexCommands,
  buildYandexAction,
  yandexActionResults,
  yandexCapabilityName,
  yandexMemberIds,
  yandexErrorDetails,
  YandexHomeError,
  type YandexEntity,
  type YandexFeature,
  type YandexCommand,
} from './yandex-home.js';
import crypto from 'node:crypto';
import { db, getNowUnix } from '../db.js';
import { getEncryptionKey } from '../utils/encryption.js';
import {
  discoverZigbeeDevices,
  discoverZigbeeGroups,
  publishZigbeeCommand,
  publishZigbeeProperty,
  validateZigbeePropertyValue,
  type ZigbeeWritableProperty,
} from './zigbee.js';

// ── Encryption (uses shared ENCRYPTION_KEY, same as mail.ts) ─────────────────

const IV_LENGTH = 16;
const DELIMITER = ':';

const encrypt = (text: string): string => {
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv('aes-256-cbc', getEncryptionKey(['ENCRYPTION_KEY']), iv);
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return `${iv.toString('hex')}${DELIMITER}${encrypted.toString('hex')}`;
};

const decrypt = (text: string): string => {
  const parts = text.split(DELIMITER);
  if (parts.length !== 2) return text;
  const iv = Buffer.from(parts[0], 'hex');
  const encryptedText = Buffer.from(parts[1], 'hex');
  const decipher = crypto.createDecipheriv('aes-256-cbc', getEncryptionKey(['ENCRYPTION_KEY']), iv);
  const decrypted = Buffer.concat([decipher.update(encryptedText), decipher.final()]);
  return decrypted.toString('utf8');
};

// ── DB Tables ───────────────────────────────────────────────────────────────

db.exec(`
  CREATE TABLE IF NOT EXISTS smart_home_settings (
    user_id INTEGER NOT NULL,
    provider TEXT NOT NULL DEFAULT 'yandex',
    token_enc TEXT NOT NULL,
    synced_at INTEGER,
    PRIMARY KEY (user_id, provider)
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS smart_devices (
    id TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    room_name TEXT,
    provider TEXT NOT NULL DEFAULT 'yandex',
    is_group INTEGER NOT NULL DEFAULT 0,
    native_id TEXT NOT NULL,
    type TEXT,
    capabilities TEXT NOT NULL DEFAULT '[]',
    target_ids TEXT NOT NULL DEFAULT '[]',
    writable_properties TEXT NOT NULL DEFAULT '[]',
    provider_data TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, id)
  )
`);

const smartDeviceColumns = db.prepare('PRAGMA table_info(smart_devices)').all() as Array<{ name: string }>;
if (!smartDeviceColumns.some(column => column.name === 'writable_properties')) {
  db.exec("ALTER TABLE smart_devices ADD COLUMN writable_properties TEXT NOT NULL DEFAULT '[]'");
}

if (!smartDeviceColumns.some(column => column.name === 'provider_data')) {
  db.exec("ALTER TABLE smart_devices ADD COLUMN provider_data TEXT NOT NULL DEFAULT '{}'");
}

db.exec('CREATE INDEX IF NOT EXISTS idx_smart_devices_user ON smart_devices(user_id)');

// ── Types ───────────────────────────────────────────────────────────────────

export type SmartHomeAction = 'on' | 'off' | 'set_color' | 'set_brightness' | 'set_property' | 'set_capability';

export type SmartHomeArgs = {
  device_id?: string;
  action?: SmartHomeAction;
  color?: string;
  brightness?: number;
  property?: string;
  capability?: string;
  instance?: string;
  relative?: boolean;
  value?: unknown;
};

export type SmartDeviceDto = {
  id: string;
  name: string;
  room_name: string | null;
  provider: string;
  is_group: boolean;
  type: string | null;
  capabilities: string[];
  capability_details?: YandexFeature[];
  properties?: YandexFeature[];
  commands?: YandexCommand[];
  state?: string;
  observed_at?: number;
  members?: string[];
};

export type SmartHomeSettingsDto = {
  provider: string;
  has_token: boolean;
  synced_at: number | null;
};

type SmartDeviceRow = {
  id: string;
  user_id: number;
  name: string;
  room_name: string | null;
  provider: string;
  is_group: number;
  native_id: string;
  type: string | null;
  capabilities: string;
  target_ids: string;
  writable_properties: string;
  provider_data: string;
  created_at: number;
};

type SmartHomeSettingsRow = {
  user_id: number;
  provider: string;
  token_enc: string;
  synced_at: number | null;
};

// ── Color helpers (unchanged) ───────────────────────────────────────────────

const COLOR_NAME_TO_HEX: Record<string, string> = {
  red: '#FF0000',
  green: '#00FF00',
  blue: '#0000FF',
  white: '#FFFFFF',
  black: '#000000',
  yellow: '#FFFF00',
  purple: '#800080',
  violet: '#800080',
  pink: '#FFC0CB',
  orange: '#FFA500',
  cyan: '#00FFFF',
  teal: '#008080',
  warmwhite: '#FFD8A8',
  coolwhite: '#DCEBFF',
  'красный': '#FF0000',
  'зеленый': '#00FF00',
  'зелёный': '#00FF00',
  'синий': '#0000FF',
  'белый': '#FFFFFF',
  'черный': '#000000',
  'чёрный': '#000000',
  'желтый': '#FFFF00',
  'жёлтый': '#FFFF00',
  'фиолетовый': '#800080',
  'розовый': '#FFC0CB',
  'оранжевый': '#FFA500',
  'голубой': '#00FFFF',
  'бирюзовый': '#00FFFF',
  'теплый белый': '#FFD8A8',
  'тёплый белый': '#FFD8A8',
  'холодный белый': '#DCEBFF'
};

const parseColorToHsv = (value: string) => {
  const normalized = value.trim().toLowerCase();
  const mapped = COLOR_NAME_TO_HEX[normalized] || normalized;
  const compact = mapped.replace(/\s+/g, '');
  if (!/^#?[0-9a-f]{6}$/i.test(compact)) return null;
  const hex = compact.startsWith('#') ? compact.slice(1) : compact;

  const r = Number.parseInt(hex.slice(0, 2), 16) / 255;
  const g = Number.parseInt(hex.slice(2, 4), 16) / 255;
  const b = Number.parseInt(hex.slice(4, 6), 16) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;

  let h = 0;
  const s = max === 0 ? 0 : d / max;
  const v = max;

  if (max !== min) {
    switch (max) {
      case r: h = (g - b) / d + (g < b ? 6 : 0); break;
      case g: h = (b - r) / d + 2; break;
      case b: h = (r - g) / d + 4; break;
    }
    h /= 6;
  }

  return { h: Math.round(h * 360), s: Math.round(s * 100), v: Math.round(v * 100) };
};

// ── Yandex data parser ──────────────────────────────────────────────────────

type YandexDevice = YandexEntity;
type YandexGroup = YandexEntity;

type YandexRoom = {
  id: string;
  name: string;
  devices?: string[];
};

type YandexInfoResponse = {
  rooms?: YandexRoom[];
  groups?: YandexGroup[];
  devices?: YandexDevice[];
};

type ParsedDevice = {
  id: string;
  name: string;
  room_name: string | null;
  provider: string;
  is_group: number;
  native_id: string;
  type: string | null;
  capabilities: string;
  target_ids: string;
  provider_data: string;
};

/** Strip "devices.capabilities." prefix → short name */
const capShort = (type: string): string => type.replace('devices.capabilities.', '');

/**
 * Parse Yandex /user/info response into flat device list.
 * Keep groups and every individual device, with explicit membership and full descriptors.
 */
function parseYandexData(userId: number, data: YandexInfoResponse): ParsedDevice[] {
  const entities: ParsedDevice[] = [];
  // room_id → room_name
  const roomMap = new Map<string, string>();
  for (const r of data.rooms || []) roomMap.set(r.id, r.name);

  // device_id → device object
  const deviceMap = new Map<string, YandexDevice>();
  for (const d of data.devices || []) deviceMap.set(d.id, d);

  // Groups remain independently addressable.
  for (const g of data.groups || []) {
    // Resolve room from first member device
    const firstDevice = deviceMap.get(yandexMemberIds(g)[0] || '');
    const roomName = firstDevice?.room ? roomMap.get(firstDevice.room) || null : null;

    const caps = (g.capabilities || []).map(c => capShort(c.type));

    entities.push({
      id: `yandex_group_${g.id}`,
      name: g.name,
      room_name: roomName,
      provider: 'yandex',
      is_group: 1,
      native_id: g.id,
      type: g.type || null,
      capabilities: JSON.stringify(caps),
      target_ids: JSON.stringify(yandexMemberIds(g)),
      provider_data: JSON.stringify(yandexSnapshot(g)),
    });
  }

  // Individual devices remain visible even when they belong to groups.
  for (const d of data.devices || []) {
    const roomName = d.room ? roomMap.get(d.room) || null : null;
    const caps = (d.capabilities || []).map(c => capShort(c.type));

    entities.push({
      id: `yandex_device_${d.id}`,
      name: d.name,
      room_name: roomName,
      provider: 'yandex',
      is_group: 0,
      native_id: d.id,
      type: d.type || null,
      capabilities: JSON.stringify(caps),
      target_ids: JSON.stringify([d.id]),
      provider_data: JSON.stringify(yandexSnapshot({...d,groups:(data.groups||[]).filter(g=>yandexMemberIds(g).includes(d.id)).map(g=>g.id)})),
    });
  }

  return entities;
}

export const getSmartHomeSettings = (userId: number, provider?: string): SmartHomeSettingsDto[] => {
  if (provider) {
    const row = db.prepare(`SELECT * FROM smart_home_settings WHERE user_id = ? AND provider = ?`)
      .get(userId, provider) as SmartHomeSettingsRow | undefined;
    if (!row) return [];
    return [{ provider: row.provider, has_token: !!row.token_enc, synced_at: row.synced_at ?? null }];
  }
  const rows = db.prepare(`SELECT * FROM smart_home_settings WHERE user_id = ?`)
    .all(userId) as SmartHomeSettingsRow[];
  return rows.map(r => ({ provider: r.provider, has_token: !!r.token_enc, synced_at: r.synced_at ?? null }));
};

export const getYandexToken = (userId: number): string | null => {
  const row = db.prepare(`SELECT token_enc FROM smart_home_settings WHERE user_id = ? AND provider = 'yandex'`)
    .get(userId) as SmartHomeSettingsRow | undefined;
  if (!row?.token_enc) return null;
  try {
    return decrypt(row.token_enc);
  } catch {
    return null;
  }
};

export const setSmartHomeToken = (userId: number, token: string): void => {
  const enc = encrypt(token);
  db.prepare(`
    INSERT INTO smart_home_settings (user_id, provider, token_enc, synced_at)
    VALUES (?, 'yandex', ?, NULL)
    ON CONFLICT (user_id, provider) DO UPDATE SET token_enc = excluded.token_enc, synced_at = NULL
  `).run(userId, enc);
};

export const deleteSmartHomeToken = (userId: number): void => {
  db.prepare(`DELETE FROM smart_home_settings WHERE user_id = ? AND provider = 'yandex'`).run(userId);
  db.prepare(`DELETE FROM smart_devices WHERE user_id = ? AND provider = 'yandex'`).run(userId);
};

// ── Zigbee (MQTT) settings ──────────────────────────────────────────────────

export const getZigbeeBrokerUrl = (userId: number): string | null => {
  const row = db.prepare(`SELECT token_enc FROM smart_home_settings WHERE user_id = ? AND provider = 'zigbee'`)
    .get(userId) as SmartHomeSettingsRow | undefined;
  if (!row?.token_enc) return null;
  try {
    return decrypt(row.token_enc);
  } catch {
    return null;
  }
};

export const setZigbeeToken = (userId: number, brokerUrl: string): void => {
  const enc = encrypt(brokerUrl);
  db.prepare(`
    INSERT INTO smart_home_settings (user_id, provider, token_enc, synced_at)
    VALUES (?, 'zigbee', ?, NULL)
    ON CONFLICT (user_id, provider) DO UPDATE SET token_enc = excluded.token_enc, synced_at = NULL
  `).run(userId, enc);
};

export const deleteZigbeeToken = (userId: number): void => {
  db.prepare(`DELETE FROM smart_home_settings WHERE user_id = ? AND provider = 'zigbee'`).run(userId);
  db.prepare(`DELETE FROM smart_devices WHERE user_id = ? AND provider = 'zigbee'`).run(userId);
};

// ── Sync from Zigbee2MQTT ───────────────────────────────────────────────────

export const syncZigbeeDevices = async (userId: number): Promise<{ synced: number }> => {
  const brokerUrl = getZigbeeBrokerUrl(userId);
  if (!brokerUrl) throw new Error('no_broker');

  const [devices, groups] = await Promise.all([
    discoverZigbeeDevices(brokerUrl),
    discoverZigbeeGroups(brokerUrl),
  ]);

  const allParsed = [...groups, ...devices]; // группы первыми

  const tx = db.transaction(() => {
    db.prepare(`DELETE FROM smart_devices WHERE user_id = ? AND provider = 'zigbee'`).run(userId);
    const now = getNowUnix();
    const insert = db.prepare(`
      INSERT INTO smart_devices (id, user_id, name, room_name, provider, is_group, native_id, type, capabilities, target_ids, writable_properties, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const d of allParsed) {
      insert.run(d.id, userId, d.name, d.room_name, d.provider, d.is_group, d.native_id, d.type, d.capabilities, d.target_ids, d.writable_properties, now);
    }
    db.prepare(`UPDATE smart_home_settings SET synced_at = ? WHERE user_id = ? AND provider = 'zigbee'`)
      .run(now, userId);
  });
  tx();

  return { synced: allParsed.length };
};
// ── Device CRUD ─────────────────────────────────────────────────────────────

const storedYandex = (row: SmartDeviceRow): YandexEntity | null => {
  try {
    const data = JSON.parse(row.provider_data || '{}');
    return data.id === row.native_id && Array.isArray(data.capabilities) ? data : null;
  } catch {
    return null;
  }
};
const yandexDto = (
  row: SmartDeviceRow,
): Pick<
  SmartDeviceDto,
  'capability_details' | 'properties' | 'commands' | 'state' | 'observed_at' | 'members'
> & { groups?: string[] } => {
  const data = storedYandex(row);
  if (!data) return {};
  return {
    capability_details: data.capabilities,
    properties: data.properties ?? [],
    commands: yandexCommands(data.capabilities),
    state: data.state,
    observed_at: data.observed_at,
    ...(row.is_group
      ? { members: yandexMemberIds(data).map((id) => 'yandex_device_' + id) }
      : { groups: (data.groups ?? []).map((id) => 'yandex_group_' + id) }),
  };
};
const rowToDto = (row: SmartDeviceRow): SmartDeviceDto => ({
  id: row.id,
  name: row.name,
  room_name: row.room_name,
  provider: row.provider,
  is_group: row.is_group === 1,
  type: row.type,
  capabilities: JSON.parse(row.capabilities || '[]'),
  ...(row.provider === 'yandex' ? yandexDto(row) : {}),
});

export const listSmartDevices = (userId: number): SmartDeviceDto[] => {
  const rows = db
    .prepare(`SELECT * FROM smart_devices WHERE user_id = ? ORDER BY name COLLATE NOCASE`)
    .all(userId) as SmartDeviceRow[];
  return rows.map(rowToDto);
};

/** Compact JSON for AI tool response (get_smart_devices) */
export const listSmartDevicesForAi = async (userId: number, deviceId?: string): Promise<string> => {
  if (deviceId !== undefined) {
    if (typeof deviceId !== 'string' || !deviceId.trim())
      return JSON.stringify({
        status: 'error',
        error: { code: 'device_id_required', message: 'Use an exact ID from get_smart_devices.' },
      });
    const row = findDeviceById(userId, deviceId.trim());
    if (!row)
      return JSON.stringify({
        status: 'error',
        error: {
          code: 'device_not_found',
          message: 'Call get_smart_devices without device_id to discover devices.',
        },
      });
    if (row.provider === 'yandex') {
      try {
        await refreshYandexDevice(userId, row);
        const current = findDeviceById(userId, row.id);
        return JSON.stringify({ status: 'success', device: deviceForAi(current), stale: false });
      } catch (error) {
        return JSON.stringify({
          status: 'error',
          error: yandexErrorDetails(error),
          device: deviceForAi(row),
          stale: true,
        });
      }
    }
    return JSON.stringify({
      status: 'success',
      device: deviceForAi(row),
      note: 'Zigbee state reading is not implemented; these are catalog descriptors.',
    });
  }
  let refresh: unknown = { status: 'not_configured' },
    stale = true;
  if (getYandexToken(userId)) {
    try {
      await syncSmartHomeDevices(userId, 'yandex');
      refresh = { status: 'success' };
      stale = false;
    } catch (error) {
      refresh = { status: 'error', error: yandexErrorDetails(error) };
    }
  }
  const rows = db
    .prepare('SELECT * FROM smart_devices WHERE user_id = ? ORDER BY name COLLATE NOCASE')
    .all(userId) as SmartDeviceRow[];
  return JSON.stringify({
    devices: rows.map((row) => ({
      ...deviceForAi(row),
      ...(row.provider === 'yandex' ? { stale } : {}),
    })),
    yandex_refresh: refresh,
  });
};
const deviceForAi = (row: SmartDeviceRow) => {
  if (row.provider === 'yandex') {
    const { capability_details, ...dto } = yandexDto(row);
    return {
      id: row.id,
      name: row.name,
      room: row.room_name,
      provider: row.provider,
      is_group: !!row.is_group,
      type: row.type,
      ...dto,
      capabilities: capability_details ?? [],
      ...(storedYandex(row) ? {} : { descriptor_status: 'refresh_required' }),
    };
  }
  return {
    id: row.id,
    name: row.name,
    room: row.room_name,
    provider: row.provider,
    is_group: !!row.is_group,
    type: row.type,
    capabilities: JSON.parse(row.capabilities || '[]'),
    writable_properties: JSON.parse(row.writable_properties || '[]'),
  };
};

// ── Sync dispatcher ──────────────────────────────────────────────────────────

export const syncSmartHomeDevices = async (userId: number, provider: string = 'yandex'): Promise<{ synced: number }> => {
  if (provider === 'zigbee') {
    return syncZigbeeDevices(userId);
  }

  // ── Yandex sync ──
  const token = getYandexToken(userId);
  if (!token) throw new Error('no_token');

  const data=await requestYandex(token,'user/info') as YandexInfoResponse;
  if(!Array.isArray(data.devices)||!Array.isArray(data.groups)||!Array.isArray(data.rooms))
    throw new YandexHomeError('invalid_catalog','Yandex returned an incomplete device catalog.');
  if(getYandexToken(userId)!==token)throw new YandexHomeError('credentials_changed','Yandex credentials changed during discovery.');
  const parsed = parseYandexData(userId, data);

  const tx = db.transaction(() => {
    db.prepare(`DELETE FROM smart_devices WHERE user_id = ? AND provider = 'yandex'`).run(userId);
    const now = getNowUnix();
    const insert = db.prepare(`
      INSERT INTO smart_devices (id, user_id, name, room_name, provider, is_group, native_id, type, capabilities, target_ids, provider_data, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const d of parsed) {
      insert.run(d.id, userId, d.name, d.room_name, d.provider, d.is_group, d.native_id, d.type, d.capabilities, d.target_ids, d.provider_data, now);
    }
    db.prepare(`UPDATE smart_home_settings SET synced_at = ? WHERE user_id = ? AND provider = 'yandex'`)
      .run(now, userId);
  });
  tx();

  return { synced: parsed.length };
};
// ── Control ─────────────────────────────────────────────────────────────────

const findDeviceById = (userId: number, deviceId: string): SmartDeviceRow | null => {
  return (db.prepare(`SELECT * FROM smart_devices WHERE user_id = ? AND id = ?`)
    .get(userId, deviceId) as SmartDeviceRow | undefined) || null;
};

export const runSmartHomeControl = async (userId: number, args: SmartHomeArgs): Promise<string> => {
  const deviceId = (args.device_id || '').trim();
  if (!deviceId) return 'Tool error: device_id not provided. Call get_smart_devices first.';

  const device = findDeviceById(userId, deviceId);
  if (!device) return `Error: device with id "${deviceId}" not found. Run sync in settings.`;

  if(device.provider==='yandex')return runYandexControl(userId,device,args);

  const action = args.action;
  if (!action || !['on', 'off', 'set_color', 'set_brightness', 'set_property'].includes(action)) {
    return 'Tool error: unknown action.';
  }

  if (action === 'set_property' && device.provider !== 'zigbee') {
    return 'Tool error: set_property is available only for Zigbee devices.';
  }

  // ── Zigbee: MQTT publish ──
  if (device.provider === 'zigbee') {
    const brokerUrl = getZigbeeBrokerUrl(userId);
    if (!brokerUrl) return 'Error: Zigbee MQTT broker not configured. Add it in settings.';

    const targetIds: string[] = JSON.parse(device.target_ids);
    const friendlyName = targetIds[0]; // zigbee uses friendly_name for MQTT topic
    if (!friendlyName) return 'Error: device has no MQTT address.';

    if (action === 'set_property') {
      const property = `${args.property || ''}`.trim();
      if (!property) return 'Tool error: property is required for set_property.';
      if (args.value === undefined) return 'Tool error: value is required for set_property.';

      let writableProperties: ZigbeeWritableProperty[] = [];
      try {
        const parsed = JSON.parse(device.writable_properties || '[]');
        if (Array.isArray(parsed)) writableProperties = parsed;
      } catch {
        writableProperties = [];
      }

      const candidates = writableProperties.filter(item => item.property === property);
      if (!candidates.length) {
        return `Tool error: Zigbee property "${property}" is not writable for this device. Run sync in settings and call get_smart_devices again.`;
      }

      let validatedValue: unknown;
      const validationErrors: string[] = [];
      for (const candidate of candidates) {
        const validation = validateZigbeePropertyValue(candidate, args.value);
        if (validation.ok) {
          validatedValue = validation.value;
          break;
        }
        if (validation.ok === false) validationErrors.push(validation.error);
      }

      if (validatedValue === undefined) {
        return `Tool error: invalid value for Zigbee property "${property}": ${validationErrors.join(' | ') || 'validation_failed'}.`;
      }

      const result = await publishZigbeeProperty(brokerUrl, friendlyName, property, validatedValue);
      if (!result.ok) return `MQTT error: ${result.error}`;
      return `Success: "${device.name}" → ${property} set to ${JSON.stringify(validatedValue)}.`;
    }

    const result = await publishZigbeeCommand(brokerUrl, friendlyName, action, {
      color: args.color,
      brightness: args.brightness,
    });

    if (!result.ok) return `MQTT error: ${result.error}`;

    const actionText = action === 'on'
      ? 'turned on'
      : action === 'off'
        ? 'turned off'
        : action === 'set_color'
          ? `color changed to ${args.color}`
          : `brightness set to ${args.brightness}%`;
    return `Success: "${device.name}" → ${actionText}.`;
  }

  return 'Tool error: unsupported smart home provider.';
};

async function refreshYandexDevice(
  userId: number,
  row: SmartDeviceRow,
  token = getYandexToken(userId),
): Promise<YandexEntity> {
  if (!token) throw new YandexHomeError('no_token', 'Yandex token is not configured.');
  const data = (await requestYandex(
    token,
    (row.is_group ? 'groups/' : 'devices/') + encodeURIComponent(row.native_id),
  )) as YandexEntity;
  if (
    data.id !== row.native_id ||
    !Array.isArray(data.capabilities) ||
    (row.is_group && !Array.isArray(data.devices))
  )
    throw new YandexHomeError(
      'invalid_device_response',
      'Yandex returned incomplete or mismatched device data.',
    );
  if (getYandexToken(userId) !== token)
    throw new YandexHomeError(
      'credentials_changed',
      'Yandex credentials changed during the request.',
    );
  const snapshot = yandexSnapshot(data);
  db.prepare(
    'UPDATE smart_devices SET provider_data = ?, capabilities = ?, target_ids = ? WHERE user_id = ? AND id = ?',
  ).run(
    JSON.stringify(snapshot),
    JSON.stringify(snapshot.capabilities.map((cap) => capShort(cap.type))),
    JSON.stringify(row.is_group ? yandexMemberIds(snapshot) : [snapshot.id]),
    userId,
    row.id,
  );
  return snapshot;
}

async function runYandexControl(
  userId: number,
  device: SmartDeviceRow,
  args: SmartHomeArgs,
): Promise<string> {
  const target = { id: device.id, name: device.name, is_group: !!device.is_group };
  let entity: YandexEntity;
  try {
    const token = getYandexToken(userId);
    entity = await refreshYandexDevice(userId, device, token);
    if (entity.state === 'offline')
      throw new YandexHomeError('device_offline', 'Yandex reports this device or group offline.');
    const caps = entity.capabilities;
    let input: Parameters<typeof buildYandexAction>[1];
    if (args.action === 'on' || args.action === 'off')
      input = { capability: 'on_off', instance: 'on', value: args.action === 'on' };
    else if (args.action === 'set_brightness')
      input = { capability: 'range', instance: 'brightness', value: args.brightness };
    else if (args.action === 'set_color') {
      const hsv = typeof args.color === 'string' ? parseColorToHsv(args.color) : null;
      if (!hsv)
        throw new YandexHomeError('invalid_value', 'Use a supported color name or #RRGGBB.');
      const model = caps.find((cap) => yandexCapabilityName(cap.type) === 'color_setting')
        ?.parameters?.color_model;
      if (model === 'rgb') {
        const normalized = COLOR_NAME_TO_HEX[args.color.trim().toLowerCase()] ?? args.color;
        input = {
          capability: 'color_setting',
          instance: 'rgb',
          value: parseInt(normalized.replace('#', '').replace(/\s/g, ''), 16),
        };
      } else input = { capability: 'color_setting', instance: 'hsv', value: hsv };
    } else if (args.action === 'set_capability')
      input = {
        capability: args.capability,
        instance: args.instance,
        value: args.value,
        relative: args.relative,
      };
    else
      throw new YandexHomeError(
        'unsupported_action',
        'For Yandex use set_capability with a capability, instance and value from commands.',
      );
    const action = buildYandexAction(caps, input),
      targets = device.is_group ? yandexMemberIds(entity) : [device.native_id];
    if (!targets.length)
      throw new YandexHomeError('empty_group', 'This group has no target devices.');
    const result = await requestYandex(
      token,
      device.is_group
        ? 'groups/' + encodeURIComponent(device.native_id) + '/actions'
        : 'devices/actions',
      device.is_group
        ? { actions: [action] }
        : { devices: [{ id: device.native_id, actions: [action] }] },
    );
    const summary = yandexActionResults(result, targets, [action]);
    const output: Record<string, unknown> = {
      ...summary,
      provider: 'yandex',
      device: target,
      requested_actions: [action],
      confirmation: 'provider_action_result',
    };
    if (summary.status === 'success' || summary.status === 'partial') {
      try {
        output.state_after = await refreshYandexDevice(userId, device, token);
      } catch (error) {
        output.observation_error = yandexErrorDetails(error);
      }
    }
    return JSON.stringify(output);
  } catch (error) {
    return JSON.stringify({
      status: 'error',
      provider: 'yandex',
      device: target,
      error: yandexErrorDetails(error),
      ...(entity ? { available_commands: yandexCommands(entity.capabilities) } : {}),
    });
  }
}
