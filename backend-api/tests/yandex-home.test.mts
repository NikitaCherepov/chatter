import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-yandex-'));
process.env.API_DB_PATH = path.join(directory, 'test.sqlite');
process.env.ENCRYPTION_KEY = 'yandex-home-test-encryption-key';
const originalFetch = globalThis.fetch;
const { db } = await import('../src/db.js');
// Reproduce a pre-migration installation, including an already-synced device.
db.exec(`CREATE TABLE smart_devices (
id TEXT NOT NULL,user_id INTEGER NOT NULL,name TEXT NOT NULL,room_name TEXT,provider TEXT NOT NULL,
is_group INTEGER NOT NULL DEFAULT 0,native_id TEXT NOT NULL,type TEXT,capabilities TEXT NOT NULL DEFAULT '[]',
target_ids TEXT NOT NULL DEFAULT '[]',created_at INTEGER NOT NULL,PRIMARY KEY(user_id,id));`);
db.prepare(
  `INSERT INTO smart_devices(id,user_id,name,provider,native_id,capabilities,target_ids,created_at)
VALUES('yandex_device_humidifier',81,'Legacy humidifier','yandex','humidifier','["range"]','["humidifier"]',1)`,
).run();
const home = await import('../src/services/smart-home.js');
const protocol = await import('../src/services/yandex-home.js');
const cap = (type: string, parameters: any = {}, state?: any) => ({
  type: 'devices.capabilities.' + type,
  retrievable: true,
  parameters,
  ...(state === undefined ? {} : { state }),
  last_updated: 123,
});
let humidity = 45,
  offline = false,
  postMode = 'success',
  failCatalog = false,
  rotate = false;
const humidifier = () => ({
  id: 'humidifier',
  name: 'Увлажнитель',
  type: 'devices.types.humidifier',
  room: 'room',
  state: offline ? 'offline' : 'online',
  capabilities: [
    cap('on_off', {}, { instance: 'on', value: true }),
    cap(
      'range',
      { instance: 'humidity', unit: 'unit.percent', range: { min: 30, max: 80, precision: 5 } },
      { instance: 'humidity', value: humidity },
    ),
    cap(
      'mode',
      { instance: 'fan_speed', modes: [{ value: 'low' }, { value: 'medium' }, { value: 'high' }] },
      { instance: 'fan_speed', value: 'low' },
    ),
    cap('toggle', { instance: 'backlight' }, { instance: 'backlight', value: false }),
    cap('toggle', { instance: 'ionization' }, { instance: 'ionization', value: false }),
  ],
  properties: [
    {
      type: 'devices.properties.float',
      retrievable: true,
      parameters: { instance: 'humidity', unit: 'unit.percent' },
      state: { instance: 'humidity', value: 42 },
      last_updated: 124,
    },
  ],
});
const lamps = ['lamp-1', 'lamp-2'].map((id) => ({
  id,
  name: id,
  room: 'room',
  type: 'devices.types.light',
  state: 'online',
  capabilities: [
    cap('on_off'),
    cap('range', { instance: 'brightness', range: { min: 0, max: 100, precision: 1 } }),
    cap('color_setting', {
      color_model: 'rgb',
      temperature_k: { min: 2700, max: 6500 },
      color_scene: { scenes: [{ id: 'reading' }] },
    }),
  ],
}));
const group = () => ({
  id: 'lights',
  name: 'Свет',
  type: 'devices.types.light',
  state: 'split',
  devices: lamps.map((d) => ({ id: d.id, name: d.name })),
  capabilities: [cap('on_off', {}, null)],
});
const requests: { path: string; method: string; body: any }[] = [];
const posts = () => requests.filter((r) => r.method === 'POST');
function response(data: any, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
globalThis.fetch = (async (input: any, init: any = {}) => {
  assert.equal(
    init.headers.Authorization,
    'Bearer test-token',
    'only the current account token is used',
  );
  const url = new URL(String(input)),
    p = url.pathname.replace('/v1.0/', ''),
    method = init.method ?? 'GET',
    body = init.body ? JSON.parse(init.body) : undefined;
  assert.equal(url.host, 'api.iot.yandex.net');
  requests.push({ path: p, method, body });
  if (p === 'user/info')
    return response(
      failCatalog
        ? { status: 'ok', devices: {}, groups: [], rooms: [] }
        : {
            status: 'ok',
            rooms: [{ id: 'room', name: 'Комната' }],
            groups: [{ ...group(), devices: lamps.map((d) => d.id) }],
            devices: [humidifier(), ...lamps],
          },
    );
  if (method === 'GET') {
    if (rotate) {
      rotate = false;
      home.deleteSmartHomeToken(81);
    }
    const data =
      p === 'groups/lights'
        ? group()
        : p === 'devices/humidifier'
          ? humidifier()
          : lamps.find((d) => 'devices/' + d.id === p);
    assert(data, 'unexpected state request ' + p);
    return response({ status: 'ok', request_id: 'read-123', ...data });
  }
  const actions = p === 'groups/lights/actions' ? body.actions : body.devices[0].actions;
  const targets = p === 'groups/lights/actions' ? lamps.map((d) => d.id) : [body.devices[0].id];
  if (postMode === 'empty')
    return response({ status: 'ok', request_id: 'missing-results', devices: [] });
  if (postMode === 'http-error')
    return response(
      { status: 'error', request_id: 'http-123', message: 'Provider unavailable' },
      503,
    );
  if (
    postMode === 'success' &&
    targets[0] === 'humidifier' &&
    actions[0].state.instance === 'humidity'
  )
    humidity = actions[0].state.value;
  return response({
    status: 'ok',
    request_id: 'action-123',
    devices: targets.map((id, index) => ({
      id,
      capabilities: actions.map((action: any) => ({
        type: action.type,
        state: {
          instance: action.state.instance,
          action_result:
            postMode === 'error' || (postMode === 'partial' && index === 1)
              ? {
                  status: 'ERROR',
                  error_code: 'DEVICE_UNREACHABLE',
                  error_message: 'Upstream connection failed',
                }
              : { status: 'DONE' },
        },
      })),
    })),
  });
}) as typeof fetch;
const control = async (args: any, userId = 81) => {
  const raw = await home.runSmartHomeControl(userId, {
    device_id: 'yandex_device_humidifier',
    ...args,
  });
  try {
    return JSON.parse(raw);
  } catch {
    return { status: 'error', error: { message: raw } };
  }
};
try {
  const columns = (db.prepare('PRAGMA table_info(smart_devices)').all() as any[]).map(
    (c) => c.name,
  );
  assert(columns.includes('provider_data') && columns.includes('writable_properties'));
  assert.equal(
    home.listSmartDevices(81)[0].name,
    'Legacy humidifier',
    'migration preserves old rows',
  );
  const relativeCaps = [
    cap('range', {
      instance: 'custom_level',
      random_access: false,
      range: { min: 30, max: 80, precision: 5 },
    }),
  ];
  assert.equal(
    protocol.yandexCommands(relativeCaps)[0].value_schema.minimum,
    undefined,
    'relative-only schemas describe deltas, not absolute bounds',
  );
  assert.equal(
    protocol.buildYandexAction(relativeCaps, {
      capability: 'range',
      instance: 'custom_level',
      relative: true,
      value: '-5',
    }).state.value,
    -5,
  );
  assert.throws(
    () =>
      protocol.buildYandexAction(relativeCaps, {
        capability: 'range',
        instance: 'custom_level',
        value: 50,
      }),
    /relative/,
  );
  const colorCaps = [
    cap('color_setting', {
      color_model: 'hsv',
      temperature_k: { min: 2700, max: 6500 },
      color_scene: { scenes: [{ id: 'reading' }] },
    }),
  ];
  assert.equal(
    protocol.buildYandexAction(colorCaps, {
      capability: 'color_setting',
      instance: 'scene',
      value: 'reading',
    }).state.value,
    'reading',
  );
  assert.throws(
    () =>
      protocol.buildYandexAction(colorCaps, {
        capability: 'color_setting',
        instance: 'scene',
        value: 'party',
      }),
    /advertised/,
  );
  assert.throws(
    () =>
      protocol.buildYandexAction(colorCaps, {
        capability: 'color_setting',
        instance: 'temperature_k',
        value: 7000,
      }),
    /range/,
  );
  assert.throws(
    () =>
      protocol.buildYandexAction(colorCaps, {
        capability: 'color_setting',
        instance: 'hsv',
        value: { h: 120, s: 100, v: 100, extra: true },
      }),
    /field/,
  );
  assert.deepEqual(
    protocol.buildYandexAction(colorCaps, {
      capability: 'color_setting',
      instance: 'hsv',
      value: '{"h":120,"s":100,"v":70}',
    }).state.value,
    { h: 120, s: 100, v: 70 },
  );
  const stream = protocol.buildYandexAction([cap('video_stream', { protocols: ['hls'] })], {
    capability: 'video_stream',
    instance: 'get_stream',
    value: '{"protocols":["hls"]}',
  });
  const streamResult = protocol.yandexActionResults(
    {
      devices: [
        {
          id: 'camera',
          capabilities: [
            {
              type: stream.type,
              state: {
                instance: 'get_stream',
                action_result: { status: 'DONE' },
                value: { stream_url: 'https://fixture.invalid/stream', protocol: 'hls' },
              },
            },
          ],
        },
      ],
    },
    ['camera'],
    [stream],
  );
  assert.equal(
    (streamResult.results[0].value as any).protocol,
    'hls',
    'capability-specific results are preserved',
  );
  home.setSmartHomeToken(81, 'test-token');
  const catalog = JSON.parse(await home.listSmartDevicesForAi(81));
  assert.equal(catalog.yandex_refresh.status, 'success');
  assert.equal(catalog.devices.length, 4, 'group members remain individually addressable');
  const humid = catalog.devices.find((d: any) => d.id === 'yandex_device_humidifier');
  assert.equal(
    humid.properties[0].state.value,
    42,
    'sensor reading remains distinct from target humidity',
  );
  assert.equal(
    humid.capabilities.find((c: any) => c.parameters.instance === 'humidity').state.value,
    45,
  );
  const humidityCommand = humid.commands.find((c: any) => c.instance === 'humidity');
  assert.deepEqual(humidityCommand.value_schema, {
    type: 'number',
    minimum: 30,
    maximum: 80,
    step: 5,
  });
  assert.deepEqual(humid.commands.find((c: any) => c.instance === 'fan_speed').value_schema.enum, [
    'low',
    'medium',
    'high',
  ]);
  assert(
    humid.commands.some((c: any) => c.instance === 'ionization'),
    'a previously unknown device-specific instance is discovered automatically',
  );
  assert.deepEqual(catalog.devices.find((d: any) => d.is_group).members, [
    'yandex_device_lamp-1',
    'yandex_device_lamp-2',
  ]);
  assert.deepEqual(catalog.devices.find((d: any) => d.id === 'yandex_device_lamp-1').groups, [
    'yandex_group_lights',
  ]);

  let result = await control({
    action: 'set_capability',
    capability: 'range',
    instance: 'humidity',
    value: '50',
  });
  assert.equal(result.status, 'success');
  assert.equal(result.request_id, 'action-123');
  assert.deepEqual(
    posts().at(-1).body.devices[0].actions,
    [{ type: 'devices.capabilities.range', state: { instance: 'humidity', value: 50 } }],
    'no brightness substitution or hidden power action',
  );
  assert.equal(result.state_after.properties[0].state.value, 42);
  assert.equal(
    result.state_after.capabilities.find((c: any) => c.parameters.instance === 'humidity').state
      .value,
    50,
  );
  result = JSON.parse(await home.listSmartDevicesForAi(81, 'yandex_device_humidifier'));
  assert.equal(result.stale, false);
  assert.equal(result.device.observed_at > 0, true);
  for (const args of [
    { action: 'set_capability', capability: 'range', instance: 'humidity', value: '90' },
    { action: 'set_capability', capability: 'range', instance: 'humidity', value: '52' },
    { action: 'set_capability', capability: 'range', instance: 'brightness', value: '50' },
    { action: 'set_capability', capability: 'mode', instance: 'fan_speed', value: 'turbo' },
    { action: 'set_brightness', brightness: 50 },
    { action: 'set_property', property: 'humidity', value: '50' },
  ]) {
    const count = posts().length;
    result = await control(args);
    assert.equal(result.status, 'error');
    assert.equal(posts().length, count, 'invalid commands never reach the actuator');
    assert(result.available_commands.length > 0);
  }
  result = await control({
    action: 'set_capability',
    capability: 'mode',
    instance: 'fan_speed',
    value: '"medium"',
  });
  assert.equal(result.status, 'success');
  result = await control({
    action: 'set_capability',
    capability: 'toggle',
    instance: 'ionization',
    value: 'true',
  });
  assert.equal(result.status, 'success');
  result = await control({
    action: 'set_brightness',
    brightness: 0,
    device_id: 'yandex_device_lamp-1',
  });
  assert.equal(result.status, 'success');
  assert.equal(
    posts().at(-1).body.devices[0].actions[0].state.value,
    0,
    'zero brightness is not clamped to 1',
  );
  result = await control({ action: 'set_color', color: 'red', device_id: 'yandex_device_lamp-1' });
  assert.equal(result.status, 'success');
  assert.equal(posts().at(-1).body.devices[0].actions[0].state.instance, 'rgb');
  result = await control({ action: 'off' });
  assert.equal(result.status, 'success', 'legacy scheduled power actions remain valid');
  postMode = 'error';
  result = await control({ action: 'on' });
  assert.equal(result.status, 'error');
  assert.equal(result.results[0].error_code, 'DEVICE_UNREACHABLE');
  assert.equal(result.results[0].error_message, 'Upstream connection failed');
  postMode = 'empty';
  result = await control({ action: 'on' });
  assert.equal(result.status, 'unconfirmed');
  assert.equal(result.results[0].status, 'UNCONFIRMED');
  postMode = 'http-error';
  result = await control({ action: 'on' });
  assert.equal(result.status, 'error');
  assert.equal(result.error.http_status, 503);
  assert.equal(result.error.request_id, 'http-123');
  postMode = 'partial';
  result = await control({ device_id: 'yandex_group_lights', action: 'off' });
  assert.equal(result.status, 'partial');
  assert.equal(posts().at(-1).path, 'groups/lights/actions');
  assert.equal(result.results.length, 2);
  assert.equal(
    result.state_after.capabilities[0].state,
    null,
    'mixed group state is never guessed',
  );
  postMode = 'success';
  result = await control({ device_id: 'yandex_group_lights', action: 'on' });
  assert.equal(result.status, 'success');
  const count = posts().length;
  offline = true;
  result = await control({ action: 'on' });
  assert.equal(result.error.code, 'device_offline');
  assert.equal(posts().length, count);
  offline = false;
  const requestCount = requests.length;
  result = await control({ action: 'on' }, 82);
  assert.match(JSON.stringify(result), /not found/);
  assert.equal(requests.length, requestCount, 'other accounts cannot read/control these IDs');
  failCatalog = true;
  const cached = JSON.parse(await home.listSmartDevicesForAi(81));
  assert.equal(cached.yandex_refresh.status, 'error');
  assert.equal(cached.devices.length, 4, 'a malformed catalog does not erase the existing library');
  assert(cached.devices.every((d: any) => d.stale));
  failCatalog = false;
  rotate = true;
  result = await control({ action: 'on' });
  assert.equal(result.error.code, 'credentials_changed');
  assert.equal(posts().length, count, 'revoked credentials stop the pending control before POST');
  console.log(
    'PASS: real SQLite migration/discovery/state, dynamic humidity/modes/toggles/color, range/step checks, individual/group control, exact errors, missing-result rejection, account isolation and credential revocation; no real network',
  );
} finally {
  globalThis.fetch = originalFetch;
  db.close();
  assert(path.resolve(directory).startsWith(path.resolve(os.tmpdir()) + path.sep));
  fs.rmSync(directory, { recursive: true, force: true });
}
