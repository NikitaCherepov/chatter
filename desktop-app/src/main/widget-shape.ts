/** Host-owned rectangles. Legacy shape IDs stay compatible with saved widgets. */
export const WIDGET_PRESETS = [
  { id: 'mini', shape: 'mini', width: 96, height: 72 },
  { id: 'strip', shape: 'horizontal', width: 280, height: 48 },
  { id: 'compact', shape: 'vertical', width: 180, height: 120 },
  { id: 'full', shape: 'auto', width: 320, height: 240 },
] as const;
export const WIDGET_SHAPES = WIDGET_PRESETS.map(item => item.shape);
export type WidgetShape = typeof WIDGET_PRESETS[number]['shape'] | 'square';
export const WIDGET_MIN_SIZE = { width: 64, height: 40 } as const;
export const DEFAULT_WIDGET_SIZE = WIDGET_PRESETS[3];
export const normalizeWidgetShape = (shape?: WidgetShape) => shape === 'square' || !shape ? 'auto' : shape;
export const widgetPreset = (shape?: WidgetShape) => WIDGET_PRESETS.find(item => item.shape === normalizeWidgetShape(shape)) ?? DEFAULT_WIDGET_SIZE;

// A Chromium document has one CSS scale. Keep per-display surfaces when
// monitors need different scales, or a sparse layout exceeds the texture budget.
export function desktopWidgetArea(displays: { scale: number; workArea: Electron.Rectangle }[]) {
  if (!displays.length || displays.some(d => d.scale !== displays[0].scale)) return;
  const areas = displays.map(d => d.workArea);
  const x = Math.min(...areas.map(a => a.x)), y = Math.min(...areas.map(a => a.y));
  const width = Math.max(...areas.map(a => a.x + a.width)) - x;
  const height = Math.max(...areas.map(a => a.y + a.height)) - y;
  const scale = displays[0].scale;
  if (Math.max(width, height) * scale > 16384 || width * height * scale * scale > 32 * 1024 * 1024) return;
  return { x, y, width, height };
}

// A widget can span two displays as long as its drag handle stays reachable.
export function desktopGripVisible(displays: { workArea: Electron.Rectangle }[], rect: Electron.Rectangle) {
  const x = rect.x + rect.width / 2, y = rect.y + 8;
  return displays.some(({ workArea: a }) => x >= a.x && x < a.x + a.width && y >= a.y && y < a.y + a.height);
}

type WidgetSize = { width: number; height: number };
/** Full/custom is unrestricted apart from the available host viewport. */
export function resolveWidgetShapeSize(size: WidgetSize, shape: WidgetShape = 'auto', max?: WidgetSize): WidgetSize {
  const preferred = normalizeWidgetShape(shape) === 'auto' ? size : widgetPreset(shape);
  const width = Math.max(WIDGET_MIN_SIZE.width, preferred.width);
  const height = Math.max(WIDGET_MIN_SIZE.height, preferred.height);
  return max ? { width: Math.min(width, max.width), height: Math.min(height, max.height) } : { width, height };
}
