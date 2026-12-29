import { watchControls } from './external-controls';
import { CardTree } from '../../interactive/card-tree';
import type { MessagePose, MessageTransforms } from './message-transforms';
import type { EffectOverlay, Scene } from './native-effect-scene';

import { DESKTOP_PLANE, windowPlane } from './window-attachment';
import { desktopWidgetAnchors } from './widget-scene';
import type { ScreenState } from '../../main/effect-desktop';

export type ScreenUpdate = Pick<ScreenState, 'desktop' | 'tracking' | 'windows' | 'displays'> & {
  widgets: ReturnType<ReturnType<typeof desktopWidgetAnchors>>;
  views: Record<number, NonNullable<Scene['view']>>;
};
export type Surface = Pick<Scene, 'surface' | 'origin' | 'anchors' | 'rowChanges'> & {
  kind: EffectOverlay | 'chat';
};
export type LayerTarget = { chatId?: number; surface?: number; layer?: string };
export type LayerEvent = {
  name: string; json: string; source: { surface: number; layer: string };
};
type Destination = {
  surface: number; layer: string; controller: boolean; chatId?: number; port?: MessagePort;
  attachments?: Map<number, string>;
  widgetVisible?: boolean;
  wallpaperPaused?: boolean;
  ready: boolean; names: Set<string>; queue: { event: LayerEvent; expires: number }[];
};
const MAX_PENDING = 64;
const LIFETIME_MS = 10_000;
const validName = (name: unknown): name is string => typeof name === 'string' && name.length > 0 && name.length <= 128;
// Preserve the distinction between an omitted destination and a malformed one.
// In particular, {chatId: undefined, layer} must never turn into a broadcast.
function matches(source: Destination, dest: Destination, target?: LayerTarget) {
  // WindowOverlay and SharedRuntime subscribe on the same port.
  if (target === undefined) return source.controller || dest.controller;
  if (!target || typeof target !== 'object') return false;
  const keys = Object.keys(target);
  return keys.length > 0 && keys.every(key =>
    (key === 'surface' || key === 'chatId' || key === 'layer') && target[key] !== undefined && target[key] === dest[key]);
}
const windows = new WeakMap<Document, WeakMap<object, EffectRuntime>>();

export function effectRuntime(doc: Document, program: object) {
  let themes = windows.get(doc);
  if (!themes) windows.set(doc, themes = new WeakMap());
  let runtime = themes.get(program);
  if (!runtime) themes.set(program, runtime = new EffectRuntime());
  return runtime;
}

// Only WindowOverlay runs the controller. No theme code runs in the host.
class EffectRuntime {
  readonly controllerToken = 'effect:' + crypto.randomUUID();
  private owner?: MessagePort;
  private destinations = new Set<Destination>();
  private connections = new Map<MessagePort, Destination>();
  private surfaces = new Map<number, Surface>();
  private card?: CardTree;
  private snapshot: string | null = null;
  private bubbles = new Map<number, MessageTransforms>();

  private screens?: ScreenState;
  private projecting = false;
  private widgetAnchors = desktopWidgetAnchors();
  private slots = new Map<number, string>();
  private views = new Map<number, Scene['view']>();

  private controlRequest?: true | number[];

  externalControls(port: MessagePort, request: unknown) {
    if (port !== this.owner) return;
    this.controlRequest = request === true ? true : Array.isArray(request) && request.length
      ? request.slice(0, 3).filter(Number.isSafeInteger) : undefined;
    watchControls(this.controllerToken, port, this.projecting ? this.screens : undefined, this.controlRequest);
  }

  setScreens(state?: ScreenState, overlay = true) {
    // A background keeps the controller alive but cannot take over local objects.
    const projecting = overlay && !!state?.desktop;
    const changed = projecting !== this.projecting;
    this.projecting = projecting;
    this.screens = state;
    // The first automatic plane is chosen when desktop rendering starts.
    // Send its window geometry first, including existing desktop cards.
    this.syncScreens();
    for (const [port, dest] of this.connections) {
      if (changed && dest.layer === 'WindowOverlay') port.postMessage({ desktop: projecting });
      if (dest.attachments) this.updateAttachments(port, dest.attachments);
    }
    if (this.controlRequest) watchControls(this.controllerToken, this.owner, projecting ? state : undefined, this.controlRequest);
  }

  externalWindowToken(port: MessagePort, id: number, action: import('../../main/effect-window-command').WindowCommand['action']) {
    const state = this.screens;
    if (port !== this.owner || !this.projecting || !state?.desktop || !state.tracking) return;
    const win = state.windows.find(w => w.id === id && w.kind === 'external');
    if (!win || (!win.visible && !win.minimized)) return;
    if (action === 'restore') return win.minimized || win.maximized ? state.token : undefined;
    if (action === 'maximize') return win.maximized ? undefined : state.token;
    if (!win.minimized && (!win.maximized || action === 'minimize')) return state.token;
  }

  attachWindow(port: MessagePort, id: number, enabled: boolean) {
    const dest = this.connections.get(port);
    if (dest?.layer !== 'DesktopOverlay' || !Number.isSafeInteger(id) || (id <= 0 && id !== DESKTOP_PLANE)) return;
    const entries = dest.attachments ??= new Map<number, string>();
    if (!enabled) { entries.delete(id); return; }
    if (entries.has(id) || (id !== DESKTOP_PLANE && !this.screens?.windows.some(w => w.id === id))) return;
    entries.set(id, '');
    this.updateAttachments(port, entries);
  }

  private updateAttachments(port: MessagePort, entries: Map<number, string>) {
    for (const [id, previous] of entries) {
      const plane = windowPlane(this.screens?.windows ?? [], id);
      const key = JSON.stringify(plane);
      if (key === previous) continue;
      entries.set(id, key);
      port.postMessage({ attachment: { id, plane } });
    }
  }

  get widgetVisible() {
    return Array.from(this.destinations).some(dest => dest.widgetVisible);
  }

  setWidgetVisible(port: MessagePort, visible: boolean) {
    const dest = this.connections.get(port);
    if (dest?.layer !== 'Widget' || !!dest.widgetVisible === visible) return;
    dest.widgetVisible = visible;
    this.syncScreens();
  }

  private syncScreens() {
    if (!this.screens && !this.views.size) return;
    const { desktop = false, tracking = false, windows = [], displays = [], slots = {} } = this.screens ?? {};
    const views: ScreenUpdate['views'] = {};
    for (const [surface, slot] of this.slots) {
      const current = slots[slot];
      const win = current && windows.find(w => w.id === current.id);
      if (win) views[surface] = { ...current, x: win.rect.x, y: win.rect.y };
      const prev = this.views.get(surface), next = views[surface];
      if (prev?.id === next?.id && prev?.x === next?.x && prev?.y === next?.y && prev?.scale === next?.scale) continue;
      if (next) this.views.set(surface, next);
      else this.views.delete(surface);
      for (const [port, dest] of this.connections)
        if (dest.surface === surface) port.postMessage({ view: next });
    }
    // Only the controller sees the complete list. Never send frame names or chat IDs.
    this.owner?.postMessage({ screenUpdate: { desktop, tracking, windows, displays, views, widgets: this.widgetAnchors(this.screens) },
      keepAlive: desktop || windows.some(w => w.kind === 'chat' && w.visible)
        || this.widgetVisible });
  }

  bindMessages(surface: number, messages: MessageTransforms) {
    this.bubbles.set(surface, messages);
    return () => { messages.clear(surface); this.bubbles.delete(surface); };
  }

  transform(port: MessagePort, command: { surface: number; id: number; pose: MessagePose | null }) {
    if (port !== this.owner || !this.surfaces.has(command.surface)) return;
    this.bubbles.get(command.surface)?.apply(command.surface, command.id, command.pose);
  }

  update(scene: Scene, overlay?: EffectOverlay) {
    const { surface, origin, anchors } = scene;
    if (!scene.visible) return this.remove(surface);
    const value: Surface = { surface, origin, anchors, kind: overlay ?? 'chat', ...(scene.rowChanges && { rowChanges: scene.rowChanges }) };
    this.surfaces.set(surface, value);
    this.owner?.postMessage({ surfaceUpdate: value });
  }

  remove(surface: number, reason?: 'chat-changed' | 'surface-closed') {
    this.bubbles.get(surface)?.clear(surface);
    if (this.surfaces.delete(surface) || reason) this.owner?.postMessage({ surfaceRemoved: surface, ...(reason && { reason }) });
  }

  mount(surface: number, layers: string[], chatId?: number, slot = '', controller = true) {
    if (!layers.includes('DesktopOverlay') && !layers.includes('DesktopWallpaper') && !layers.includes('Widget')) this.slots.set(surface, slot);
    if (this.screens) this.syncScreens();
    const entries = layers.map((layer): Destination => ({
      surface, layer, chatId, controller: controller && layer === 'WindowOverlay', names: new Set(), ready: false, queue: [],
    }));
    for (const entry of entries) this.destinations.add(entry);
    const release = () => {
      if (this.slots.has(surface)) this.remove(surface, 'surface-closed');
      this.slots.delete(surface);
      this.views.delete(surface);
      for (const entry of entries) {
        this.destinations.delete(entry);
        if (entry.port) this.disconnect(entry.port);
      }
      if (this.screens) this.syncScreens();
    };
    // A pane keeps its frames when the chat changes. Retire the old address
    // and pending deliveries, keeping the live ports and subscriptions.
    const retarget = (next: number, nextChatId?: number) => {
      if (next === surface) return;
      this.remove(surface, 'chat-changed');
      if (this.slots.delete(surface)) this.slots.set(next, slot);
      this.views.delete(surface);
      surface = next;
      for (const entry of entries) {
        entry.surface = surface;
        entry.chatId = nextChatId;
        entry.queue.length = 0;
      }
      if (this.screens) this.syncScreens();
    };
    return Object.assign(release, { retarget });
  }

  connect(port: MessagePort, surface: number, layer: string) {
    const entry = [...this.destinations].find(d => d.surface === surface && d.layer === layer);
    if (!entry) return;
    entry.port = port;
    this.connections.set(port, entry);
    const view = this.views.get(surface);
    if (view) port.postMessage({ view });
    if (entry.controller) {
      this.owner = port;
      if (this.screens) this.syncScreens();
      for (const surface of this.surfaces.values()) port.postMessage({ surfaceUpdate: surface });
    } else {
      if (this.snapshot !== null) port.postMessage({ snapshot: this.snapshot });
      if (layer === 'Widget' && this.card) port.postMessage({ card: { full: true, rows: [...this.card.rows.values()] } });
    }
    if (this.projecting && layer === 'WindowOverlay') port.postMessage({ desktop: true });
  }

  listen(port: MessagePort, name: string, enabled: boolean) {
    const entry = this.connections.get(port);
    if (!entry || !validName(name)) return;
    if (!enabled) entry.names.delete(name);
    else if (entry.names.size < 128) entry.names.add(name);
  }

  ready(port: MessagePort) {
    const entry = this.connections.get(port);
    if (!entry || entry.ready) return;
    entry.ready = true;
    const now = performance.now();
    for (const { event, expires } of entry.queue)
      if (expires > now && entry.names.has(event.name)) port.postMessage({ layerEvent: event });
    entry.queue.length = 0;
  }

  emit(port: MessagePort, request: { id: number; name: string; json: string; target?: LayerTarget }) {
    const source = this.connections.get(port);
    if (!source || !Number.isSafeInteger(request.id)) return;
    const { id, name, json, target } = request;
    let accepted = 0;
    if (validName(name) && typeof json === 'string' && json.length <= 65536) {
      const event = { name, json, source: { surface: source.surface, layer: source.layer } };
      const now = performance.now();
      for (const dest of this.destinations) {
        // Resolve chat IDs here. Neither the route nor other chat IDs enter the scene.
        if (!matches(source, dest, target)) continue;
        if (dest.ready) {
          if (!dest.names.has(name)) continue;
          dest.port!.postMessage({ layerEvent: event });
        } else {
          while (dest.queue.length && dest.queue[0].expires <= now) dest.queue.shift();
          if (dest.queue.length >= MAX_PENDING) continue;
          dest.queue.push({ event, expires: now + LIFETIME_MS });
        }
        accepted++;
      }
    }
    port.postMessage({ emitted: id, accepted });
  }

  setWallpaperPaused(port: MessagePort, paused: boolean) {
    const dest = this.connections.get(port);
    if (dest?.layer !== 'DesktopWallpaper' || !!dest.wallpaperPaused === paused) return;
    dest.wallpaperPaused = paused;
    // A shared controller can publish every frame for other views. Catch up
    // once, before resuming the wallpaper, without replaying intermediate frames.
    if (!paused && this.snapshot !== null) port.postMessage({ snapshot: this.snapshot });
  }

  updateCard(port: MessagePort, json: unknown) {
    if (port !== this.owner || typeof json !== 'string' || json.length > 65536) return;
    try {
      const card = JSON.parse(json);
      (this.card ??= new CardTree()).apply(card);
      for (const [view, dest] of this.connections) if (dest.layer === 'Widget') view.postMessage({ card });
    } catch {
      this.card = undefined;
      for (const [view, dest] of this.connections) if (dest.layer === 'Widget') view.postMessage({ cardError: true });
    }
  }

  publish(port: MessagePort, snapshot: unknown) {
    if (port !== this.owner || typeof snapshot !== 'string' || snapshot.length > 65536 || this.snapshot === snapshot) return;
    this.snapshot = snapshot;
    for (const [view, dest] of this.connections) if (view !== port && !dest.wallpaperPaused) view.postMessage({ snapshot });
  }

  disconnect(port: MessagePort) {
    const entry = this.connections.get(port);
    if (!entry) return;
    this.connections.delete(port);
    entry.port = undefined;
    entry.ready = false;
    entry.wallpaperPaused = false;
    entry.attachments?.clear();
    entry.names.clear();
    entry.queue.length = 0;
    if (this.owner !== port) return;
    this.controlRequest = undefined;
    watchControls(this.controllerToken);
    this.owner = undefined;
    for (const [surface, messages] of this.bubbles) messages.clear(surface);
    this.card = undefined;
    this.snapshot = null;
    for (const dest of this.destinations) dest.queue.length = 0;
    for (const view of this.connections.keys()) view.postMessage({ snapshot: null });
  }
}
