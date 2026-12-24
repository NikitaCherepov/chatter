import type { AppearanceProfile } from './appearance-schema';
import type { Arrival } from './appearance-effects';
import { compileAppearanceStyles } from './appearance-styles';
import { getResolvedTheme } from './theme';
import { paint, sample, sprite } from './theme-particles';
import { readThemeEffectsPreferences } from './theme-effects-preferences';

// Sixteen tiny cumulative alpha tiles, shared across messages. The real DOM remains selectable.
let tiles: string[] | undefined;
function pixelTiles() {
  if (tiles) return tiles;
  const tile = document.createElement('canvas');
  tile.width = tile.height = 128;
  const ctx = tile.getContext('2d')!;
  const order = Array.from({length: 256}, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(Math.random()*(i+1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  tiles = Array.from({ length: 16 }, (_, step) => {
    for (const n of order.slice(step*16, (step+1)*16)) ctx.fillRect(n%16 * 8, Math.floor(n/16) * 8, 8, 8);
    return 'url("' + tile.toDataURL() + '")';
  });
  return tiles;
}

function maskFrames(spec: Arrival, profile: AppearanceProfile): Keyframe[] {
  const mask = spec.mask;
  const type = mask?.type ?? spec.effect;
  const direction = mask?.direction ?? 'top-down';
  const axis = { 'top-down': 'bottom', 'bottom-up': 'top', 'left-right': 'right', 'right-left': 'left' }[direction];
  const image = mask?.image && profile.artwork?.[mask.image];
  const pixels = type === 'pixels' || type === 'dissolve' || type === 'dust';
  if (!image && !pixels && type !== 'ink' && type !== 'scan' && type !== 'petals') return [];
  const size = (mask?.size ?? spec.pixelSize ?? (type === 'pixels' ? 8 : 3))*16 + 'px';
  const frames: Keyframe[] = [];
  for (let i = 0; i <= 16; i++) {
    const offset = i/16;
    const edge = offset*125 - 24;
    const sweep = `linear-gradient(to ${axis}, black ${edge}%, transparent ${edge+23}%)`;
    const maskImage = image ? sweep + ',url("' + image + '")'
      : pixels ? (mask?.direction ? sweep + ',' : '') + pixelTiles()[Math.max(0,i-1)]
      : type === 'scan' ? sweep
      : `radial-gradient(ellipse farthest-corner,black ${edge}%, transparent ${edge+23}%)`;
    const maskSize = image ? '100% 100%,100% 100%' : pixels
      ? (mask?.direction ? '100% 100%,' : '') + size + ' ' + size : '100% 100%';
    frames.push({ offset, maskImage, maskSize });
  }
  return frames;
}

export function arrivalParticles(spec?: Arrival) {
  return spec?.particles ?? (spec?.effect === 'petals' ? { kind: 'petals' as const, motion: 'gather' as const }
    : spec?.effect === 'dust' ? { kind: 'sparks' as const, size: 3 } : null);
}

function burst(element: HTMLElement, spec: Arrival, profile: AppearanceProfile, intensity: number, reveal?: Animation) {
  const p = arrivalParticles(spec);
  if (!p) return;
  const canvas = element.ownerDocument.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const duration = spec.duration ?? 450;
  // A streamed reply is already visible. Only the particle layer needs a timeline.
  const animation = reveal ?? canvas.animate([], { duration, delay: spec.delay ?? 0 });
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = 'position:fixed;pointer-events:none;z-index:31';
  if (element.hasAttribute('data-motion-sample')) canvas.style.zIndex = '1000';
  const image = sprite(p, profile.artwork);
  const items = Array.from({ length: Math.ceil((p.count ?? 22)*intensity) }, () => ({
    x: Math.random(), y: Math.random(), angle: Math.random()*Math.PI*2,
    size: sample(p.size,7,17), speed: sample(p.speed,30,110), opacity: sample(p.opacity,.55,1),
  }));
  let frame = 0;
  const clear = () => { cancelAnimationFrame(frame); canvas.remove(); };
  const draw = () => {
    const target = reveal ? (reveal.effect as KeyframeEffect).target : element;
    if (!target?.isConnected || animation.playState !== 'running') return clear();
    const delay = Math.min(p.delay ?? 0, duration * .9);
    const progress = (Number(animation.currentTime) - (spec.delay ?? 0) - delay) / (duration - delay);
    if (progress >= 1) return clear();
    frame = requestAnimationFrame(draw);
    if (progress < 0) return;
    const bubble = target.querySelector('[data-appearance-part="message-user"],[data-appearance-part="message-assistant"]') ?? target;
    const box = bubble.getBoundingClientRect();
    const viewport = target.closest('[data-chat-messages]')?.getBoundingClientRect();
    const left = Math.max(box.left - 32, viewport?.left ?? 0);
    const top = Math.max(box.top - 32, viewport?.top ?? 0);
    const width = Math.ceil(Math.min(box.right+32, viewport?.right ?? innerWidth)-left);
    const height = Math.ceil(Math.min(box.bottom+32, viewport?.bottom ?? innerHeight)-top);
    if (width <= 0 || height <= 0) return clear();
    if (!canvas.isConnected) target.ownerDocument.body.append(canvas);
    canvas.style.left = left + 'px';
    canvas.style.top = top + 'px';
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    ctx.clearRect(0,0,width,height);
    for (const item of items) {
      const travel = (p.motion === 'gather' ? 1-progress : progress)*item.speed;
      const x = item.x*box.width + box.left-left + travel*(Math.cos(item.angle) + (p.wind ?? 0));
      const y = item.y*box.height + box.top-top + travel*Math.sin(item.angle);
      paint(ctx,image,x,y,item.size,item.angle + progress*3,Math.sin(progress*Math.PI)*item.opacity);
    }
  };
  frame = requestAnimationFrame(draw);
  animation.finished.then(clear, clear);
  return animation;
}

const frameCache = new WeakMap<AppearanceProfile, ReturnType<typeof compileAppearanceStyles>['keyframes']>();
function framesFor(profile: AppearanceProfile, name: string) {
  if (!profile.styles) return;
  let frames = frameCache.get(profile);
  if (!frames) {
    frames = compileAppearanceStyles(profile.styles, getResolvedTheme(), undefined, profile.fonts).keyframes;
    frameCache.set(profile, frames);
  }
  return frames.get(name)?.frames;
}

export function themedArrival(element: HTMLElement, profile: AppearanceProfile, spec: Arrival, role: string) {
  const prefs = readThemeEffectsPreferences();
  if (!prefs.effectsEnabled || !prefs.intensity) return;
  if (role === 'assistant') return burst(element, spec, profile, prefs.intensity);
  const duration = spec.duration ?? 450;
  const custom = spec.keyframes ? framesFor(profile, spec.keyframes) : undefined;
  const base: Keyframe[] = custom ?? (spec.effect === 'glitch' ? [
    { offset: 0, opacity: 0, transform: 'translateX(-10px)' },
    { offset: .24, opacity: 1, transform: 'translateX(5px)', textShadow: '3px 0 #f03875,-3px 0 #21dbe3' },
    { offset: .4, opacity: .7, transform: 'translateX(-3px)' },
    { offset: .55, opacity: 1, transform: 'translateX(1px)', textShadow: '-1px 0 #f03875,1px 0 #21dbe3' },
    { offset: 1, transform: 'none', textShadow: 'none' },
  ] : [{ offset: 0, opacity: 0 }, { offset: .55, opacity: 1 }]);
  const frames = [...base, ...maskFrames(spec, profile)].sort((a,b) => Number(a.offset)-Number(b.offset));
  // One effect, so the existing optimistic-message handoff also transfers the reveal.
  const animation = element.animate(frames, { duration, delay: spec.delay ?? 0, fill: 'backwards', easing: 'ease-out' });
  burst(element, spec, profile, prefs.intensity, animation);
  return animation;
}
