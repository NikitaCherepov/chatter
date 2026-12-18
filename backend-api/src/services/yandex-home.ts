/** Yandex's published capability protocol; device instances/limits come from discovery. */
export type YandexFeature = {
  type: string;
  retrievable?: boolean;
  reportable?: boolean;
  parameters?: Record<string, any>;
  state?: { instance: string; value?: unknown; [key: string]: unknown } | null;
  last_updated?: number;
};
export type YandexEntity = {
  id: string;
  name?: string;
  type?: string;
  room?: string;
  state?: string;
  capabilities?: YandexFeature[];
  properties?: YandexFeature[];
  devices?: Array<string | { id: string; name?: string; type?: string }>;
  groups?: string[];
  observed_at?: number;
};
type ValueSchema = {
  type: 'number' | 'integer' | 'boolean' | 'string' | 'object' | 'array';
  enum?: unknown[];
  minimum?: number;
  maximum?: number;
  step?: number;
  properties?: Record<string, ValueSchema>;
  items?: ValueSchema;
  minItems?: number;
};
export type YandexCommand = {
  capability: string;
  instance: string;
  value_schema: ValueSchema;
  relative_only?: boolean;
  unit?: string;
};
export type YandexAction = {
  type: string;
  state: { instance: string; value: unknown; relative?: boolean };
};
const prefix = 'devices.capabilities.';
export const yandexCapabilityName = (type: string) =>
  type.startsWith(prefix) ? type.slice(prefix.length) : type;
const members = (entity: YandexEntity) =>
  (entity.devices ?? []).map((item) => (typeof item === 'string' ? item : item.id));
export const yandexMemberIds = (entity: YandexEntity) => [
  ...new Set(members(entity).filter((id) => typeof id === 'string' && id.length > 0)),
];

export class YandexHomeError extends Error {
  constructor(
    public code: string,
    message: string,
    public request_id?: string,
    public http_status?: number,
  ) {
    super(message);
  }
}
export const yandexErrorDetails = (error: unknown) =>
  error instanceof YandexHomeError
    ? {
        code: error.code,
        message: error.message,
        request_id: error.request_id,
        http_status: error.http_status,
      }
    : {
        code: 'yandex_request_failed',
        message: error instanceof Error ? error.message : String(error),
      };

/** Fixed provider host and owned IDs only; never retry a physical command automatically. */
export async function requestYandex(token: string, path: string, body?: unknown): Promise<any> {
  const response = await fetch('https://api.iot.yandex.net/v1.0/' + path, {
    method: body === undefined ? 'GET' : 'POST',
    signal: AbortSignal.timeout(15_000),
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    throw new YandexHomeError(
      'invalid_response',
      'Yandex returned a non-JSON response.',
      undefined,
      response.status,
    );
  }
  if (!response.ok || data?.status !== 'ok')
    throw new YandexHomeError(
      typeof data?.code === 'string' ? data.code : `yandex_http_${response.status}`,
      typeof data?.message === 'string' ? data.message : 'Yandex did not confirm the request.',
      data?.request_id,
      response.status,
    );
  return data;
}

/** Store only device data, never OAuth credentials or undocumented provider custom_data. */
export function yandexSnapshot(entity: YandexEntity): YandexEntity {
  const features = (items: YandexFeature[] | undefined) =>
    (items ?? [])
      .filter((item) => typeof item?.type === 'string')
      .map((item) => ({
        type: item.type,
        retrievable: item.retrievable,
        reportable: item.reportable,
        parameters: item.parameters,
        state: item.state,
        last_updated: item.last_updated,
      }));
  return {
    id: entity.id,
    name: entity.name,
    type: entity.type,
    room: entity.room,
    state: entity.state,
    capabilities: features(entity.capabilities),
    properties: features(entity.properties),
    ...(entity.devices ? { devices: yandexMemberIds(entity) } : {}),
    groups: entity.groups,
    observed_at: Math.floor(Date.now() / 1000),
  };
}

export function yandexCommands(capabilities: YandexFeature[]): YandexCommand[] {
  return capabilities.flatMap((cap) => {
    const type = yandexCapabilityName(cap.type),
      p = cap.parameters ?? {};
    const command = (instance: string, value_schema: ValueSchema): YandexCommand => ({
      capability: type,
      instance,
      value_schema,
    });
    if (type === 'on_off') return [command('on', { type: 'boolean' })];
    if (type === 'toggle' && typeof p.instance === 'string')
      return [command(p.instance, { type: 'boolean' })];
    if (type === 'mode' && typeof p.instance === 'string' && Array.isArray(p.modes))
      return [command(p.instance, { type: 'string', enum: p.modes.map((m) => m.value) })];
    if (type === 'range' && typeof p.instance === 'string')
      return [
        {
          ...command(p.instance, {
            type: 'number',
            ...(p.random_access === false ? {} : { minimum: p.range?.min, maximum: p.range?.max }),
            step: p.range?.precision,
          }),
          unit: p.unit,
          relative_only: p.random_access === false,
        },
      ];
    if (type === 'video_stream' && Array.isArray(p.protocols))
      return [
        command('get_stream', {
          type: 'object',
          properties: {
            protocols: { type: 'array', minItems: 1, items: { type: 'string', enum: p.protocols } },
          },
        }),
      ];
    if (type !== 'color_setting') return [];
    const result: YandexCommand[] = [];
    if (p.color_model === 'rgb')
      result.push(command('rgb', { type: 'integer', minimum: 0, maximum: 16777215 }));
    if (p.color_model === 'hsv')
      result.push(
        command('hsv', {
          type: 'object',
          properties: {
            h: { type: 'number', minimum: 0, maximum: 360 },
            s: { type: 'number', minimum: 0, maximum: 100 },
            v: { type: 'number', minimum: 0, maximum: 100 },
          },
        }),
      );
    if (p.temperature_k)
      result.push(
        command('temperature_k', {
          type: 'integer',
          minimum: p.temperature_k.min ?? 2000,
          maximum: p.temperature_k.max ?? 9000,
        }),
      );
    if (Array.isArray(p.color_scene?.scenes))
      result.push(
        command('scene', { type: 'string', enum: p.color_scene.scenes.map((s) => s.id) }),
      );
    return result;
  });
}

function valueError(value: unknown, schema: ValueSchema, relative = false): string | null {
  if (schema.type === 'number' || schema.type === 'integer') {
    if (
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      (schema.type === 'integer' && !Number.isInteger(value))
    )
      return 'Expected a finite ' + schema.type + '.';
    if (
      !relative &&
      ((schema.minimum !== undefined && value < schema.minimum) ||
        (schema.maximum !== undefined && value > schema.maximum))
    )
      return 'Value is outside the advertised range.';
    if (schema.step > 0) {
      const step = (value - (relative ? 0 : (schema.minimum ?? 0))) / schema.step;
      if (Math.abs(step - Math.round(step)) > 1e-7)
        return 'Value does not match the advertised step.';
    }
  } else if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return 'Expected an object.';
    if (Object.keys(value).some((key) => !Object.hasOwn(schema.properties, key)))
      return 'Unknown object field.';
    for (const [key, spec] of Object.entries(schema.properties)) {
      const error = valueError(value[key], spec);
      if (error) return `${key}: ${error}`;
    }
  } else if (schema.type === 'array') {
    if (!Array.isArray(value) || value.length < (schema.minItems ?? 0))
      return 'Expected a non-empty array.';
    for (const item of value) {
      const error = valueError(item, schema.items);
      if (error) return error;
    }
  } else if (typeof value !== schema.type) return `Expected ${schema.type}.`;
  if (schema.enum && !schema.enum.includes(value))
    return 'Value is not one of the advertised choices.';
  return null;
}

export function buildYandexAction(
  capabilities: YandexFeature[],
  input: {
    capability?: string;
    instance?: string;
    value?: unknown;
    relative?: boolean;
  },
): YandexAction {
  const capability = yandexCapabilityName(input.capability ?? '');
  const choices = yandexCommands(capabilities).filter(
    (item) => item.capability === capability && item.instance === input.instance,
  );
  if (choices.length !== 1)
    throw new YandexHomeError(
      'unsupported_capability',
      "Choose an exact capability and instance from this device's commands.",
    );
  const command = choices[0];
  if (input.relative !== undefined && typeof input.relative !== 'boolean')
    throw new YandexHomeError('invalid_value', 'relative must be a boolean.');
  if (input.relative && capability !== 'range')
    throw new YandexHomeError(
      'invalid_value',
      'Relative changes are available only for range capabilities.',
    );
  if (command.relative_only && input.relative !== true)
    throw new YandexHomeError('relative_only', 'This function accepts relative changes only.');
  let value = input.value;
  if (
    typeof value === 'string' &&
    (command.value_schema.type !== 'string' || value.trim().startsWith('"'))
  ) {
    try {
      value = JSON.parse(value);
    } catch {
      /* Validation below reports the expected value shape. */
    }
  }
  const error = valueError(value, command.value_schema, input.relative === true);
  if (error) throw new YandexHomeError('invalid_value', error);
  return {
    type: prefix + capability,
    state: {
      instance: command.instance,
      value,
      ...(capability === 'range' && input.relative !== undefined
        ? { relative: input.relative }
        : {}),
    },
  };
}

/** Match every requested target/capability. Missing results are never a success. */
export function yandexActionResults(data: any, targets: string[], actions: YandexAction[]) {
  const results = [...new Set(targets)].flatMap((id) =>
    actions.map((action) => {
      const device = Array.isArray(data.devices)
        ? data.devices.find((d) => d?.id === id)
        : undefined;
      const matches = Array.isArray(device?.capabilities)
        ? device.capabilities.filter(
            (c) => c?.type === action.type && c?.state?.instance === action.state.instance,
          )
        : [];
      const state = matches.length === 1 ? matches[0].state : undefined;
      const outcome = state?.action_result;
      const status =
        outcome?.status === 'DONE'
          ? 'DONE'
          : outcome?.status === 'ERROR' || device?.error_code
            ? 'ERROR'
            : 'UNCONFIRMED';
      return {
        device_id: 'yandex_device_' + id,
        capability: yandexCapabilityName(action.type),
        instance: action.state.instance,
        status,
        ...(outcome?.error_code || device?.error_code
          ? { error_code: outcome?.error_code ?? device.error_code }
          : {}),
        ...(outcome?.error_message || device?.error_message
          ? { error_message: outcome?.error_message ?? device.error_message }
          : {}),
        ...(state && Object.hasOwn(state, 'value') ? { value: state.value } : {}),
      };
    }),
  );
  const done = results.filter((r) => r.status === 'DONE').length,
    failed = results.filter((r) => r.status === 'ERROR').length;
  return {
    status:
      results.length > 0 && done === results.length
        ? 'success'
        : done > 0
          ? 'partial'
          : failed > 0
            ? 'error'
            : 'unconfirmed',
    request_id: data.request_id,
    results,
  };
}
