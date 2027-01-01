export { DEVICE_SCOPE } from '../../main/storage-identity';

// Request guards also run on streamed chunks. Avoid repeatedly parsing a full
// profile (including memory and prompts) while its serialized value is unchanged.
const cached = new Map<string, { raw: string | null; value: any }>();
function stored(key: string) {
  try {
    const raw = localStorage.getItem(key);
    const previous = cached.get(key);
    if (previous && previous.raw === raw) return previous.value;
    const value = raw && JSON.parse(raw);
    cached.set(key, { raw, value });
    return value;
  } catch { return null; }
}

// The authenticated profile supplies the persistent database ID. Older servers
// retain their address namespace until they advertise one.
export function instanceKey(connection = stored('chatter_server_connection'), id = stored('chatter_user')?.instance_id): string {
  if (typeof id === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)) {
    return (connection?.local ? 'local:' : 'server:') + id.toLowerCase();
  }
  return connection?.apiBase || import.meta.env?.VITE_API_BASE_URL || 'http://127.0.0.1:3050';
}

export function accountScope(userId: number | null = stored('chatter_user')?.id ?? null, instance = instanceKey()): string {
  return JSON.stringify([instance, userId]);
}
