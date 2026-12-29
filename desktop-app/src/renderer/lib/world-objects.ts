import { shapeBounds, validShape, type CollisionShape } from '../../interactive/collision-shape';
import type { Anchor } from './native-effect-scene';
import type { WidgetIdentity } from '../../main/widget-native-tools-types';

type PublicObject = Anchor & {
  shape?: CollisionShape; surface: number; owner: string; objectId: string; collidable: boolean;
};
type Entry = { anchor: PublicObject; json?: string; shapeJson?: string };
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

  connect(port: MessagePort, surface: number, widget?: WidgetIdentity) {
    const owner = crypto.randomUUID();
    const objects = new Map<string, Entry>();
    let peer: string | undefined;
    let propertySize = 0;
    this.owners.set(owner, { port, objects });
    if (!this.pending) this.send(port, owner, this.snapshot());
    return {
      // The first object can arrive before lazy channel registration finishes.
      // Only the host supplies identity, never the object's public payload.
      setPeer: (value: string) => {
        if (!this.owners.has(owner) || value === peer) return;
        peer = value;
        for (const entry of objects.values()) entry.anchor = { ...entry.anchor, peer };
        if (objects.size) this.schedule();
      },
      update: (raw: unknown) => {
        if (!this.owners.has(owner) || !record(raw)) return;
        const { id: objectId, shape, properties, collidable = true } = raw;
        if (typeof objectId !== 'string' || !objectId.trim() || objectId.length > 80) return;
        const previous = objects.get(objectId);
        const remaining = propertySize - (previous?.json?.length ?? 0) - (previous?.shapeJson?.length ?? 0);
        if (raw.remove === true) {
          if (objects.delete(objectId)) {
            propertySize = remaining;
            this.schedule();
          }
          return;
        }
        if (shape !== undefined && !validShape(shape)) return;
        // The controller is untrusted. Never accept a separate broad-phase box for a shape.
        const bounds = shape ? shapeBounds(shape) : raw.bounds;
        if ((!previous && objects.size >= 256) || !record(bounds) || typeof collidable !== 'boolean') return;
        const { x, y, width, height } = bounds;
        if (!coordinate(x) || !coordinate(y) || !coordinate(width) || !coordinate(height) || width <= 0 || height <= 0) return;
        const json = propertiesJson(properties);
        const shapeJson = shape && propertiesJson(shape);
        if (shapeJson === null) return;
        const size = remaining + (json?.length ?? 0) + (shapeJson?.length ?? 0);
        // Keep the previous maximum aggregate payload even for dense scenes.
        if (json === null || size > 64 * 16384) return;
        propertySize = size;
        const last = previous?.anchor.rect;
        if (previous && last && last.x === x && last.y === y && last.width === width && last.height === height
          && previous.json === json && previous.shapeJson === shapeJson && previous.anchor.collidable === collidable) return;
        const rect = { x, y, width, height };
        const id = previous?.anchor.id ?? --this.sequence;
        objects.set(objectId, { json, shapeJson, anchor: {
          ...(shapeJson && { shape: JSON.parse(shapeJson) }),
          ...widget, peer, kind: 'object', id, seed: id, owner, objectId, surface, rect, contentRect: rect, hasBackground: false,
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
