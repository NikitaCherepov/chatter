import { resolveWidgetShapeSize, type WidgetShape } from '../../main/widget-shape';
export const WIDGET_ARRANGEMENT_EVENT = "chatter:widget-arrangement";
export const WIDGET_ARRANGEMENT_STATE_EVENT =
  "chatter:widget-arrangement-state";
export const OPEN_WIDGET_SETTINGS_EVENT = "chatter:open-widget-settings";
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
/** Add a visible shoulder around a side-dock item while keeping it inside the chat. */
export function widgetSideBulgeBounds(item: WidgetBounds, area: WidgetBounds): WidgetBounds {
  const minimumLeft = area.left + 8;
  const minimumTop = area.top + 8;
  const maximumRight = Math.max(minimumLeft, area.left + area.width - 8);
  const maximumBottom = Math.max(minimumTop, area.top + area.height - 8);
  const left = Math.max(minimumLeft, Math.min(maximumRight, item.left - 8));
  const top = Math.max(minimumTop, Math.min(maximumBottom, item.top - 20));
  const right = Math.max(left, Math.min(maximumRight, item.left + item.width + 8));
  const bottom = Math.max(top, Math.min(maximumBottom, item.top + item.height + 20));
  return { left, top, width: right - left, height: bottom - top };
}

// Keep a named preset only if it represents the actual rectangle on the new surface.
export function widgetTransferSize(rect: { width: number; height: number }, shape: WidgetShape = 'auto', scale = 1): { width: number; height: number; shape: WidgetShape } {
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
