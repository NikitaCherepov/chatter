import { contains, projection, project, type Box } from '../../interactive/spatial';
import { syncAppearance } from './sync-appearance';
type Projection = { id: string; rect: Box; held: boolean; local: boolean };
export type PositionedSurface = DesktopSurface & { rect: Box };
type Plane = DesktopSurface & { close(): void; signature?: string; warming?: boolean };
import type { ScreenDisplay, ScreenState } from '../../main/effect-desktop';
import { WorldObjects } from './world-objects';
import { captureSpatialPointer, type DesktopInput } from './native-effect-interaction';

export type DesktopClient = {
  readonly controllerToken: string;
  setScreens(state?: ScreenState, overlay?: boolean): void;
};
export type DesktopSurface = { display: ScreenDisplay; host: HTMLElement };
export type DisplayLayer = 'DesktopOverlay' | 'DesktopWallpaper';
type WallpaperSource = { client: DesktopClient; name: string; widget: boolean; standalone?: boolean; denied: boolean; selected: boolean };
type EffectSurface = DesktopSurface & { layer: DisplayLayer };
const sameRect = (a: Box, b: Box) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
const sameDisplay = (a: ScreenDisplay, b: ScreenDisplay) => a.id === b.id && a.scale === b.scale &&
  sameRect(a.rect, b.rect) && sameRect(a.workArea, b.workArea);

// A workspace owns the session. A client only owns its content inside a surface.
export class DesktopRuntime {
  readonly objects = new WorldObjects();
  readonly input: DesktopInput = {};
  private clients = new Map<DesktopClient, Set<DisplayLayer> & { monitors?: number[] }>();
  private backgrounds: WallpaperSource[] = [];
  wallpaperSources = () => this.backgrounds;
  updateWallpaper(client: DesktopClient, denied: boolean, selected: boolean) {
    this.backgrounds = this.backgrounds.map(item => item.client === client ? { ...item, denied, selected } : item);
    this.listeners.forEach(fn => fn());
  }

  // Only actual compiled exports are candidates. A theme has precedence over
  // widgets, and a widget gaining focus must not steal ownership of the desktop.
  offerWallpaper(source: WallpaperSource) {
    this.backgrounds = [...this.backgrounds, source].sort((a,b) => Number(a.widget) - Number(b.widget));
    this.listeners.forEach(fn => fn());
    return () => {
      this.backgrounds = this.backgrounds.filter(item => item.client !== source.client);
      this.listeners.forEach(fn => fn());
    };
  }
  private listeners = new Set<() => void>();
  private surfaces: EffectSurface[] = [];
  private planes = new Map<string, Plane>();
  private placements = new Map<string, Projection>();
  private displays: ScreenDisplay[] = [];
  private interactive = new Map<string, PositionedSurface[]>();
  private placementObservers = new Set<() => void>();
  private token = '';
  private unsubscribe?: () => void;
  private state?: ScreenState;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  snapshot = () => this.surfaces;
  private pauseFullscreen = false;
  private paused = false;
  wallpaperPaused = () => this.paused;
  wallpaperVisible = () => this.surfaces.some(s => s.layer === 'DesktopWallpaper');
  setPauseWallpaperFullscreen(enabled: boolean) {
    if (enabled === this.pauseFullscreen) return;
    this.pauseFullscreen = enabled;
    this.reconcile();
  }
  private missingWallpaper = false;
  wallpaperUnavailable = () => this.missingWallpaper;
  retryWallpaper = () => {
    for (const [key, plane] of this.planes) {
      const view = plane.host.ownerDocument.defaultView;
      if (key.startsWith('wallpaper') && (!view || view.closed)) this.planes.delete(key);
    }
    this.reconcile();
  };

  private pointer = (e: PointerEvent) => {
    if (!e.isTrusted || !e.isPrimary || e.button !== 0 || !this.input.attached?.size || this.input.drag) return;
    if ((e.target as Element).closest('button,a,input,textarea,select,[contenteditable=true],[role=button],[data-native-overlay],[data-widget-instance]')) return;
    const owner = this.input.windows?.find(w => w.kind === 'main' && w.visible && !w.minimized);
    if (!owner) return;
    for (const hit of [...this.input.attached].reverse()) if (hit(e, owner.id)) break;
  };

  connect(client: DesktopClient, desktop: boolean, layers: readonly string[] = ['DesktopOverlay'], monitors?: number[]) {
    const api = window.electronAPI;
    if (!api?.effectScreenSession) return;
    if (!this.clients.size) {
      window.addEventListener('pointerdown', this.pointer, true);
      this.token = crypto.randomUUID();
      this.unsubscribe = api.onEffectScreens(this.receive);
    }
    const requested = new Set<DisplayLayer>();
    if (desktop) for (const layer of layers) {
      if (layer === 'DesktopOverlay' || layer === 'DesktopWallpaper') requested.add(layer);
    }
    this.clients.set(client, Object.assign(requested, { monitors }));
    this.sync();
    if (this.state) this.send(client, requested, this.state);
    return () => this.disconnect(client);
  }

  disconnect(client: DesktopClient) {
    if (!this.clients.delete(client)) return;
    client.setScreens();
    this.sync();
  }

  private sync() {
    const api = window.electronAPI;
    if (!this.clients.size) {
      window.removeEventListener('pointerdown', this.pointer, true);
      this.input.cancel?.();
      this.unsubscribe?.();
      this.unsubscribe = undefined;
      this.state = undefined;
      this.input.windows = undefined;
      this.displays = [];
      this.reconcile();
      void api.effectScreenSession(this.token, 'stop');
      this.token = '';
      return;
    }
    const controllers: string[] = [];
    for (const [client, layers] of this.clients) if (layers.size) controllers.push(client.controllerToken);
    if (!controllers.length && this.state?.desktop) {
      this.state = this.filterState(this.state, false);
      this.input.windows = this.state.windows;
    }
    if (this.state) this.reconcile();
    void api.effectScreenSession(this.token, controllers.length ? 'desktop' : 'workspace', controllers);
  }

  private filterState(state: ScreenState, desktop: boolean): ScreenState {
    if (desktop || !state.desktop) return state;
    // A neighbouring desktop client must not expand an in-app client's access.
    const windows = state.windows.filter(w => w.kind === 'main' || w.kind === 'chat').map(w => ({ ...w, z: 0 }));
    return { ...state, desktop: false, tracking: false, wallpaperCovered: undefined, windows, widgets: {} };
  }

  private send(client: DesktopClient, layers: Set<DisplayLayer>, state: ScreenState) {
    client.setScreens(this.filterState(state, !!layers.size), layers.has('DesktopOverlay'));
  }

  private receive = (state: ScreenState) => {
    if (!this.token || state.token !== this.token) return;
    // A final desktop frame can arrive after the last desktop client detached.
    if (state.desktop && ![...this.clients.values()].some(layers => layers.size)) return;
    // IPC clones the monitor list on every window move. Reuse its identity
    // until the actual layout changes, including DPI and taskbar bounds.
    if (state.displays !== this.displays) {
      if (state.displays.length === this.displays.length && state.displays.every((d,i) => sameDisplay(d, this.displays[i]))) {
        state = { ...state, displays: this.displays };
      } else this.displays = state.displays;
    }
    this.state = state;
    this.input.windows = state.windows;
    this.input.checkHover?.();
    for (const [client, layers] of this.clients) this.send(client, layers, state);
    this.reconcile();
  };


  // Both renderers use the same display inventory and projection lifetime.
  // Interactive DOM needs a focusable plane, decorative layers must never steal focus.
  private plane(kind: 'effect' | 'widget' | 'wallpaper', display: ScreenDisplay) {
    const key = kind + display.id;
    const existing = this.planes.get(key);
    // Explorer may not expose a compatible background. Never respawn a failed
    // wallpaper on each window move. Reconnecting the layer creates a fresh plane.
    const view = existing?.host.ownerDocument.defaultView;
    if (kind === 'wallpaper' && existing && (!view || view.closed)) return;
    if (existing && view && !view.closed) {
      if (existing.display !== display) existing.display = display;
      return existing;
    }
    const name = 'chatter-' + kind + '-display-' + this.token + '-' + display.id;
    const child = window.open('about:blank', name, 'popup');
    if (!child) return;
    child.name = name;
    const stop = kind === 'widget' ? syncAppearance(child) : undefined;
    const style = child.document.createElement('style');
    style.textContent = 'html,body{background:transparent!important;margin:0;height:100vh;overflow:hidden!important}';
    // Screen coordinates include the pointer translation. Preserve the spring
    // transform even on the first frame, before the copied stylesheets load.
    if (kind === 'widget') style.textContent += 'body [data-desktop-widget]{position:absolute;translate:none!important}';
    child.document.head.append(style);
    const plane: Plane = { display, host: child.document.body, close() {
      stop?.();
      if (!child.closed) child.close();
    } };
    this.planes.set(key, plane);
    return plane;
  }

  get workspace() {
    const main = this.input.windows?.find(w => w.kind === 'main');
    return main && main.visible && !main.minimized ? main.rect : undefined;
  }
  // Geometry and input stay in screen DIP until a rendering adapter needs
  // a local point. Keep capture on the originating document across projections.
  private needsProjection(rect: Box) {
    const owner = this.workspace;
    return !owner || !contains(owner, rect);
  }

  drag(event: PointerEvent, element: HTMLElement, surface: PositionedSurface | undefined,
    pickup: { width: number; height: number; offset: {x:number; y:number} } | undefined,
    receive: (sample?: { position: { x: number; y: number }; rect: Box; local: {x: number; y: number};
      inside: boolean; projected: boolean; released: boolean }, offset?: { x: number; y: number }) => void) {
    const doc = element.ownerDocument;
    const zoom = window.electronAPI.getZoomFactor();
    const workspace = () => ({ x: this.workspace?.x ?? window.screenX, y: this.workspace?.y ?? window.screenY, scale: zoom, id: 0 });
    const view = surface ? { ...surface.display.workArea, scale: 1, id: surface.display.id } : workspace();
    const down = project({ x: event.clientX, y: event.clientY }, view);
    const origin = project(element.getBoundingClientRect().toJSON() as Box, view);
    const width = Math.round(pickup ? pickup.width * zoom : origin.width);
    const height = Math.round(pickup ? pickup.height * zoom : origin.height);
    const offset = pickup ? { x: pickup.offset.x * zoom, y: pickup.offset.y * zoom } : { x: down.x - origin.x, y: down.y - origin.y };
    const cancel = captureSpatialPointer(this.input, doc.documentElement, event, view, doc === document ? '' : doc.defaultView!.name,
      (position, type, moved) => {
        if (type !== 'drag') queueMicrotask(() => this.reconcile());
        if (!moved || type === 'cancel') {
          if (type !== 'drag') receive();
          return;
        }
        const rect = { x: Math.round(position.x-offset.x), y: Math.round(position.y-offset.y), width, height };
        const local = project(position, workspace(), true);
        const inside = !!this.workspace && local.x >= 0 && local.y >= 0 && local.x < innerWidth && local.y < innerHeight;
        receive({ position, rect, local, inside, projected: this.needsProjection(rect), released: type === 'up' }, offset);
      });
    // Start the transparent plane before crossing the workspace edge. The
    // capture keeps it alive without adding any hit regions.
    if (!surface) for (const display of this.displays) {
      if (!projection(origin, display.workArea)) continue;
      const plane = this.plane('widget', display);
      if (!plane || plane.signature !== undefined) continue;
      const child = plane.host.ownerDocument.defaultView!;
      plane.signature = '[]';
      plane.warming = true;
      const ready = () => {
        if (this.planes.get('widget' + display.id) !== plane) return;
        plane.warming = false;
        this.reconcile();
      };
      void window.electronAPI.desktopWidgetRects(this.token, child.name, []).then(ok => {
        if (!ok || child.closed) return ready();
        child.requestAnimationFrame(() => child.requestAnimationFrame(ready));
      }, ready);
    }
    return cancel;
  }
  async dropTarget(id: string, point: {x: number; y: number}) {
    const plane = this.surfacesFor(id)?.find(v => contains(v.display.workArea, { ...point, width: 0, height: 0 }));
    return window.electronAPI.widgetDropTarget(plane?.host.ownerDocument.defaultView?.name ?? '', point);
  }
  subscribePlacement = (notify: () => void) => {
    this.placementObservers.add(notify);
    return () => { this.placementObservers.delete(notify); };
  };
  surfacesFor(id: string) { return this.interactive.get(id); }
  // The card may span displays. Its owner needs the full world rectangle,
  // independent of which monitor holds the primary DOM projection.
  cardBounds(id: string) {
    return this.interactive.has(id) ? this.placements.get(id)?.rect : undefined;
  }

  // A local projection is valid while its entire rectangle fits its owner.
  project(id: string, rect: Box, held: boolean, local: boolean) {
    if (held && !this.placements.get(id)?.held) this.placements.delete(id);
    this.placements.set(id, { id, rect, held, local });
    this.reconcile();
  }
  remove(id: string) {
    this.placements.delete(id);
    this.reconcile();
  }
  private reconcile() {
    const wanted = new Set<string>();
    const effects: EffectSurface[] = [];
    const requested = new Set<DisplayLayer>();
    if (this.state?.desktop) for (const layers of this.clients.values()) {
      for (const layer of layers) requested.add(layer);
    }
    // Pausing changes playback only. Releasing a plane would discard its
    // document, the last frame and the state of the running extension.
    const paused = this.pauseFullscreen && requested.has('DesktopWallpaper') &&
      !!(this.state?.wallpaperCovered ?? this.state?.tracking);
    const projections = new Map<string, PositionedSurface[]>();
    const items = [...this.placements.values()].filter(p => !p.local || this.needsProjection(p.rect));
    // Both drawing layers and cards acquire exactly the planes intersected by
    // their bounds. Their renderers differ only in focus policy and clipping.
    const resolve = (kind: 'effect' | 'widget' | 'wallpaper', display: ScreenDisplay, bounds?: Box) => {
      const rect = projection(bounds, kind === 'wallpaper' ? display.rect : display.workArea);
      if (!rect) return;
      wanted.add(kind + display.id);
      const plane = this.plane(kind, display);
      if (plane) return { display, host: plane.host, rect };
    };
    const backgrounds = [...this.clients.values()].filter(client => client.has('DesktopWallpaper'));
    let expected = 0;
    for (const display of this.displays) {
      for (const layer of requested) {
        if (layer === 'DesktopWallpaper') {
          if (!backgrounds.some(client => !client.monitors || client.monitors.includes(display.id))) continue;
          expected++;
        }
        const view = resolve(layer === 'DesktopWallpaper' ? 'wallpaper' : 'effect', display);
        if (view) effects.push({ ...view, layer });
      }
      const regions = [];
      for (const { id, rect, held } of items) {
        const view = resolve('widget', display, rect);
        if (!view || (held && this.planes.get('widget' + display.id)?.warming)) continue;
        let views = projections.get(id);
        if (!views) projections.set(id, views = []);
        views.push(view);
        regions.push({ id, held, rect: view.rect });
      }
      if (!regions.length) continue;
      const plane = this.planes.get('widget' + display.id)!;
      const shape = JSON.stringify(regions);
      if (shape === plane.signature) continue;
      plane.signature = shape;
      const child = plane.host.ownerDocument.defaultView!;
      void window.electronAPI.desktopWidgetRects(this.token, child.name, regions).then(ok => {
        if (!ok && plane.signature === shape) plane.signature = undefined;
      }).catch(() => { plane.signature = undefined; });
    }
    const same = (a: DesktopSurface[] | undefined, b: DesktopSurface[]) =>
      a?.length === b.length && a.every((v, i) => v.host === b[i].host && v.display === b[i].display);
    let changed = projections.size !== this.interactive.size;
    for (const [id, views] of projections) {
      const rect = this.placements.get(id)!.rect;
      const grip = {x: rect.x + rect.width/2, y: rect.y + 8, width: 1, height: 1};
      const primary = views.findIndex(v => contains(v.display.workArea, grip));
      if (primary > 0) views.unshift(...views.splice(primary, 1));
      const old = this.interactive.get(id);
      if (old && same(old, views) && old.every((v,i) => {
        const r = views[i].rect;
        return v.rect.x === r.x && v.rect.y === r.y && v.rect.width === r.width && v.rect.height === r.height;
      })) projections.set(id, old);
      else changed = true;
    }
    this.interactive = projections;
    if (changed) this.placementObservers.forEach(fn => fn());
    const unavailable = requested.has('DesktopWallpaper') &&
      effects.filter(view => view.layer === 'DesktopWallpaper').length < expected;
    if (this.paused !== paused || this.missingWallpaper !== unavailable || !same(this.surfaces, effects)) {
      this.paused = paused;
      this.missingWallpaper = unavailable;
      this.surfaces = effects;
      this.listeners.forEach(fn => fn());
    }
    for (const [key, plane] of this.planes) if (!wanted.has(key)) {
      // A capture belongs to the source document until release, even off-screen.
      if (this.input.drag && this.displays.some(d => d.id === plane.display.id) && key.startsWith('widget')) {
        if (plane.signature !== '[]') {
          plane.signature = '[]';
          void window.electronAPI.desktopWidgetRects(this.token, plane.host.ownerDocument.defaultView!.name, []);
        }
        continue;
      }
      // A single React commit may hand a monitor from one project to another.
      // Reusing its document avoids opening a duplicate Electron window while
      // the previous owner is still being unmounted.
      if (key.startsWith('wallpaper') && this.clients.size) {
        queueMicrotask(() => {
          if (this.planes.get(key) !== plane || this.surfaces.some(s => s.host === plane.host)) return;
          this.planes.delete(key);
          plane.close();
        });
        continue;
      }
      this.planes.delete(key);
      // Let the layout commit re-parent live DOM before disposing of the empty document.
      queueMicrotask(() => plane.close());
    }
  }
}
