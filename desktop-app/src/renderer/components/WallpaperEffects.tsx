import { useEffect, useRef, useSyncExternalStore } from 'react';
import { readThemeEffectsPreferences, subscribeThemeEffects } from '../lib/theme-effects-preferences';
import type { AppearanceProfile } from '../lib/appearance-schema';
import type { Decoration, Particles } from '../lib/appearance-effects';
import { paint, sample, sprite } from '../lib/theme-particles';
import type { ResolvedTheme } from '../lib/theme';
import s from './VideoWallpaper.module.scss';

function swarm(spec: Particles, artwork: AppearanceProfile['artwork'], intensity: number) {
  const image = sprite(spec, artwork);
  const rain = spec.kind === 'rain', petals = spec.kind === 'petals', glow = spec.kind === 'fireflies';
  const up = glow || spec.kind === 'sparks';
  const particles = Array.from({ length: Math.ceil((spec.count ?? 32) * intensity) }, () => ({
    x: Math.random(), y: Math.random(), phase: Math.random() * Math.PI * 2,
    size: sample(spec.size, petals || rain || glow ? 9 : 2, petals || rain || glow ? 23 : 7),
    speed: sample(spec.speed, rain ? 220 : glow ? 3 : 15, rain ? 430 : glow ? 12 : 54),
    alpha: sample(spec.opacity, .32, .88),
  }));
  return (ctx: CanvasRenderingContext2D, w: number, h: number, t: number, px: number, py: number) => {
    for (const p of particles) {
      const phase = p.phase + t * (1 + p.size * .02);
      const drift = t * (spec.wind ?? (rain ? -.3 : .14)) * p.speed + Math.sin(phase) * (spec.sway ?? (rain ? 0 : .65)) * 24;
      const wrap = (n: number) => n - Math.floor(n);
      let x = wrap(p.x + drift / (w + 2*p.size)) * (w + 2*p.size) - p.size;
      let y = wrap(p.y + (up ? -1 : 1) * t*p.speed / (h + 2*p.size)) * (h + 2*p.size) - p.size;
      if (spec.interaction) {
        const dx = x - px, dy = y - py, distance = Math.hypot(dx, dy);
        const influence = Math.max(0, 1 - distance / 140) ** 2 * (spec.interaction === 'attract' ? -1 : 1.8);
        x += dx * influence;
        y += dy * influence;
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
  let period = 1000/30, slow = 0, x = -500, y = -500, dx = 0, dy = 0;
  const draws = layers.map(layer => createLayer(layer, artwork, intensity, request));
  function request() {
    if (!frame && visible && windowVisible && !doc.hidden && width && height) frame = win.requestAnimationFrame(draw);
  }
  function draw(now: number) {
    frame = 0;
    const moving = !reduced.matches;
    if (moving && animate && last && now - last < period - 1) { request(); return; }
    if (last && now - last > period * 1.8 && ++slow >= 8) { period = Math.min(1000/15, period*1.25); slow = 0; }
    if (moving) t += last ? Math.min(100, now-last)/1000 : 0;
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
      draws[i](ctx, width, height, moving ? t : 0, x, y);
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
  function leave() { x = y = -500; request(); }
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
