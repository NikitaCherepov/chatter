import { objectInteractions } from './object-interactions';
import { projection, project } from './spatial';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { loadLibrary, loadNamedLibraries, themeLibrary } from './theme-libraries';
import type { Scene, EffectEvent, Point, Anchor } from '../renderer/lib/native-effect-scene';
import { layerEvents } from './layer-events';
import { cardControls } from './card-tree';
import { widgetController } from './widget-definition';
import type { Surface } from '../renderer/lib/native-effect-runtime';
import type { Interaction, Proximity } from '../renderer/lib/native-effect-interaction';
import { InteractionPlane, windowAttachments } from './attached-window';
import { spatialObject } from './spatial-object';
import { prepareExternalControls, effectWorld, worldPublisher, type WorldAnchor, type WorldObject } from './effect-world';
import type { EffectTarget } from '../renderer/lib/native-effect-targets';
import { effectSdk } from './effect-sdk';
import { effectTools } from './effect-tools';
import { createCrowd } from './crowd';
import { createPhysics } from './physics';
import { localGrid, localMap, localTrips } from './local-space';
import type { GridOptions } from './grid-route';
import { createBehavior, type BehaviorOptions } from './behavior';
import { frameStart, frameEnd, measureEffects } from './effect-metrics';
import { pixelCanvasHook } from './pixel-canvas';
import { useWorkerTask } from './worker-task';
import { useComputeWorker } from './compute-worker';
import { wallpaperClock } from './wallpaper-clock';

// Runs only in the opaque-origin effect frame. The parent owns the scene.
const observers = new Set<() => void>();
function expose(api: object) {
  Object.assign(window, api);
  Object.assign((window as typeof window & { __effectSdk: object }).__effectSdk, api);
}
const frames = new Set<(scene: Scene, dt: number) => void>();
let scene: Scene;
// Keep a stable snapshot for components that only read layout or colors.
// useFrame, getScene and useCursor always see the latest pointer position.
let layoutScene: Scene;
const subscribe = (notify: () => void) => {
  observers.add(notify);
  return () => { observers.delete(notify); };
};
function useScene() {
  const readsCursor = React.useRef(false);
  const snapshot = React.useSyncExternalStore(subscribe, () => readsCursor.current ? scene : layoutScene);
  return React.useMemo(() => ({
    ...snapshot,
    get cursor() {
      readsCursor.current = true;
      return snapshot.cursor;
    },
  }), [snapshot]);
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
const toScreen = (p: Point) => project(toWindow(p), scene.view);
const fromScreen = <T extends Point>(p: T) => translate(project(p, scene.view, true), scene.origin, -1);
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

// Allocated only in the single workspace frame of themes exporting Runtime.
function controller(port: MessagePort, targets: EffectTarget[], sdk: ReturnType<typeof effectSdk>, instanceId?: string) {
  let viewport: WorldAnchor['rect'] | undefined;
  const surfaces = new Map<number, Surface>();
  let previous: string | undefined;
  let geometry: WorldAnchor[] = [], objects: WorldAnchor[] = [], world: WorldAnchor[] = [];
  let screens: import('../renderer/lib/native-effect-runtime').ScreenUpdate | undefined;
  const getWorld = () => world;
  const subscriptions = new Map<object, true | number>();
  let rows: import('../renderer/lib/external-controls').ControlRow[] = [];
  let controls: WorldAnchor[] = [];
  function syncRequests() {
    const ids = [...new Set(subscriptions.values())];
    port.postMessage({ externalControls: ids.includes(true) ? true : ids });
  }
  function useWorld(options?: { externalControls?: boolean | { windowId: number } }) {
    const opt = options?.externalControls;
    const target = opt === true ? true : opt ? opt.windowId : undefined;
    React.useEffect(() => {
      if (target === undefined) return;
      const key = {};
      subscriptions.set(key, target);
      syncRequests();
      return () => { subscriptions.delete(key); syncRequests(); };
    }, [target]);
    return React.useSyncExternalStore(subscribe, getWorld);
  }
  const windows = () => screens?.windows ?? [];
  const windowAt = (x: number, y: number) => windows().find(({ visible, rect: r }) =>
    visible && x >= r.x && y >= r.y && x < r.x + r.width && y < r.y + r.height);
  function useAnchor(id?: number) {
    return React.useSyncExternalStore(subscribe, () => id == null ? undefined : world.find(a => a.id === id));
  }
  function publish(value: unknown) {
    const snapshot = JSON.stringify(value);
    if (!snapshot || snapshot.length > 65536) throw Error('publish expects up to 65536 JSON characters');
    if (snapshot === previous) return;
    previous = snapshot;
    shared = JSON.parse(snapshot);
    port.postMessage({ snapshot });
    for (const notify of observers) notify();
  }
  const publisher = worldPublisher(port);
  const actions = objectInteractions(subscribe);
  const { useInteractions } = actions;
  function useWorldObject(spec: WorldObject | null) {
    const id = spec?.id;
    React.useLayoutEffect(() => () => { if (id !== undefined) publisher.removeObject(id); }, [id]);
    React.useLayoutEffect(() => { if (spec) publisher.publishObject(spec); });
  }
  const map = effectWorld(getWorld, subscribe, targets, sdk?.navigate ?? (async () => { throw Error('runtime_unavailable'); }),
    windows, () => screens?.displays ?? [], animate);
  Object.assign(map.world, publisher, {
    moveWindow: sdk?.moveWindow ?? (async () => false),
    minimizeWindow: sdk?.minimizeWindow ?? (async () => false),
    maximizeWindow: sdk?.maximizeWindow ?? (async () => false),
    restoreWindow: sdk?.restoreWindow ?? (async () => false),
    resizeWindow: sdk?.resizeWindow ?? (async () => false),
    status: () => ({ desktop: !!screens?.desktop, tracking: !!screens?.tracking }),
    windowAt,
  });
  Object.assign(map.ui, {
    transform: ({ surface, id }: Anchor & { surface: number }, pose: import('../renderer/lib/message-transforms').MessagePose) =>
      port.postMessage({ transform: { surface, id, pose } }),
    release: ({ surface, id }: Anchor & { surface: number }) =>
      port.postMessage({ transform: { surface, id, pose: null } }),
  });
  function useSpace({ width, height, cellSize, obstacles, areas, costs }: GridOptions) {
    const [trips] = React.useState(() => localTrips(animate));
    // Inline shape literals are common in components that render on every move.
    // Keep typed tile arrays out of JSON and retain the map across camera changes.
    const geometry = React.useMemo(() => JSON.stringify([obstacles, areas]), [obstacles, areas]);
    const previous = React.useRef<ArrayLike<number> | undefined>(undefined);
    const tiles = React.useMemo(() => {
      const last = previous.current;
      if (!costs || !last || costs.length !== last.length) return costs;
      for (let i = 0; i < costs.length; i++) if (costs[i] !== last[i]) return costs;
      return last;
    }, [costs]);
    const map = React.useMemo(() => localMap({ width, height, cellSize, obstacles, areas, costs: tiles }),
      [width, height, cellSize, geometry, tiles]);
    React.useLayoutEffect(() => { previous.current = tiles; trips.mount(map); }, [map, trips, tiles]);
    React.useLayoutEffect(() => trips.dispose, [trips]);
    const placement = React.useSyncExternalStore(subscribe, () => scene.widgetViewport);
    const view = React.useSyncExternalStore(subscribe, () => scene.widgetViewport ?? viewport);
    return React.useMemo(() => ({ ...map.api, get viewport() { return scene.widgetViewport ?? viewport; },
      onDesktop: !!placement, [localGrid]: trips.grid, travelTo: trips.travelTo }), [map, trips, view, placement]);
  }
  expose({ getWorld, useWorld, useSpace, useWorldObject, useInteractions, useBehavior, useNeeds, publish, world: map.world, ui: map.ui });
  function updateWorld({ surfaceUpdate: update, surfaceRemoved: removed, reason, targets, screenUpdate, worldObjects, externalControls }: {
    reason?: 'chat-changed' | 'surface-closed';
    surfaceUpdate?: Surface; surfaceRemoved?: number; targets?: EffectTarget[];
    externalControls?: typeof rows; screenUpdate?: typeof screens; worldObjects?: WorldAnchor[];
  }) {
    map.invalidate();
    if (targets) map.updateTargets(targets);
    if (worldObjects) {
      objects = worldObjects;
      actions.sync(objects);
    }
    if (!externalControls && !screenUpdate && !update && removed === undefined) {
      world = [...geometry, ...objects];
      return;
    }
    if (screenUpdate) screens = screenUpdate;
    if (externalControls) rows = externalControls;
    if (screenUpdate || externalControls) {
      if (!screens?.desktop || !screens.tracking) rows = [];
      controls = rows.length ? prepareExternalControls(rows.flatMap(({ id, windowId, role, rect: local }) => {
        const parent = windows().find(w => w.id === windowId && w.kind === 'external');
        if (!parent) return [];
        const rect = { ...local, x: parent.rect.x + local.x, y: parent.rect.y + local.y };
        return [{ id, seed: id, windowId, kind: 'external-control', surface: 0, rect, contentRect: rect,
          hasBackground: false, properties: { role }, collidable: true }];
      }), windows(), screens?.displays ?? []) : [];
    }
    if (update) {
      surfaces.set(update.surface, update);
      map.surfaceState(update.surface, undefined, update.rowChanges);
    }
    if (removed !== undefined) {
      surfaces.delete(removed);
      map.surfaceState(removed, reason ?? 'surface-hidden');
    }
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
    geometry = [...byId.values(), ...(screens?.widgets ?? []), ...controls];
    if (instanceId) {
      // Select by host identity, even with multiple copies of the same card.
      // Moving a different object must not rerender every resident.
      const box = geometry.find(a => a.kind === 'widget' && a.instanceId === instanceId && a.visible !== false)?.rect;
      if (!box || !viewport || box.x !== viewport.x || box.y !== viewport.y
        || box.width !== viewport.width || box.height !== viewport.height) viewport = box;
    }
    world = objects.length ? [...geometry, ...objects] : geometry;
  }
  function animate(step: (dt: number, reduced: boolean) => void) {
    return subscribeFrame((scene, dt) => step(dt, scene.reducedMotion));
  }
  return { useActions: actions.useActions, updateWorld, publish, windows, windowAt, useAnchor, useWorldObject, contacts: map.contacts, getWorld, displays: map.world.displays,
    animate, findInteraction: map.world.findInteraction, reserveInteraction: map.world.reserveInteraction,
    query: map.world.query, searchSteps: map.searchSteps, planRoute: map.world.planRoute, liveAnchor: map.liveAnchor, resolveGoal: map.resolveGoal };
}
function subscribeFrame(tick: (scene: Scene, dt: number) => void) {
  frames.add(tick);
  requestFrame();
  return () => { frames.delete(tick); };
}
type FrameInterval = number | ((scene: Scene) => number);
function useFrame(draw: (scene: Scene, dt: number) => void, interval: FrameInterval = 0) {
  const ref = React.useRef({ draw, interval });
  ref.current = { draw, interval };
  React.useEffect(() => {
    let elapsed = 0;
    const run: typeof draw = (state, dt) => {
      const { interval, draw } = ref.current;
      elapsed += dt;
      const minimum = typeof interval === 'function' ? interval(state) : interval;
      if (minimum === Infinity || (!state.reducedMotion && elapsed < minimum)) return;
      const delta = elapsed;
      elapsed = 0;
      draw(state, delta);
    };
    return subscribeFrame(run);
  }, []);
}
function useNeeds(needs: NonNullable<BehaviorOptions['needs']>) {
  return useBehavior({ needs }).needs;
}
function useBehavior(options: BehaviorOptions = {}) {
  const latest = React.useRef(options);
  latest.current = options;
  const time = React.useRef(0);
  const [runner] = React.useState(() => createBehavior(() => latest.current, () => latest.current.clock?.() ?? time.current));
  const manual = !!options.clock;
  React.useLayoutEffect(() => {
    runner.mount();
    return runner.dispose;
  }, [runner]);
  React.useEffect(() => {
    if (manual) return;
    const tick = (state: Scene, dt: number) => {
      if (state.reducedMotion || !state.intensity) return;
      time.current += dt * state.intensity;
      runner.api.step();
    };
    return subscribeFrame(tick);
  }, [runner, manual]);
  return runner.api;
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

function interactions(port: MessagePort, content: boolean, layer: string,
  events: ReturnType<typeof layerEvents> | undefined, controlsWorld: boolean) {
  const handlers = new Map<number, (event: Interaction) => void>();
  const proximityHandlers = new Map<number, (event: Proximity) => void>();
  // Keep the initiating callback alive if its projection unmounts on a monitor boundary.
  let capture: { event: Interaction; handle: (event: Interaction) => void } | undefined;
  let sequence = 0;
  type Rect = Point & { width: number; height: number; windowId?: number; proximity?: number; passive?: boolean };
  function useInteraction(target: React.RefObject<Element | null> | (() => Rect | null), handler: (event: Interaction) => void,
    proximity?: number, onProximity?: (event: Proximity) => void, passive?: boolean) {
    const [id] = React.useState(() => ++sequence);
    const plane = React.useContext(InteractionPlane);
    const last = React.useRef<Rect | null>(null);
    const latest = React.useRef(handler);
    latest.current = handler;
    const observer = React.useRef(onProximity);
    observer.current = onProximity;
    React.useLayoutEffect(() => {
      handlers.set(id, event => latest.current(event));
      proximityHandlers.set(id, event => observer.current?.(event));
      return () => {
        proximityHandlers.delete(id);
        handlers.delete(id);
        last.current = null;
        port.postMessage({ zone: { id } });
      };
    }, [id]);
    // Measure after draws on the existing clock. Static objects send no repeated updates.
    function measure() {
      const manual = typeof target === 'function';
      const box = manual ? (plane === null ? null : target()) : target.current?.getBoundingClientRect();
      const prev = last.current;
      if (!box || !box.width || !box.height) {
        if (prev) port.postMessage({ zone: { id } });
        last.current = null;
        return;
      }
      const { x, width, height } = box;
      const y = box.y + (manual && content ? scene.scrollTop : 0);
      const windowId = manual ? (box as Rect).windowId ?? plane ?? undefined :
        Number(target.current?.closest('[data-effect-window]')?.getAttribute('data-effect-window')) || undefined;
      if (prev && prev.x === x && prev.y === y && prev.width === width && prev.height === height && prev.windowId === windowId
        && prev.proximity === proximity && prev.passive === passive) return;
      last.current = { x, y, width, height, windowId, proximity, passive };
      port.postMessage({ zone: { id, ...last.current } });
    }
    React.useLayoutEffect(measure);
    useFrame(measure);
  }
  // Use one world-space rectangle for presentation and hit testing. The same
  // component can be exported on both layers, including across monitor seams.
  function WorldView({ bounds, interaction, children }: React.PropsWithChildren<{ bounds: Rect; interaction?: string }>) {
    const { desktop, width, height } = useScene();
    const viewport = project({ ...scene.origin, width, height }, scene.view);
    const box = layer === 'DesktopOverlay' || !desktop
      ? projection(bounds, viewport, scene.view?.scale) : undefined;
    useInteraction(() => box && interaction ? box : null, event => {
      if (!interaction || !events) return;
      const scale = scene.view?.scale ?? 1;
      const point = toScreen({ x: event.x, y: event.y });
      void events.emit(interaction, { ...event, ...point, dx: event.dx * scale, dy: event.dy * scale },
        controlsWorld ? { surface: scene.surface, layer } : undefined);
    });
    if (!box) return null;
    return <div style={{ position: 'absolute', left: 0, top: 0, width: box.width, height: box.height,
      transform: 'translate3d(' + box.x + 'px,' + box.y + 'px,0)' }}>{children}</div>;
  }
  expose({ WorldView });
  const navigate = (type: string, sectionId?: string) => port.postMessage({ navigate: { type, sectionId } });
  expose({ useInteraction, getInteraction: () => capture ? { ...capture.event } : null,
    openSettings: (section?: string) => navigate('openSettings', section),
    openLibrary: () => navigate('openLibrary'), openConversation: () => navigate('openConversation') });
  function receive(event: Interaction) {
    const handle = capture?.event.id === event.id ? capture.handle : handlers.get(event.id);
    if (!handle) return;
    if (event.type === 'down' || event.type === 'drag') capture = { event: { ...event }, handle };
    else if (event.type === 'up' || event.type === 'cancel') capture = undefined;
    handle(event);
  }
  return { useInteraction, receive, proximity({ id, ...event }: Proximity & { id: number }) { proximityHandlers.get(id)?.(event); } };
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
    const start = frameStart();
    for (const draw of frames) draw(scene, last ? Math.min((now - last) / 1000, .05) : 0);
    frameEnd(start);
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
  const clock = event.data.wallpaper ? wallpaperClock(() => port.postMessage({ wallpaperRequest: true })) : undefined;
  const controlsWorld = runtime && layer === 'WindowOverlay' && event.data.controller !== false;
  const sdk = effectSdk(port, !!controlsWorld && tools, initial.visible || !!initial.widgetVisible);
  const control = controlsWorld ? controller(port, event.data.targets ?? [], sdk, event.data.instanceId) : undefined;
  const events = runtime ? layerEvents(port) : undefined;
  if (events) expose({ useEvent: events.useEvent, emit: events.emit, defineWidget: widgetController(events.useEvent, control?.publish) });
  const toolCall = control ? effectTools(port, tools && !event.data.preview) : undefined;
  const interact = interactions(port, layer === 'ContentOverlay', layer, events, controlsWorld);
  const settings = layer === 'SettingsOverlay';
  let visitors = 0;
  function visitSettings() {
    if (++visitors === 1) port.postMessage({ visitingSettings: true });
    return () => { if (--visitors === 0) port.postMessage({ visitingSettings: false }); };
  }
  const attach = layer === 'DesktopOverlay' || layer === 'WindowOverlay' || settings
    ? windowAttachments(port, layer === 'DesktopOverlay', useScene, fromScreen) : undefined;
  if (attach) expose({ AttachedWindow: attach.AttachedWindow, SpatialObject: spatialObject({
    events: settings ? undefined : events, controller: controlsWorld, desktop: layer === 'DesktopOverlay', useScene, subscribe, useInteraction: interact.useInteraction,
    toScreen, fromScreen, control, AttachedWindow: attach.AttachedWindow, visitSettings,
  }) });
  const assets = Object.fromEntries(Object.entries(images as Record<string, Blob>).map(([k, v]) => [k, URL.createObjectURL(v)]));
  Object.assign(window, { React });
  expose({ createCrowd, createPhysics, useScene, useAnchors, useCursor, useFrame, useComputeWorker, useWorkerTask, usePixelCanvas: pixelCanvasHook(useFrame), usePointer, useScroll, useMessageEvents, useArrival, getScene: () => scene,
    Attached, toWindow, toLocal, toScreen, fromScreen, useShared, getShared: () => shared, asset: (file: string) => assets[file] });
  layoutScene = scene = initial;
  port.onmessage = ({ data }) => {
    if (typeof data.probe === 'number') return port.postMessage({ alive: data.probe });
    if (typeof data.measureEffects === 'boolean') return measureEffects(data.measureEffects ? port : undefined);
    if (clock && typeof data.wallpaperFps === 'number') return clock.setFps(data.wallpaperFps);
    if (clock && data.wallpaperTick) return clock.tick();
    if (clock && typeof data.wallpaperPaused === 'boolean') {
      clock.setPaused(data.wallpaperPaused);
      if (clock.paused) port.postMessage({ wallpaperHeld: true });
      else {
        for (const notify of observers) notify();
        requestFrame();
      }
      return;
    }
    if (data.sdk) return sdk?.receive(data.sdk, data.value);
    if (data.layerEvent || data.emitted) return events?.receive(data);
    if (data.interaction) return interact.receive(data.interaction);
    if (data.proximity) return interact.proximity(data.proximity);
    if (data.attachment) return attach?.receive(data.attachment);
    if (data.toolCall) return void toolCall?.(data.toolCall);
    if (data.event) {
      for (const receive of listeners) receive(data.event);
      return;
    }
    if (data.screenUpdate || data.surfaceUpdate || data.surfaceRemoved !== undefined || data.targets || data.worldObjects || data.externalControls) {
      if (data.screenUpdate && scene.keepAlive !== data.keepAlive) layoutScene = scene = { ...scene, keepAlive: data.keepAlive };
      control?.updateWorld(data);
    } else if (data.snapshot !== undefined) shared = JSON.parse(data.snapshot);
    else {
      scene = { ...scene, ...data };
      if (!('cursor' in data) || Object.keys(data).length !== 1) layoutScene = scene;
    }
    if (data.visible !== undefined || data.widgetVisible !== undefined)
      sdk?.receive('visible', scene.visible || !!scene.widgetVisible);
    if (clock?.paused) return;
    if (!scene.visible && !scene.keepAlive) {
      cancelAnimationFrame(frame);
      frame = last = 0;
    }
    for (const notify of observers) notify();
    requestFrame();
  };
  const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
  try {
    if (event.data.controllerCard && control && events) {
      await loadLibrary('card');
      const { controllerView } = (window as Window & typeof globalThis & {
        ChatterCard: typeof import('./controller-view');
      }).ChatterCard;
      const card = controllerView(port, report);
      expose({ ...Object.fromEntries(cardControls.map(name => [name, name])), useWidget: card.useWidget,
        defineWidget: widgetController(events.useEvent, control.publish, () => card) });
    }
    if (libraries.length) {
      await loadNamedLibraries(libraries);
      Object.assign(window, { __effectLibraries: Object.fromEntries(libraries.map((name: string) => {
        const module = themeLibrary(name);
        return [name, name === 'gsap' ? { ...module, __esModule: true, default: module.gsap } : module];
      })) });
    }
    const mod = await import(/* @vite-ignore */ url);
    // A widget preview has one viewport. Avoid mounting the same view twice
    // when the project aliases one component for both window and desktop.
    const Effect = event.data.controllerOnly || event.data.preview && layer === 'DesktopOverlay' && mod.DesktopOverlay === mod.WindowOverlay
      ? null : mod[layer] ?? (layer === 'Foreground' ? mod.default : null);
    const Runtime = control && (mod.SharedRuntime ?? mod.Runtime);
    // Child layout effects subscribe before the parent signals readiness.
    function Mounted({ children }: React.PropsWithChildren) {
      control?.useActions();
      React.useLayoutEffect(() => { port.postMessage({ ready: true }); }, []);
      return children;
    }
    createRoot(document.getElementById('root')!, { onUncaughtError: report }).render(
      <Mounted>
        {/* A controller-only frame must stay transparent even when its card imports CSS. */}
        {Effect && event.data.css && <style>{event.data.css}</style>}
        {layer === 'ContentOverlay' ? <ContentView><Effect /></ContentView> :
          <>{Runtime && <Runtime />}{Effect && <Effect />}</>}
      </Mounted>
    );
  } catch (error) {
    report(error);
  } finally {
    URL.revokeObjectURL(url);
  }
}, { once: true });
