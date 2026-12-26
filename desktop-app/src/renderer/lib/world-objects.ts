import type { Anchor } from './native-effect-scene';

type PublicObject = Anchor & {
  surface: number; owner: string; objectId: string; collidable: boolean;
};
type Entry = { anchor: PublicObject; json?: string };
type Owner = { port: MessagePort; objects: Map<string, Entry> };

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;
const coordinate = (n: unknown): n is number => typeof n === 'number' && Math.abs(n) <= 1_000_000;

function propertiesJson(properties: unknown) {
  if (properties === undefined) return undefined;
  if (!record(properties)) return null;
  try {
    // MessagePort also accepts cycles, maps and shared subtrees. Bound expansion
    // while serializing, then forward only the public JSON representation.
    let budget = 16384;
    const json = JSON.stringify(properties, (key, value) => {
      budget -= key.length + (typeof value === 'string' ? value.length : 1);
      if (budget < 0 || !(value === null || typeof value === 'string' || typeof value === 'boolean'
        || Number.isFinite(value) || Array.isArray(value) || record(value))) throw Error('invalid_properties');
      return value;
    });
    return json.length <= 16384 ? json : null;
  } catch { return null; }
}

export class WorldObjects {
  private owners = new Map<string, Owner>();
  private sequence = -2_000_000_000;
  private pending = false;

  connect(port: MessagePort, surface: number) {
    const owner = crypto.randomUUID();
    const objects = new Map<string, Entry>();
    this.owners.set(owner, { port, objects });
    if (!this.pending) this.send(port, owner, this.snapshot());
    return {
      update: (raw: unknown) => {
        if (!this.owners.has(owner) || !record(raw)) return;
        const { id: objectId, bounds, properties, collidable = true } = raw;
        if (typeof objectId !== 'string' || !objectId.trim() || objectId.length > 80) return;
        if (raw.remove === true) {
          if (objects.delete(objectId)) this.schedule();
          return;
        }
        const previous = objects.get(objectId);
        if ((!previous && objects.size >= 64) || !record(bounds) || typeof collidable !== 'boolean') return;
        const { x, y, width, height } = bounds;
        if (!coordinate(x) || !coordinate(y) || !coordinate(width) || !coordinate(height) || width <= 0 || height <= 0) return;
        const json = propertiesJson(properties);
        if (json === null) return;
        const last = previous?.anchor.rect;
        if (previous && last && last.x === x && last.y === y && last.width === width && last.height === height
          && previous.json === json && previous.anchor.collidable === collidable) return;
        const rect = { x, y, width, height };
        const id = previous?.anchor.id ?? --this.sequence;
        objects.set(objectId, { json, anchor: {
          kind: 'object', id, seed: id, owner, objectId, surface, rect, contentRect: rect, hasBackground: false,
          collidable, properties: json === undefined ? undefined : JSON.parse(json),
        } });
        this.schedule();
      },
      dispose: () => {
        if (this.owners.delete(owner) && objects.size) {
          objects.clear();
          this.schedule();
        }
      },
    };
  }

  private snapshot() {
    const result: PublicObject[] = [];
    for (const { objects } of this.owners.values()) for (const { anchor } of objects.values()) result.push(anchor);
    return result;
  }

  private send(port: MessagePort, owner: string, objects: PublicObject[]) {
    port.postMessage({ worldObjects: objects.map(a => ({ ...a, self: a.owner === owner })) });
  }

  private schedule() {
    if (this.pending || !this.owners.size) return;
    this.pending = true;
    // A one-shot task batches incoming port messages even when the main window is hidden.
    setTimeout(() => {
      this.pending = false;
      const snapshot = this.snapshot();
      for (const [owner, { port }] of this.owners) this.send(port, owner, snapshot);
    }, 0);
  }
}
