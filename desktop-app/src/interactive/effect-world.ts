import type { Anchor, Point } from '../renderer/lib/native-effect-scene';
import type { EffectAction, EffectTarget } from '../renderer/lib/native-effect-targets';

type WorldAnchor = Anchor & { surface: number };
type Rect = Anchor['rect'];
type WaitOptions = { kind?: string; active?: boolean; expanded?: boolean; timeout?: number; signal?: AbortSignal };
type Place = EffectTarget & { visible: boolean; active: boolean; expanded?: boolean; anchors: WorldAnchor[] };
type Branch = Place & { children: Branch[] };

// Distance to the footprint, not its center. A long message can be close to
// either edge. Spatial results are geometric and do not imply DOM hit order.
function distance({ x, y, width, height }: Rect, px: number, py: number) {
  return Math.hypot(Math.max(x - px, 0, px - x - width), Math.max(y - py, 0, py - y - height));
}

export function effectWorld(read: () => WorldAnchor[], subscribe: (fn: () => void) => () => void,
  catalog: EffectTarget[], navigate: (target: string, action: EffectAction) => Promise<unknown>) {
  const match = (a: WorldAnchor, key?: string) => key === undefined || a.kind === key || a.target === key;
  function find(target: string, kind?: string) {
    return read().find(a => match(a, target) && (!kind || a.kind === kind));
  }
  function waitFor(target: string, { kind, active, expanded, timeout = 3000, signal }: WaitOptions = {}) {
    return new Promise<WorldAnchor>((resolve, reject) => {
      function finish(anchor?: WorldAnchor) {
        clearTimeout(timer);
        stop();
        signal?.removeEventListener('abort', abort);
        if (anchor) resolve(anchor);
        else reject(signal?.reason ?? Error('target_timeout'));
      }
      const abort = () => finish();
      const check = () => {
        const anchor = read().find(a => match(a, target) && (!kind || a.kind === kind)
          && (active === undefined || a.active === active) && (expanded === undefined || a.expanded === expanded));
        if (anchor) finish(anchor);
      };
      const timer = setTimeout(abort, timeout);
      const stop = subscribe(check);
      if (signal?.aborted) return abort();
      signal?.addEventListener('abort', abort, { once: true });
      check();
    });
  }
  const world = {
    find, waitFor,
    regions(widget: WorldAnchor | undefined, regionId?: string) {
      if (!widget?.peer || widget.kind !== 'widget') return [];
      return read().filter(a => a.kind === 'widget-region' && a.peer === widget.peer
        && (regionId === undefined || a.regionId === regionId));
    },
    at: (x: number, y: number, key?: string) => read().filter(a => match(a, key) && distance(a.rect, x, y) === 0),
    near: (x: number, y: number, radius: number, key?: string) =>
      read().filter(a => match(a, key) && distance(a.rect, x, y) <= radius),
    nearest({ x, y }: Point, key?: string) {
      let best: WorldAnchor | undefined, min = Infinity;
      for (const a of read()) {
        if (!match(a, key)) continue;
        const d = distance(a.rect, x, y);
        if (d < min) { min = d; best = a; }
      }
      return best;
    },
    intersect({ x, y, width, height }: Rect, key?: string) {
      return read().filter(a => match(a, key) && width > 0 && height > 0
        && a.rect.x < x + width && a.rect.x + a.rect.width > x
        && a.rect.y < y + height && a.rect.y + a.rect.height > y);
    },
  };
  function place(item: EffectTarget, anchors: WorldAnchor[]): Place {
    return { ...item, anchors, visible: anchors.length > 0, active: anchors.some(a => a.active),
      expanded: anchors.find(a => a.expanded !== undefined)?.expanded };
  }
  function listTargets() {
    const groups = new Map<string, WorldAnchor[]>();
    for (const a of read()) if (a.target) {
      if (!groups.has(a.target)) groups.set(a.target, []);
      groups.get(a.target)!.push(a);
    }
    return catalog.map(item => place(item, groups.get(item.target) ?? []));
  }
  const ui = {
    listTargets,
    open: (target: string) => navigate(target, 'open'),
    close: (target: string) => navigate(target, 'close'),
    getTarget(target: string) {
      const item = catalog.find(entry => entry.target === target);
      return item && place(item, read().filter(a => a.target === target));
    },
    tree() {
      const roots: Branch[] = [];
      const nodes = new Map<string, Branch>(listTargets().map(item => [item.target, { ...item, children: [] }]));
      for (const node of nodes.values()) {
        const parent = node.parent && nodes.get(node.parent);
        (parent ? parent.children : roots).push(node);
      }
      return roots;
    },
  };
  return { world, ui, updateTargets(next: EffectTarget[]) { catalog = next; } };
}
