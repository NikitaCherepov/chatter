import type { ScreenState, ScreenView } from '../../main/effect-desktop';
import { visibleParts, windowPlane } from './window-attachment';

export type ControlRow = { windowId: number; id: number; role: string; rect: ScreenView['rect'] };
type Sample = { size: string; due: number; rows: ControlRow[] };
type Client = { token: string; port: MessagePort; samples: Sample[]; targeted: boolean; sent?: ControlRow[][] };

let sequence = -3_000_000_000;
const clients = new Map<string, Client>();
const cache = new Map<number, Sample>();
// Minimized windows retain identity only, never stale geometry.
const identities = new Map<number, Map<string, number>>();
let session: string | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let busy = false;

function publish(client: Client) {
  const rows = client.samples.map(s => s.rows);
  if (client.sent?.length === rows.length && rows.every((r, i) => client.sent![i] === r)) return;
  client.sent = rows;
  client.port.postMessage({ externalControls: rows.flat() });
}

// A single queue across controllers. Never launch a scan from the frame loop.
function schedule() {
  clearTimeout(timer);
  if (busy || !cache.size) return;
  const [id, sample] = [...cache].sort((a, b) => a[1].due - b[1].due)[0];
  timer = setTimeout(async () => {
    const owner = [...clients].find(([, c]) => c.samples.includes(sample));
    if (!owner) return;
    const started = Date.now();
    busy = true;
    try {
      const items = await window.electronAPI.externalControls(owner[1].token, owner[0], id).catch(() => undefined);
      if (cache.get(id) !== sample || clients.get(owner[0]) !== owner[1]) return;
      // A moving window invalidates an in-flight UIA snapshot. Retain the last
      // local positions while Win32 is translating the same frame.
      if (items === null) {
        sample.due = Date.now() + 400;
        return;
      }
      const keys = new Map<string, number>();
      const rows = (items ?? []).map(({ key, role, ...rect }) => {
        const uid = identities.get(id)?.get(key) ?? --sequence;
        keys.set(key, uid);
        return { id: uid, windowId: id, role, rect };
      });
      if (items) identities.set(id, keys);
      const changed = JSON.stringify(rows) !== JSON.stringify(sample.rows);
      // Favor an explicitly visited window. Back off costly providers even
      // when the extension keeps requesting the same window.
      const targeted = [...clients.values()].some(c => c.targeted && c.samples.includes(sample));
      const interval = !items ? 2000 : targeted ? 450 : changed ? 600 : 2000;
      sample.due = Date.now() + Math.max(interval, (Date.now() - started) * 4);
      if (changed) {
        sample.rows = rows;
        for (const client of clients.values()) publish(client);
      }
    } finally { busy = false; schedule(); }
  }, Math.max(0, sample.due - Date.now()));
}

export function watchControls(controller: string, port?: MessagePort, state?: ScreenState, request?: true | number[]) {
  const previous = clients.get(controller);
  if (port && request && state?.desktop && state.tracking && state.token) {
    if (session !== state.token) {
      identities.clear();
      session = state.token;
    }
    for (const id of identities.keys()) if (!state.windows.some(w => w.id === id)) identities.delete(id);
    const samples: Sample[] = [];
    for (const w of state.windows) {
      if (w.kind !== 'external' || !w.visible || w.minimized || (request !== true && !request.includes(w.id))) continue;
      const plane = windowPlane(state.windows, w.id);
      if (!plane) continue;
      const parts = visibleParts(w.rect, plane.covers);
      const display = state.displays.find(({ workArea: a }) => parts.some(r =>
        r.x < a.x + a.width && r.y < a.y + a.height && a.x < r.x + r.width && a.y < r.y + r.height));
      if (!display) continue;
      const size = [state.token, w.rect.width, w.rect.height, display.scale].join(':');
      let sample = cache.get(w.id);
      if (sample?.size !== size) {
        sample = { size, due: 0, rows: [] };
        cache.set(w.id, sample);
      }
      samples.push(sample);
      if (samples.length === 3) break;
    }
    const client = previous?.port === port && previous.token === state.token ? previous : { token: state.token, port, samples, targeted: false };
    client.targeted = request !== true;
    if (client === previous && samples.length === client.samples.length && samples.every((s, i) => s === client.samples[i])) return;
    client.samples = samples;
    clients.set(controller, client);
    publish(client);
  } else {
    if (!previous) return;
    previous.port.postMessage({ externalControls: [] });
    clients.delete(controller);
    if (!clients.size) identities.clear();
  }
  for (const [id, sample] of cache) if (![...clients.values()].some(c => c.samples.includes(sample))) cache.delete(id);
  schedule();
}
