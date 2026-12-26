import type { Anchor } from './native-effect-scene';

export type MessagePose = {
  x?: number; y?: number; rotation?: number; scale?: number;
  origin?: 'center' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
};
const origins = { center: [.5, .5], 'top-left': [0, 0], 'top-right': [1, 0], 'bottom-left': [0, 1], 'bottom-right': [1, 1] };
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max));
type Bubble = { el: HTMLElement; message?: string };
type Active = Bubble & { owner: number; restore: () => void; left: number; top: number; pose: string };

// Scoped to a single chat observer. Only the bubble moves, never its virtual row.
export class MessageTransforms {
  private visible = new Map<number, Bubble>();
  private active = new Map<number, Active>();

  constructor(private viewport: HTMLElement, private geometry: () => void) {}

  begin() { this.visible.clear(); }
  track(anchor: Anchor, el: Element, message?: string) {
    if (anchor.kind !== 'message-user' && anchor.kind !== 'message-assistant') return;
    this.visible.set(anchor.id, { el: el as HTMLElement, message });
  }
  end() {
    for (const [id, current] of this.active) {
      const next = this.visible.get(id);
      if (next?.el !== current.el || next.message !== current.message) this.release(id);
    }
  }
  clear(owner: number) {
    for (const [id, current] of this.active) if (current.owner === owner) this.release(id);
  }
  moved(id: number) { return this.active.has(id); }
  private release(id: number) {
    const current = this.active.get(id);
    if (!current) return;
    this.active.delete(id);
    current.restore();
    this.geometry();
  }

  apply(owner: number, id: number, pose: MessagePose | null) {
    // Surface IDs are host-assigned. Only the first mover can update or release a pose.
    let current = this.active.get(id);
    if (current && current.owner !== owner) return;
    if (pose === null) return this.release(id);
    const bubble = this.visible.get(id);
    if (!bubble || !pose || typeof pose !== 'object') return;
    const { el, message } = bubble;
    if (!this.viewport.contains(el) || el.closest<HTMLElement>('[data-message-id]')?.dataset.messageId !== message ||
        !el.matches('[data-appearance-part="message-user"],[data-appearance-part="message-assistant"]')) return this.release(id);
    const { x = 0, y = 0, rotation = 0, scale = 1, origin = 'center' } = pose;
    if (![x, y, rotation, scale].every(Number.isFinite) || typeof origin !== 'string' || !Object.hasOwn(origins, origin)) return;
    const key = [x, y, rotation, scale, origin].join(',');
    if (current?.pose === key) return;
    const style = el.style;
    if (!current) {
      const { translate, rotate, scale, transformOrigin } = style;
      current = { ...bubble, owner, left: 0, top: 0, pose: '',
        restore: () => Object.assign(style, { translate, rotate, scale, transformOrigin }) };
      this.active.set(id, current);
    }
    // Project the four corners before writing styles to keep the scroll extent unchanged.
    const box = el.getBoundingClientRect(), view = this.viewport.getBoundingClientRect();
    const [ox, oy] = origins[origin], w = el.offsetWidth, h = el.offsetHeight;
    const angle = clamp(rotation, -25, 25), zoom = clamp(scale, .8, 1.15);
    const matrix = new DOMMatrix().translate(w * ox, h * oy).rotate(angle).scale(zoom).translate(-w * ox, -h * oy);
    const corners = [[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => matrix.transformPoint({ x, y }));
    const xs = corners.map(p => p.x), ys = corners.map(p => p.y);
    const left = box.left - current.left - view.left + this.viewport.scrollLeft;
    const top = box.top - current.top - view.top + this.viewport.scrollTop;
    const dx = Math.min(clamp(x, -160, 160), this.viewport.scrollWidth - left - Math.max(...xs));
    const dy = Math.min(clamp(y, -160, 160), this.viewport.scrollHeight - top - Math.max(...ys));
    if (dx < -160 || dy < -160) return this.release(id);
    current.left = dx + Math.min(...xs);
    current.top = dy + Math.min(...ys);
    current.pose = key;
    style.transformOrigin = origin.replace('-', ' ');
    style.translate = dx + 'px ' + dy + 'px';
    style.rotate = angle + 'deg';
    style.scale = String(zoom);
    this.geometry();
  }
}
