// Existing saved shape values identify the three presentation presets.
export const WIDGET_SHAPES = ['auto', 'horizontal', 'vertical', 'square'] as const;
export type WidgetShape = typeof WIDGET_SHAPES[number];

type WidgetSize = { width: number; height: number };

export function resolveWidgetShapeSize(size: WidgetSize, shape: WidgetShape = 'auto', max?: WidgetSize): WidgetSize {
  let preferred = size;
  if (shape === 'horizontal') preferred = { width: Math.max(240, Math.min(420, size.width)), height: 48 };
  if (shape === 'vertical') preferred = { width: 180, height: 112 };
  if (shape === 'square') preferred = {
    width: Math.max(280, Math.min(480, size.width)),
    height: Math.max(240, Math.min(560, size.height)),
  };
  return max ? { width: Math.min(preferred.width, max.width), height: Math.min(preferred.height, max.height) } : preferred;
}
