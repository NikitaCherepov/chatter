type Point = { x: number; y: number };
export type Box = Point & { width: number; height: number };
export function project<T extends Point>(p: T, view?: Point & { scale: number }, inverse = false): T {
  if (!view) return p;
  const scale = inverse ? 1 / view.scale : view.scale;
  const offset = inverse ? -scale : 1;
  const result = { ...p, x: p.x * scale + view.x * offset, y: p.y * scale + view.y * offset };
  if ('width' in p && 'height' in p) Object.assign(result, { width: Number(p.width) * scale, height: Number(p.height) * scale });
  return result;
}

export function intersects(a: Box, b: Box) {
  return a.x < b.x + b.width && a.y < b.y + b.height && a.x + a.width > b.x && a.y + a.height > b.y;
}
export function contains(a: Box, b: Box) {
  return b.x >= a.x && b.y >= a.y && b.x + b.width <= a.x + a.width && b.y + b.height <= a.y + a.height;
}

// The owner can be a chat viewport or an entire display. A bounded object
// can straddle displays. An unbounded drawing layer covers every viewport.
export function projection(bounds: Box | undefined, viewport: Box, scale = 1) {
  if (bounds && !intersects(bounds, viewport)) return;
  return project(bounds ?? viewport, { ...viewport, scale }, true);
}
