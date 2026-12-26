import type { WidgetIdentity } from '../../main/widget-native-tools-types';
import type { WidgetProperties, WidgetRegion } from '../../interactive/runtime-sdk';
import type { Anchor } from './native-effect-scene';

type Region = WidgetRegion & { anchorId?: number };
type Scene = { widget: WidgetIdentity; properties?: WidgetProperties; regions: Map<string, Region> };
const scenes = new WeakMap<Element, Scene>();
export const WIDGET_SCENE_CHANGE = 'chatter-widget-scene';
const isObject = (value: unknown): value is WidgetProperties =>
  !!value && typeof value === 'object' && !Array.isArray(value);

function applyField(scene: Scene, field: 'regions' | 'properties', json: unknown) {
  let value;
  try {
    if (typeof json === 'string' && json.length <= 16384) value = JSON.parse(json);
  } catch { /* Invalid updates clear the previous value. */ }
  if (field === 'properties') scene.properties = isObject(value) ? value : undefined;
  else {
    const next = new Map<string, Region>();
    if (Array.isArray(value)) for (const item of value.slice(0, 64)) {
      const { id, rect, properties } = item ?? {};
      if (typeof id !== 'string' || !id || id.length > 80 || next.has(id) || !rect ||
        ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) || rect.width <= 0 || rect.height <= 0) continue;
      next.set(id, { id, rect, properties: isObject(properties) ? properties : undefined,
        anchorId: scene.regions.get(id)?.anchorId });
    }
    scene.regions = next;
  }
}

// Keep identity in the host. A widget only supplies public JSON and local rectangles.
export function mountWidgetScene(element: HTMLElement, widget: WidgetIdentity,
  relay?: (field: 'regions' | 'properties', json?: string) => void) {
  const scene: Scene = { widget, regions: new Map() };
  scenes.set(element, scene);
  return {
    publish(field: string, json: unknown) {
      if (scenes.get(element) !== scene || (field !== 'regions' && field !== 'properties')) return;
      applyField(scene, field, json);
      relay?.(field, typeof json === 'string' && json.length <= 16384 ? json : undefined);
      element.ownerDocument.dispatchEvent(new Event(WIDGET_SCENE_CHANGE));
    },
    dispose() { if (scenes.get(element) === scene) scenes.delete(element); },
  };
}

export function appendWidgetRegions(anchors: Anchor[], element: Element, parent: Anchor,
  clip: Anchor['rect'], allocate: () => number) {
  const scene = scenes.get(element);
  if (!scene) return;
  appendRegions(anchors, scene, element, parent, clip, allocate);
}

function appendRegions(anchors: Anchor[], scene: Scene, element: Pick<Element, 'clientWidth' | 'clientHeight'>,
  parent: Anchor, clip: Anchor['rect'], allocate: () => number) {
  Object.assign(parent, scene.widget, { properties: scene.properties });
  if (!scene.regions.size) return;
  const box = parent.rect;
  const sx = box.width / (element.clientWidth || box.width);
  const sy = box.height / (element.clientHeight || box.height);
  for (const region of scene.regions.values()) {
    const local = region.rect;
    const x = Math.max(box.x, clip.x, box.x + local.x * sx);
    const y = Math.max(box.y, clip.y, box.y + local.y * sy);
    const right = Math.min(box.x + box.width, clip.x + clip.width, box.x + (local.x + local.width) * sx);
    const bottom = Math.min(box.y + box.height, clip.y + clip.height, box.y + (local.y + local.height) * sy);
    if (!(right > x && bottom > y)) continue;
    const rect = { x, y, width: right - x, height: bottom - y };
    const id = region.anchorId ??= allocate();
    anchors.push({ ...scene.widget, kind: 'widget-region', regionId: region.id, id, seed: id, peer: parent.peer,
      rect, contentRect: rect, properties: region.properties, hasBackground: false });
  }
}

// Desktop widgets have logical windows, including on shared monitors. Preserve anchor IDs across moves.
export function desktopWidgetAnchors() {
  const cache = new Map<number, Scene & { data?: import('../../main/widget-native-tools-types').WidgetSceneData }>();
  let seq = 0;
  return (state?: import('../../main/effect-desktop').ScreenState) => {
    const anchors: (Anchor & { windowId: number; surface: number })[] = [];
    for (const id of cache.keys()) if (!state?.widgets[id]) cache.delete(id);
    for (const { id, widget, rect, visible } of state?.windows ?? []) {
      const data = state?.widgets[id];
      if (!widget || !visible || !data) continue;
      let scene = cache.get(id);
      if (!scene || scene.data?.peer !== data.peer) {
        scene = { widget, regions: new Map() };
        cache.set(id, scene);
      }
      for (const field of ['regions', 'properties'] as const)
        if (scene.data?.[field] !== data[field]) applyField(scene, field, data[field]);
      scene.data = data;
      const parent: Anchor = { id: -id, kind: 'widget', seed: id, peer: data.peer, rect, contentRect: rect, hasBackground: false };
      const items = [parent];
      appendRegions(items, scene, { clientWidth: rect.width / data.scale, clientHeight: rect.height / data.scale },
        parent, rect, () => --seq - 1_000_000_000);
      for (const a of items) anchors.push({ ...a, windowId: id, surface: -id });
    }
    return anchors;
  };
}
