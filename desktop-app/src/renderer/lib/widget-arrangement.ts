import { resolveWidgetShapeSize, WIDGET_MIN_SIZE, type WidgetShape } from '../../main/widget-shape';
export const WIDGET_ARRANGEMENT_EVENT = "chatter:widget-arrangement";
export const WIDGET_ARRANGEMENT_STATE_EVENT =
  "chatter:widget-arrangement-state";
export const OPEN_WIDGET_SETTINGS_EVENT = "chatter:open-widget-settings";
import { WIDGET_DOCKS } from '../../main/widget-placements';
export { WIDGET_DOCKS, widgetPlacementOptions, type WidgetPlacementOption } from '../../main/widget-placements';
let active = false;
export function widgetArrangementActive() {
  return active;
}
export function setWidgetArrangement(value: boolean) {
  active = value;
  window.dispatchEvent(
    new CustomEvent(WIDGET_ARRANGEMENT_EVENT, { detail: value }),
  );
}
export function reportWidgetArrangement(value: boolean) {
  active = value;
  window.dispatchEvent(
    new CustomEvent(WIDGET_ARRANGEMENT_STATE_EVENT, { detail: value }),
  );
}
export function visibleWidgetDock(placement: string) {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-widget-dock="' + placement + '"]'))
    .find(node => node.getClientRects().length > 0) ?? null;
}

/** Prefer a pointed-at item to its parent dock, then magnetize nearby native slots. */
export function widgetCollisionTargets(
  pointer: { x: number; y: number } | null,
  rects: Array<{
    id: string | number;
    left: number;
    right: number;
    top: number;
    bottom: number;
  }>,
) {
  if (!pointer) return [];
  const inside = rects.filter(
    (r) =>
      pointer.x >= r.left &&
      pointer.x <= r.right &&
      pointer.y >= r.top &&
      pointer.y <= r.bottom,
  );
  const items = inside.filter((r) => String(r.id).startsWith("dock-item-"));
  const exact = items.length ? items : inside;
  if (exact.length)
    return exact
      .sort(
        (a, b) =>
          (a.right - a.left) * (a.bottom - a.top) -
          (b.right - b.left) * (b.bottom - b.top),
      )
      .map((r) => ({ id: r.id }));
  return rects
    .filter(
      (r) =>
        String(r.id).startsWith("dock-") &&
        !String(r.id).startsWith("dock-item-") &&
        pointer.x >= r.left - 12 &&
        pointer.x <= r.right + 12 &&
        pointer.y >= r.top - 22 &&
        pointer.y <= r.bottom + 22,
    )
    .sort(
      (a, b) =>
        Math.abs(pointer.y - (a.top + a.bottom) / 2) -
        Math.abs(pointer.y - (b.top + b.bottom) / 2),
    )
    .map((r) => ({ id: r.id }));
}

export type HeaderWidget = { id: string; width: number; dockPosition?: number };
/** Preserve normalized positions while fitting neighbours into the existing header. */
export function layoutHeaderWidgets(items: HeaderWidget[], available: number) {
  const width = Math.max(0, available),
    gap = Math.min(8, width / Math.max(1, items.length * 3));
  const ordered = items
    .map((item, index) => ({ ...item, index }))
    .sort(
      (a, b) =>
        (a.dockPosition ?? 0.5) - (b.dockPosition ?? 0.5) || a.index - b.index,
    );
  const preferred = ordered.map((item) => Math.max(0, item.width));
  const scale = Math.min(
    1,
    Math.max(0, width - gap * Math.max(0, items.length - 1)) /
      (preferred.reduce((a, b) => a + b, 0) || 1),
  );
  let cursor = 0;
  const result = ordered.map((item, index) => {
    const itemWidth = preferred[index] * scale;
    const wanted = (item.dockPosition ?? 0.5) * width - itemWidth / 2;
    const left = Math.max(
      cursor,
      Math.min(width - itemWidth, Math.max(0, wanted)),
    );
    cursor = left + itemWidth + gap;
    return { id: item.id, left, width: itemWidth };
  });
  let edge = width;
  for (let index = result.length - 1; index >= 0; index--) {
    result[index].left = Math.max(
      0,
      Math.min(result[index].left, edge - result[index].width),
    );
    edge = result[index].left - gap;
  }
  return result;
}

export type WidgetBounds = {
  left: number;
  top: number;
  width: number;
  height: number;
};
/** Join only the facing edges. A pixel of overlap hides fractional zoom seams. */
export function widgetSideBulgeBounds(item: WidgetBounds, composer: WidgetBounds, radius: number): WidgetBounds | null {
  const onLeft = item.left < composer.left;
  const left = onLeft ? item.left + item.width : composer.left + composer.width;
  const right = onLeft ? composer.left : item.left;
  const top = Math.max(item.top, composer.top);
  const bottom = Math.min(item.top + item.height, composer.top + composer.height);
  if (bottom <= top || right <= left) return null;
  const inset = Math.min((bottom - top) * 0.2, Math.max(0, radius));
  return { left: left - 1, top: top + inset, width: right - left + 2, height: bottom - top - inset * 2 };
}

// Dock dimensions are temporary. Use the same free rectangle for pickup and landing.
export function floatingWidgetSize(
  instance: Pick<WidgetBounds, 'width' | 'height'> & { shape?: WidgetShape },
  viewport: Pick<WidgetBounds, 'width' | 'height'>,
) {
  return resolveWidgetShapeSize(instance, instance.shape, {
    width: Math.max(WIDGET_MIN_SIZE.width, viewport.width - 32),
    height: Math.max(WIDGET_MIN_SIZE.height, viewport.height - 140),
  });
}

// Keep a named preset only if it represents the actual rectangle on the new surface.
export function widgetLayoutSize(rect: { width: number; height: number }, shape: WidgetShape = 'auto', scale = 1): { width: number; height: number; shape: WidgetShape } {
  const size = resolveWidgetShapeSize({ width: Math.round(rect.width * scale), height: Math.round(rect.height * scale) });
  const preset = resolveWidgetShapeSize(size, shape);
  return { ...size, shape: preset.width === size.width && preset.height === size.height ? shape : 'auto' };
}

/** Preview changes only layout; the project, instance id and running surface stay the same. */
export function widgetDragInstances<
  T extends { id: string; placement: string; dockPosition?: number },
>(
  instances: T[],
  id: string | undefined,
  over: { placement: string; beforeId?: string } | null,
  center: { x: number; y: number },
  header?: Pick<WidgetBounds, "left" | "width">,
): T[] {
  if (!id) return instances;
  const result = instances.map((item) =>
    item.id !== id
      ? item
      : {
          ...item,
          placement: over?.placement ?? "floating",
          ...(over?.placement === "top" && header
            ? {
                dockPosition: Math.max(
                  0,
                  Math.min(
                    1,
                    (center.x - header.left) / Math.max(1, header.width),
                  ),
                ),
              }
            : {}),
        },
  );
  const index = result.findIndex((item) => item.id === id);
  if (
    index >= 0 &&
    over?.beforeId &&
    over.beforeId !== id &&
    result.some((item) => item.id === over.beforeId)
  ) {
    const [item] = result.splice(index, 1);
    result.splice(
      result.findIndex((item) => item.id === over.beforeId),
      0,
      item,
    );
  }
  return result;
}
/** Restrained velocity-driven deformation. Springs return this to rest when movement stops. */
export function widgetJellyDeformation(
  vx: number,
  vy: number,
  enabled: boolean,
) {
  if (!enabled) return { scaleX: 1, scaleY: 1, rotate: 0 };
  const horizontal = Math.min(0.055, Math.abs(vx) / 18000);
  const vertical = Math.min(0.055, Math.abs(vy) / 18000);
  return {
    scaleX: 1 + horizontal - vertical * 0.65,
    scaleY: 1 + vertical - horizontal * 0.65,
    rotate: Math.max(-2.5, Math.min(2.5, vx / 1200)),
  };
}

export function measureWidgetDocks() {
  return WIDGET_DOCKS.flatMap(placement => {
    const dock = visibleWidgetDock(placement);
    const active = dock?.dataset.dockActive;
    if (!dock) return [];
    // An empty header can give all its space to the title. Measure it with the
    // same CSS as an in-app drag, then release the reservation before paint.
    if (placement === 'top') dock.dataset.dockActive = 'true';
    const rect = dock.getBoundingClientRect();
    if (placement === 'top') {
      if (active == null) delete dock.dataset.dockActive;
      else dock.dataset.dockActive = active;
    }
    if (!rect.width || !rect.height) return [];
    const candidate = (id: string, r: DOMRect, beforeId?: string) =>
      ({id, placement, left:r.left, top:r.top, right:r.right, bottom:r.bottom, beforeId});
    const result = [candidate('dock-' + placement, rect)];
    if (placement !== 'top') for (const child of dock.querySelectorAll<HTMLElement>('[data-widget-dock-item]')) {
      const id = child.dataset.widgetDockItem!;
      result.push(candidate('dock-item-' + id, child.getBoundingClientRect(), id));
    }
    return result;
  });
}

// Use the current dock layout for previews. Always measure again on release.
export function widgetDropTarget(point: { x: number; y: number }, slots = measureWidgetDocks()) {
  const hit = widgetCollisionTargets(point, slots)[0];
  return hit && slots.find(s => s.id === hit.id);
}

export function workspaceDrop(point: { x: number; y: number }, offset: { x: number; y: number },
  rect: Pick<WidgetBounds, 'width' | 'height'>, shape?: WidgetShape) {
  const slot = widgetDropTarget(point);
  const zoom = window.electronAPI.getZoomFactor();
  const size = widgetLayoutSize(rect, shape, 1 / zoom);
  if (!slot) {
    return {
      placement: 'floating', ...size,
      x: Math.max(0, Math.round(point.x - offset.x / zoom)), y: Math.max(42, Math.round(point.y - offset.y / zoom)),
    };
  }
  if (slot.placement !== 'top') return { placement: slot.placement, beforeId: slot.beforeId, ...size };
  return { placement: 'top', ...size, dockPosition: Math.max(0, Math.min(1, (point.x - slot.left) / (slot.right - slot.left))) };
}
