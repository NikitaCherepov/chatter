import { useEffect, useRef, useSyncExternalStore } from 'react';
import { readThemeEffectsPreferences, subscribeThemeEffects } from '../lib/theme-effects-preferences';
import type { AppearanceProfile } from '../lib/appearance-schema';
import type { Decoration } from '../lib/appearance-effects';
import { paint, sample, sprite } from '../lib/theme-particles';
import type { ResolvedTheme } from '../lib/theme';
import s from './VideoWallpaper.module.scss';

function wrap(value: number, span: number) {
  return value - Math.floor(value / span) * span;
}

function swarm(spec: Extract<Decoration, { type: 'particles' }>, artwork: AppearanceProfile['artwork'], intensity: number) {
  const image = sprite(spec, artwork);
  const rain = spec.kind === 'rain', petals = spec.kind === 'petals', glow = spec.kind === 'fireflies';
  const up = glow || spec.kind === 'sparks';
  const radius = spec.radius ?? 140;
  const strength = spec.strength ?? (spec.interaction === 'attract' ? 1 : 1.8);
  const direction = spec.interaction === 'attract' ? 1 : -1;
  const stiffness = (32 / (1 + (spec.inertia ?? .8))) ** 2;
  const damping = spec.damping ?? .96, returnSpeed = spec.returnSpeed ?? .15;
  const particles = Array.from({ length: Math.ceil((spec.count ?? 32) * intensity) }, () => ({
    x: Math.random(), y: Math.random(), phase: Math.random() * Math.PI * 2,
    offsetX: 0, offsetY: 0, vx: 0, vy: 0,
    size: sample(spec.size, petals || rain || glow ? 9 : 2, petals || rain || glow ? 23 : 7),
    speed: sample(spec.speed, rain ? 220 : glow ? 3 : 15, rain ? 430 : glow ? 12 : 54),
    alpha: sample(spec.opacity, .32, .88),
  }));
  return (ctx: CanvasRenderingContext2D, w: number, h: number, t: number, elapsed: number, cursor: { x: number; y: number } | null) => {
    // Keep the spring stable even when the wallpaper drops to 15 fps.
    const steps = Math.max(1, Math.ceil(elapsed / .008));
    const dt = elapsed / steps;
    for (const p of particles) {
      const phase = p.phase + t * (1 + p.size * .02);
      const drift = t * (spec.wind ?? (rain ? -.3 : .14)) * p.speed + Math.sin(phase) * (spec.sway ?? (rain ? 0 : .65)) * 24;
      const spanX = w + 2*p.size, spanY = h + 2*p.size;
      let x = wrap(p.x * spanX + drift, spanX) - p.size;
      let y = wrap(p.y * spanY + (up ? -1 : 1) * t*p.speed, spanY) - p.size;
      if (spec.interaction && strength) {
        // Anchor the spring to the unperturbed path so the cursor can't trap a falling particle.
        const dx = cursor ? cursor.x - x : 0, dy = cursor ? cursor.y - y : 0;
        const influence = cursor ? strength * Math.max(0, 1 - Math.hypot(dx, dy) / radius) ** 2 : 0;
        if (influence || p.offsetX || p.offsetY || p.vx || p.vy) {
          const spring = stiffness * (returnSpeed + influence);
          const drag = 2 * damping * Math.sqrt(spring);
          const force = direction * stiffness * influence;
          for (let step = 0; step < steps; step++) {
            p.vx += (dx * force - p.offsetX * spring - p.vx * drag) * dt;
            p.vy += (dy * force - p.offsetY * spring - p.vy * drag) * dt;
            p.offsetX += p.vx * dt;
            p.offsetY += p.vy * dt;
          }
          if (!influence && Math.abs(p.offsetX) + Math.abs(p.offsetY) + Math.abs(p.vx) + Math.abs(p.vy) < .01)
            p.offsetX = p.offsetY = p.vx = p.vy = 0;
          // Wrap the displaced position, too, so petals held near an edge don't teleport.
          x = wrap(x + p.size + p.offsetX, spanX) - p.size;
          y = wrap(y + p.size + p.offsetY, spanY) - p.size;
        }
      }
      const rotate = spec.rotation ?? petals;
      const angle = rotate ? phase : rain ? -Math.atan(spec.wind ?? -.3) : 0;
      paint(ctx, image, x, y, p.size, angle, p.alpha * (glow ? .63 + .37 * Math.sin(phase*2) : 1),
        rotate ? .25 + .75 * Math.abs(Math.cos(phase)) : 1);
    }
  };
}

function createLayer(layer: Decoration, artwork: AppearanceProfile['artwork'], intensity: number, redraw: () => void) {
  if (layer.type === 'particles') return swarm(layer, artwork, intensity);
  const image = new Image();
  image.onload = redraw;
  image.src = artwork?.[layer.image] ?? '';
  return (ctx: CanvasRenderingContext2D, w: number, h: number, t: number) => {
    if (!image.naturalWidth) return;
    const wave = Math.sin(t * (layer.speed ?? 1));
    const pad = Math.abs(layer.parallax ?? 0) + (layer.animation === 'float' ? 8 : 0);
    const scale = (layer.fit === 'contain' ? Math.min : Math.max)((w + 2*pad)/image.width, (h + 2*pad)/image.height);
    const width = layer.fit === 'stretch' ? w + 2*pad : scale * image.width;
    const height = layer.fit === 'stretch' ? h + 2*pad : scale * image.height;
    const top = layer.position === 'top' ? -pad : layer.position === 'bottom' ? h - height + pad : (h - height)/2;
    ctx.globalAlpha = (layer.opacity ?? 1) * (layer.animation === 'pulse' ? .85 + wave*.15*intensity : 1);
    ctx.translate(w/2, layer.animation === 'float' ? 8*wave*intensity : 0);
    if (layer.animation === 'sway') ctx.rotate(.018*wave*intensity);
    ctx.drawImage(image, -width/2, top, width, height);
  };
}

function mount(canvas: HTMLCanvasElement, layers: Decoration[], artwork: AppearanceProfile['artwork'], intensity: number) {
  const ctx = canvas.getContext('2d')!;
  if (!ctx) return;
  const host = canvas.parentElement!;
  const doc = canvas.ownerDocument, win = doc.defaultView!;
  const reduced = win.matchMedia('(prefers-reduced-motion: reduce)');
  const pointer = layers.some(l => l.parallax || (l.type === 'particles' && l.interaction));
  const animate = layers.some(l => l.type === 'particles' || l.animation);
  let frame = 0, visible = false, windowVisible = true, width = 0, height = 0, t = 0, last = 0;
  let period = 1000/30, slow = 0, x = -1, y = -1, dx = 0, dy = 0;
  const cursor = { x: 0, y: 0 };
  const draws = layers.map(layer => createLayer(layer, artwork, intensity, request));
  function request() {
    if (!frame && visible && windowVisible && !doc.hidden && width && height) frame = win.requestAnimationFrame(draw);
  }
  function draw(now: number) {
    frame = 0;
    const moving = !reduced.matches;
    if (moving && animate && last && now - last < period - 1) { request(); return; }
    if (last && now - last > period * 1.8 && ++slow >= 8) { period = Math.min(1000/15, period*1.25); slow = 0; }
    const elapsed = moving && last ? Math.min(100, now-last)/1000 : 0;
    t += elapsed;
    last = now;
    const targetX = x < 0 || !moving ? 0 : (2*x/width - 1)*intensity;
    const targetY = y < 0 || !moving ? 0 : (2*y/height - 1)*intensity;
    dx += (targetX - dx)*.2;
    dy += (targetY - dy)*.2;
    ctx.clearRect(0, 0, width, height);
    layers.forEach((layer, i) => {
      if (!moving && layer.type === 'particles') return;
      ctx.save();
      const depth = moving ? layer.parallax ?? 0 : 0;
      ctx.translate(dx * depth, dy * depth);
      cursor.x = x - dx * depth;
      cursor.y = y - dy * depth;
      draws[i](ctx, width, height, moving ? t : 0, elapsed, x >= 0 && y >= 0 ? cursor : null);
      ctx.restore();
    });
    if (moving && (animate || Math.abs(targetX-dx) + Math.abs(targetY-dy) > .005)) request();
  }
  function visibility() {
    if (frame) win.cancelAnimationFrame(frame);
    frame = last = 0;
    request();
  }
  function move(e: PointerEvent) {
    if (reduced.matches) return;
    const rect = canvas.getBoundingClientRect();
    x = e.clientX - rect.left;
    y = e.clientY - rect.top;
    request();
  }
  function leave() { x = y = -1; request(); }
  const size = new ResizeObserver(([entry]) => {
    ({ width, height } = entry.contentRect);
    if (!width || !height) return;
    const scale = Math.min(win.devicePixelRatio, Math.sqrt(2_000_000/(width*height)));
    canvas.width = Math.ceil(width*scale);
    canvas.height = Math.ceil(height*scale);
    ctx.setTransform(scale,0,0,scale,0,0);
    visibility();
  });
  size.observe(canvas);
  const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; visibility(); });
  observer.observe(canvas);
  const unsubscribe = win.electronAPI?.onWindowVisibility?.(v => { windowVisible = v; visibility(); });
  doc.addEventListener('visibilitychange', visibility);
  reduced.addEventListener('change', visibility);
  if (pointer) {
    host.addEventListener('pointermove', move, { passive: true });
    host.addEventListener('pointerleave', leave);
    host.addEventListener('pointercancel', leave);
    win.addEventListener('blur', leave);
  }
  return () => {
    visible = false;
    visibility();
    observer.disconnect();
    size.disconnect();
    unsubscribe?.();
    doc.removeEventListener('visibilitychange', visibility);
    reduced.removeEventListener('change', visibility);
    host.removeEventListener('pointermove', move);
    host.removeEventListener('pointerleave', leave);
    host.removeEventListener('pointercancel', leave);
    win.removeEventListener('blur', leave);
  };
}

export function WallpaperEffects({ profile, mode }: { profile: AppearanceProfile; mode: ResolvedTheme }) {
  const prefs = useSyncExternalStore(subscribeThemeEffects, readThemeEffectsPreferences);
  const canvas = useRef<HTMLCanvasElement>(null);
  const { effects, artwork } = profile;
  const active = prefs.effectsEnabled && prefs.intensity > 0 && effects?.some(l => !l.mode || l.mode === mode);
  useEffect(() => {
    if (!active || !canvas.current || !effects) return;
    return mount(canvas.current, effects.filter(l => !l.mode || l.mode === mode), artwork, prefs.intensity);
  }, [active, effects, artwork, mode, prefs.intensity]);
  return active ? <canvas ref={canvas} data-decoration-wallpaper className={s.wallpaper} aria-hidden="true" /> : null;
}
