import type { ScreenView } from '../../main/effect-desktop';

type Rect = ScreenView['rect'];
export type WindowPlane = { rect: Rect; covers: Rect[] };

// Windows arrive in front-to-back order. A decoration may extend outside its
// owner, so only windows in front of it cut holes in the desktop projection.
export function windowPlane(windows: ScreenView[], id: number): WindowPlane | null {
  const covers: Rect[] = [];
  for (const w of windows) {
    if (!w.visible || w.minimized) continue;
    if (w.id === id) return { rect: w.rect, covers };
    covers.push(w.rect);
  }
  return null;
}

export function visibleParts(bounds: Rect, covers: Rect[]) {
  // Subtract from what is left. Overlapping occluders must not reopen a hole.
  let parts = [bounds];
  for (const cover of covers) {
    const next: Rect[] = [];
    for (const r of parts) {
      const right = r.x + r.width, bottom = r.y + r.height;
      const x = Math.max(r.x, cover.x), y = Math.max(r.y, cover.y);
      const end = Math.min(right, cover.x + cover.width), low = Math.min(bottom, cover.y + cover.height);
      if (end <= x || low <= y) { next.push(r); continue; }
      if (y > r.y) next.push({ ...r, height: y - r.y });
      if (low < bottom) next.push({ ...r, y: low, height: bottom - low });
      if (x > r.x) next.push({ x: r.x, y, width: x - r.x, height: low - y });
      if (end < right) next.push({ x: end, y, width: right - end, height: low - y });
    }
    parts = next;
    if (!parts.length) break;
  }
  return parts;
}
