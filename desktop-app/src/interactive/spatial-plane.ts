import type { ScreenView } from '../main/effect-desktop';
import { intersects, type Box } from './spatial';

export type Pose = { bounds: Box; windowId?: number };

// A support determines where an object sits. A plane only determines which
// windows cover it. Leaving the support need not change the plane at all.
export function autoWindow(windows: ScreenView[], bounds: Box, last?: Pose, destination?: number) {
  // The controller may have already painted locally before access was granted.
  if (last?.windowId == null) last = undefined;
  const moved = last && (last.bounds.x !== bounds.x || last.bounds.y !== bounds.y);
  const previous = last && windows.find(w => w.id === last.windowId && w.visible && !w.minimized);
  if (last && !moved) return previous && intersects(bounds, previous.rect) ? previous : undefined;
  for (const w of windows) {
    if (!w.visible || w.minimized || !intersects(bounds, w.rect)) continue;
    if (w === previous || w.id === destination) return w;
    // Enter Chatter or a projected card by crossing its edge. Moving an unrelated window over
    // a resting object must never pull it to the front.
    if ((w.kind === 'main' || w.kind === 'chat' || w.kind === 'widget') && (!last || !intersects(last.bounds, w.rect))) return w;
  }
}
