import { getWallpaperFps, subscribeAppSettings } from './app-settings';

// All desktop portals belong to the same renderer. Keep one deadline across
// displays, with at most one outstanding frame per wallpaper iframe.
const clients = new Set<MessagePort>();
const waiting = new Set<MessagePort>();
let fps = 0;
let due = 0;
let timer: number | undefined;
let unsubscribe: (() => void) | undefined;

function tick() {
  timer = undefined;
  const now = performance.now();
  const period = 1000 / fps;
  due = Math.max(due + period, now + period / 2);
  for (const port of waiting) port.postMessage({ wallpaperTick: true });
  waiting.clear();
}

function configure() {
  const rate = Number(getWallpaperFps());
  if (rate === fps) return;
  fps = rate;
  due = 0;
  window.clearTimeout(timer);
  timer = undefined;
  waiting.clear();
  for (const port of clients) port.postMessage({ wallpaperFps: fps });
}

export function connectWallpaperClock(port: MessagePort) {
  if (!clients.size) {
    configure();
    unsubscribe = subscribeAppSettings(configure);
  }
  clients.add(port);
  port.postMessage({ wallpaperFps: fps });
  return () => {
    clients.delete(port);
    waiting.delete(port);
    if (!clients.size) {
      unsubscribe?.();
      window.clearTimeout(timer);
      timer = undefined;
      due = 0;
    }
  };
}

export function requestWallpaperFrame(port: MessagePort) {
  if (!fps || !clients.has(port)) return;
  waiting.add(port);
  if (timer !== undefined) return;
  const now = performance.now();
  if (due < now) due = now;
  timer = window.setTimeout(tick, Math.ceil(due - now));
}
