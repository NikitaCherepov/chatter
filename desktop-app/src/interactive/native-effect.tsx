import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { loadNamedLibraries, themeLibrary } from './theme-libraries';
import type { Scene, EffectEvent, Point, Anchor } from '../renderer/lib/native-effect-scene';
import type { LayerEvent, LayerTarget, Surface } from '../renderer/lib/native-effect-runtime';
import type { Interaction } from '../renderer/lib/native-effect-interaction';
import { windowAttachments } from './attached-window';
import { effectWorld } from './effect-world';
import type { EffectTarget } from '../renderer/lib/native-effect-targets';
import { effectSdk } from './effect-sdk';
import { effectTools } from './effect-tools';

// Runs only in the opaque-origin effect frame. The parent owns the scene.
const observers = new Set<() => void>();
const frames = new Set<(scene: Scene, dt: number) => void>();
let scene: Scene;
const subscribe = (notify: () => void) => {
  observers.add(notify);
  return () => { observers.delete(notify); };
};
function useScene() {
  return React.useSyncExternalStore(subscribe, () => scene);
}
function useAnchors(kind?: string) {
  const anchors = React.useSyncExternalStore(subscribe, () => scene.anchors);
  return React.useMemo(() => kind ? anchors.filter(a => a.kind === kind) : anchors, [anchors, kind]);
}
function useCursor() {
  return React.useSyncExternalStore(subscribe, () => scene.cursor);
}

function translate<T extends Point>(p: T, origin: Point, sign = 1): T {
  return { ...p, x: p.x + sign * origin.x, y: p.y + sign * origin.y };
}
const toWindow = (p: Point) => translate(p, scene.origin);
function project<T extends Point>(p: T, view?: Scene['view'], inverse = false): T {
  if (!view) return p;
  const scale = inverse ? 1 / view.scale : view.scale;
  const offset = inverse ? -scale : 1;
  const result = { ...p, x: p.x * scale + view.x * offset, y: p.y * scale + view.y * offset };
  if ('width' in p && 'height' in p) Object.assign(result, { width: Number(p.width) * scale, height: Number(p.height) * scale });
  return result;
}
const toScreen = (p: Point) => project(toWindow(p), scene.view);
const fromScreen = (p: Point) => toLocal(project(p, scene.view, true));
const toLocal = (p: Point) => translate(p, scene.origin, -1);

// Keep the full document transparent. Only the viewport-sized subtree draws.
// React commits its offset and the new local anchors together. In between commits
// Chromium scrolls the previous drawing along with the messages.
function ContentView({ children }: React.PropsWithChildren) {
  const top = React.useSyncExternalStore(subscribe, () => scene.scrollTop);
  const height = React.useSyncExternalStore(subscribe, () => scene.height);
  return <div style={{ position: 'absolute', top, width: '100%', height }}>{children}</div>;
}

function Attached({ anchor, point, x = 0, y = 0, content = false, children }: React.PropsWithChildren<{
  anchor?: number | Anchor; point?: Point; x?: number; y?: number; content?: boolean;
}>) {
  const id = typeof anchor === 'number' ? anchor : anchor?.id;
  const origin = React.useSyncExternalStore(subscribe, () => scene.origin);
  const target = useAnchors().find(a => a.id === id);
  const r = content ? target?.contentRect : target?.rect;
  const p = r ? { x: r.x + r.width * x, y: r.y + r.height * y } : point && translate(point, origin, -1);
  if (!p) return null;
  return <div style={{ position: 'absolute', left: p.x, top: p.y }}>{children}</div>;
}

let shared: unknown = null;
const useShared = () => React.useSyncExternalStore(subscribe, () => shared);

// Messages share the scene's ordered port but never become React snapshots.
function layerEvents(port: MessagePort) {
  type Listener = (payload: unknown, source: LayerEvent['source']) => void;
  const subscriptions = new Map<string, Set<Listener>>();
  const pending = new Map<number, (accepted: number) => void>();
  let sequence = 0;
  function useEvent(name: string, handler: Listener) {
    const ref = React.useRef(handler);
    ref.current = handler;
    React.useLayoutEffect(() => {
      const receive: Listener = (payload, source) => ref.current(payload, source);
      const group = subscriptions.get(name) ?? new Set<Listener>();
      if (!group.size) {
        subscriptions.set(name, group);
        port.postMessage({ listen: name, enabled: true });
      }
      group.add(receive);
      return () => {
        group.delete(receive);
        if (!group.size) {
          subscriptions.delete(name);
          port.postMessage({ listen: name, enabled: false });
        }
      };
    }, [name]);
  }
  function emit(name: string, payload: unknown = null, target?: LayerTarget) {
    const json = JSON.stringify(payload);
    if (!name || name.length > 128 || !json || json.length > 65536) throw Error('Invalid event name or payload');
    if (pending.size >= 64) return Promise.resolve(0);
    const id = ++sequence;
    port.postMessage({ emit: { id, name, json, target } });
    return new Promise<number>(resolve => pending.set(id, resolve));
  }
  Object.assign(window, { useEvent, emit });
  return ({ layerEvent, emitted, accepted }: { layerEvent?: LayerEvent; emitted?: number; accepted: number }) => {
    if (layerEvent) {
      const group = subscriptions.get(layerEvent.name);
      if (!group) return;
      const payload = JSON.parse(layerEvent.json);
      for (const receive of group) receive(payload, layerEvent.source);
    } else if (emitted) {
      pending.get(emitted)?.(accepted);
      pending.delete(emitted);
    }
  };
}

// Allocated only in the single workspace frame of themes exporting Runtime.
function controller(port: MessagePort, targets: EffectTarget[], sdk: ReturnType<typeof effectSdk>) {
  const surfaces = new Map<number, Surface>();
  let previous: string | undefined;
  let world: (Anchor & { surface: number; windowId?: number })[] = [];
  let screens: import('../renderer/lib/native-effect-runtime').ScreenUpdate | undefined;
  const getWorld = () => world;
  const useWorld = () => React.useSyncExternalStore(subscribe, getWorld);
  function publish(value: unknown) {
    const snapshot = JSON.stringify(value);
    if (!snapshot || snapshot.length > 65536) throw Error('publish expects up to 65536 JSON characters');
    if (snapshot === previous) return;
    previous = snapshot;
    shared = JSON.parse(snapshot);
    port.postMessage({ snapshot });
    for (const notify of observers) notify();
  }
  const map = effectWorld(getWorld, subscribe, targets, sdk?.navigate ?? (async () => { throw Error('runtime_unavailable'); }));
  Object.assign(map.world, {
    windows: () => screens?.windows ?? [],
    moveWindow: sdk?.moveWindow ?? (async () => false),
    minimizeWindow: sdk?.minimizeWindow ?? (async () => false),
    maximizeWindow: sdk?.maximizeWindow ?? (async () => false),
    restoreWindow: sdk?.restoreWindow ?? (async () => false),
    resizeWindow: sdk?.resizeWindow ?? (async () => false),
    displays: () => screens?.displays ?? [],
    status: () => ({ desktop: !!screens?.desktop, tracking: !!screens?.tracking }),
    windowAt: (x: number, y: number) => screens?.windows.find(({ visible, rect: r }) =>
      visible && x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height),
  });
  Object.assign(map.ui, {
    transform: ({ surface, id }: Anchor & { surface: number }, pose: import('../renderer/lib/message-transforms').MessagePose) =>
      port.postMessage({ transform: { surface, id, pose } }),
    release: ({ surface, id }: Anchor & { surface: number }) =>
      port.postMessage({ transform: { surface, id, pose: null } }),
  });
  Object.assign(window, { getWorld, useWorld, publish, world: map.world, ui: map.ui });
  return (update?: Surface, removed?: number, catalog?: EffectTarget[], layout?: typeof screens) => {
    if (layout) screens = layout;
    if (catalog) {
      map.updateTargets(catalog);
      world = world.slice(); // Refresh useWorld subscribers even if only availability changed.
      return;
    }
    if (update) surfaces.set(update.surface, update);
    if (removed !== undefined) surfaces.delete(removed);
    const byId = new Map<number, typeof world[number]>();
    for (const { anchors, origin, surface, kind } of surfaces.values()) {
      const view = screens?.views[surface];
      if (screens?.windows.length && (!view || !screens.windows.some(w => w.id === view.id && w.visible))) continue;
      for (const a of anchors) {
        // Prefer the dedicated layer when two observers see the same header.
        if (byId.has(a.id) && (kind === 'chat' || (kind === 'WindowOverlay' && a.kind.startsWith('settings')))) continue;
        byId.set(a.id, { ...a, surface, windowId: view?.id, rect: project(translate(a.rect, origin), view),
          contentRect: project(translate(a.contentRect, origin), view) });
      }
    }
    world = [...byId.values(), ...(screens?.widgets ?? [])];
  };
}
function useFrame(draw: (scene: Scene, dt: number) => void) {
  const ref = React.useRef(draw);
  ref.current = draw;
  React.useEffect(() => {
    const run: typeof draw = (state, dt) => ref.current(state, dt);
    frames.add(run);
    requestFrame();
    return () => { frames.delete(run); };
  }, []);
}
const listeners = new Set<(event: EffectEvent) => void>();
type Signal<K extends EffectEvent['kind']> = Extract<EffectEvent, { kind: K }>;
function useSignal<K extends EffectEvent['kind']>(kind: K, handler: (event: Signal<K>) => void) {
  const ref = React.useRef(handler);
  ref.current = handler;
  React.useEffect(() => {
    const receive = (event: EffectEvent) => {
      if (event.kind === kind) ref.current(event as Signal<K>);
    };
    listeners.add(receive);
    return () => { listeners.delete(receive); };
  }, [kind]);
}
const usePointer = (handler: (event: Signal<'pointer'>) => void) => useSignal('pointer', handler);
const useScroll = (handler: (event: Signal<'scroll'>) => void) => useSignal('scroll', handler);
const useMessageEvents = (handler: (event: Signal<'message'>) => void) => useSignal('message', handler);

function interactions(port: MessagePort, content: boolean) {
  const handlers = new Map<number, (event: Interaction) => void>();
  // Keep the initiating callback alive if its projection unmounts on a monitor boundary.
  let capture: { event: Interaction; handle: (event: Interaction) => void } | undefined;
  let sequence = 0;
  type Rect = Point & { width: number; height: number; windowId?: number };
  function useInteraction(target: React.RefObject<Element | null> | (() => Rect | null), handler: (event: Interaction) => void) {
    const [id] = React.useState(() => ++sequence);
    const last = React.useRef<Rect | null>(null);
    const latest = React.useRef(handler);
    latest.current = handler;
    React.useLayoutEffect(() => {
      handlers.set(id, event => latest.current(event));
      return () => {
        handlers.delete(id);
        last.current = null;
        port.postMessage({ zone: { id } });
      };
    }, [id]);
    // Measure after draws on the existing clock. Static objects send no repeated updates.
    function measure() {
      const manual = typeof target === 'function';
      const box = manual ? target() : target.current?.getBoundingClientRect();
      const prev = last.current;
      if (!box || !box.width || !box.height) {
        if (prev) port.postMessage({ zone: { id } });
        last.current = null;
        return;
      }
      const { x, width, height } = box;
      const y = box.y + (manual && content ? scene.scrollTop : 0);
      const windowId = manual ? (box as Rect).windowId :
        Number(target.current?.closest('[data-effect-window]')?.getAttribute('data-effect-window')) || undefined;
      if (prev && prev.x === x && prev.y === y && prev.width === width && prev.height === height && prev.windowId === windowId) return;
      last.current = { x, y, width, height, windowId };
      port.postMessage({ zone: { id, ...last.current } });
    }
    React.useLayoutEffect(measure);
    useFrame(measure);
  }
  const navigate = (type: string, sectionId?: string) => port.postMessage({ navigate: { type, sectionId } });
  Object.assign(window, { useInteraction, getInteraction: () => capture ? { ...capture.event } : null,
    openSettings: (section?: string) => navigate('openSettings', section),
    openLibrary: () => navigate('openLibrary'), openConversation: () => navigate('openConversation') });
  return (event: Interaction) => {
    const handle = capture?.event.id === event.id ? capture.handle : handlers.get(event.id);
    if (!handle) return;
    if (event.type === 'down' || event.type === 'drag') capture = { event: { ...event }, handle };
    else if (event.type === 'up' || event.type === 'cancel') capture = undefined;
    handle(event);
  };
}

// Keep only active entrances. Share the frame clock and follow the bubble during scroll.
function useArrival(draw: (event: Signal<'message'> & { progress: number }) => void) {
  const ref = React.useRef(draw);
  ref.current = draw;
  const active = React.useRef(new Set<() => void>());
  React.useEffect(() => () => {
    for (const tick of active.current) frames.delete(tick);
    active.current.clear();
  }, []);
  useMessageEvents(event => {
    // The first text is a signal for live decorations, not a second arrival timeline.
    if (event.type === 'streamStart') return;
    const start = performance.now() + event.delay;
    const tick = () => {
      const elapsed = performance.now() - start;
      if (elapsed < 0 && !scene.reducedMotion && scene.visible) return;
      const progress = scene.reducedMotion || !scene.visible ? 1 : Math.min(1, elapsed / Math.max(1, event.duration));
      if (progress === 1) {
        frames.delete(tick);
        active.current.delete(tick);
      }
      const anchor = scene.anchors.find(a => a.id === event.anchor.id) ?? event.anchor;
      ref.current({ ...event, anchor, progress });
    };
    active.current.add(tick);
    frames.add(tick);
    requestFrame();
  });
}

let frame = 0, last = 0;
function requestFrame() {
  if (!frame && (scene.visible || scene.keepAlive) && frames.size) frame = requestAnimationFrame(now => {
    frame = 0;
    for (const draw of frames) draw(scene, last ? Math.min((now - last) / 1000, .05) : 0);
    last = now;
    if (!scene.reducedMotion) requestFrame();
  });
}

window.addEventListener('message', async event => {
  // A detached chat is a React portal. Its owning renderer sends the port.
  const owner = window.name === 'chatter-detached-effect' ? parent.opener : parent;
  if (!owner || event.source !== owner || !event.ports[0]) return;
  const port = event.ports[0];
  const report = (error: unknown) => port.postMessage(String(error).slice(0, 500));
  window.addEventListener('error', e => report(e.error || e.message));
  window.addEventListener('unhandledrejection', e => report(e.reason));
  const { code, layer, initial, images, libraries = [], runtime, tools } = event.data;
  const controlsWorld = runtime && layer === 'WindowOverlay' && event.data.controller !== false;
  const sdk = effectSdk(port, !!controlsWorld && tools, initial.visible);
  const updateWorld = controlsWorld ? controller(port, event.data.targets ?? [], sdk) : undefined;
  const receiveEvent = runtime ? layerEvents(port) : undefined;
  const toolCall = updateWorld ? effectTools(port, tools) : undefined;
  const interact = interactions(port, layer === 'ContentOverlay');
  const attach = layer === 'DesktopOverlay' || layer === 'WindowOverlay'
    ? windowAttachments(port, layer === 'DesktopOverlay', useScene, fromScreen) : undefined;
  const assets = Object.fromEntries(Object.entries(images as Record<string, Blob>).map(([k, v]) => [k, URL.createObjectURL(v)]));
  Object.assign(window, { React, useScene, useAnchors, useCursor, useFrame, usePointer, useScroll, useMessageEvents, useArrival, getScene: () => scene,
    Attached, toWindow, toLocal, toScreen, fromScreen, useShared, getShared: () => shared, asset: (file: string) => assets[file] });
  scene = initial;
  port.onmessage = ({ data }) => {
    if (data.sdk) return sdk?.receive(data.sdk, data.value);
    if (data.visible !== undefined) sdk?.receive('visible', data.visible);
    if (data.layerEvent || data.emitted) return receiveEvent?.(data);
    if (data.interaction) return interact(data.interaction);
    if (data.attachment) return attach?.(data.attachment);
    if (data.toolCall) return void toolCall?.(data.toolCall);
    if (data.event) {
      for (const receive of listeners) receive(data.event);
      return;
    }
    if (data.screenUpdate) {
      scene = { ...scene, keepAlive: data.keepAlive };
      updateWorld?.(undefined, undefined, undefined, data.screenUpdate);
    } else if (data.surfaceUpdate || data.surfaceRemoved !== undefined || data.targets) updateWorld?.(data.surfaceUpdate, data.surfaceRemoved, data.targets);
    else if (data.snapshot !== undefined) shared = JSON.parse(data.snapshot);
    else scene = { ...scene, ...data };
    if (!scene.visible && !scene.keepAlive) {
      cancelAnimationFrame(frame);
      frame = last = 0;
    }
    for (const notify of observers) notify();
    requestFrame();
  };
  const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
  try {
    if (libraries.length) {
      await loadNamedLibraries(libraries);
      Object.assign(window, { __effectLibraries: Object.fromEntries(libraries.map((name: string) => {
        const module = themeLibrary(name);
        return [name, name === 'gsap' ? { ...module, __esModule: true, default: module.gsap } : module];
      })) });
    }
    const mod = await import(/* @vite-ignore */ url);
    const Effect = mod[layer] ?? (layer === 'Foreground' ? mod.default : null);
    const Runtime = updateWorld && (mod.SharedRuntime ?? mod.Runtime);
    // Child layout effects subscribe before the parent signals readiness.
    function Mounted({ children }: React.PropsWithChildren) {
      React.useLayoutEffect(() => { port.postMessage({ ready: true }); }, []);
      return children;
    }
    createRoot(document.getElementById('root')!, { onUncaughtError: report }).render(
      <Mounted>{layer === 'ContentOverlay' ? <ContentView><Effect /></ContentView> :
        <>{Runtime && <Runtime />}{Effect && <Effect />}</>}</Mounted>
    );
  } catch (error) {
    report(error);
  } finally {
    URL.revokeObjectURL(url);
  }
}, { once: true });
