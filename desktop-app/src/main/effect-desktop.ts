import { screen, type BrowserWindow, type Rectangle, type WindowOpenHandlerResponse } from 'electron';
import type { WidgetIdentity, WidgetSceneData } from './widget-native-tools-types';
import { parseWindowCommand } from './effect-window-command';
import { capturePreviewFrame } from './preview-capture';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { ControlReader } from './external-controls';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { desktopVisibility, hideWhen } from './desktop-visibility';

export type ScreenView = {
  id: number; kind: 'main' | 'chat' | 'widget' | 'external'; rect: Rectangle;
  visible: boolean; minimized: boolean; maximized: boolean; z: number;
  widget?: WidgetIdentity;
};
export type ScreenDisplay = { id: number; rect: Rectangle; workArea: Rectangle; scale: number };
export function desktopDisplays(): ScreenDisplay[] {
  return screen.getAllDisplays().map(d => ({ id: d.id, rect: d.bounds, scale: d.scaleFactor, workArea: d.workArea }));
}
export type ScreenState = {
  token: string; desktop: boolean; tracking: boolean; displays: ScreenDisplay[];
  wallpaperCovered?: boolean;
  widgets: Record<number, WidgetSceneData & { scale: number }>;
  windows: ScreenView[]; slots: Record<string, { id: number; scale: number }>;
};
export type DragSample = { type: 'held' | 'up'; x: number; y: number } | { type: 'idle' } | { type: 'cancel' };
type Tracked = { id: number; slot: string; kind: ScreenView['kind']; widget?: ScreenView['widget'] };
type External = { handle: number; pid: number; rect: Rectangle; state: number };

function covers(rect: Rectangle, area: Rectangle) {
  // Allow one physical pixel of DPI rounding.
  return rect.x <= area.x + 1 && rect.y <= area.y + 1 &&
    rect.x + rect.width >= area.x + area.width - 1 && rect.y + rect.height >= area.y + area.height - 1;
}

const portalPrefix = 'chatter-effect-display-';
const wallpaperPrefix = 'chatter-wallpaper-display-';
const widgetPrefix = 'chatter-widget-display-';
export const geometryHelper = join(__dirname, 'window-geometry.exe').replace('app.asar\\', 'app.asar.unpacked\\');
type WidgetRect = import('./widget-native-tools-types').DesktopWidgetRect & { widget: WidgetIdentity; scale?: number };

// Native handles and process IDs are used only in main to join the two window lists.
export class EffectDesktop {
  private tracked = new Map<BrowserWindow, Tracked>();
  private portals = new Map<string, BrowserWindow>();
  private widgetRects = new Map<string, WidgetRect[]>();
  private widgetInput = new WeakMap<BrowserWindow, { hit: boolean; pressed: boolean; ready: boolean; testing?: boolean }>();
  private widgetIds = new Map<string, number>();
  private external = new Map<number, { id: number; pid: number; rect: Rectangle }>();
  private nextId = 0;
  private commandId = 0;
  private commands = new Map<number, (ok: boolean) => void>();
  private token = '';
  private rows?: External[]; // An empty snapshot is different from waiting for the first one.
  private worker?: ChildProcess;
  private controls = new ControlReader(geometryHelper);

  async externalControls(token: string, controller: string, id: number) {
    const allowed = () => this.enabled && this.worker && this.token === token && this.requested?.includes(controller);
    if (!allowed() || !Number.isSafeInteger(id)) return;
    const source = this.rows?.find(w => this.external.get(w.handle)?.id === id && w.state !== 1 && w.state !== 3);
    if (!source) return;
    const items = await this.controls.scan(source.handle, source.pid);
    const current = this.external.get(source.handle);
    if (!allowed() || current?.id !== id || current.pid !== source.pid) return;
    const { x, y, width, height } = source.rect;
    const latest = this.rows?.find(r => r.handle === source.handle && r.pid === source.pid && r.state !== 1 && r.state !== 3);
    if (!latest || latest.rect.width !== width || latest.rect.height !== height) return;
    if (latest.rect.x !== x || latest.rect.y !== y) return null;
    if (!items) return;
    // Keep offsets local to the same DWM frame used in flush(). Avoid leaking
    // native window handles or process IDs to the renderer.
    const origin = screen.screenToDipRect(null, source.rect);
    return items.map(({ key, role, ...physical }) => {
      const r = screen.screenToDipRect(null, physical);
      return { key, role, x: r.x - origin.x, y: r.y - origin.y, width: r.width, height: r.height };
    });
  }
  private drag?: { name: string; id: number; raised: BrowserWindow[] };
  private scheduled?: NodeJS.Timeout;
  private last = '';
  private owner?: BrowserWindow;
  // Only controllers with a current desktop grant. A tray pause keeps the
  // request, while a revoked grant or a new workspace discards it.
  private requested?: string[];
  enabled = false;
  get paused() { return !this.enabled && !!this.requested; }

  constructor(private updateTray: () => void,
    private setControllers: (tokens: string[]) => void,
    private scene: (owner: Electron.WebContents, instance: string) => WidgetSceneData | undefined) {}

  bind(owner: BrowserWindow) {
    this.owner = owner;
    this.track(owner, '', 'main');
    owner.webContents.on('did-create-window', (child, { frameName }) => {
      if (/^chatter-chat-[1-9]\d*$/.test(frameName)) this.track(child, frameName, 'chat');
      const widgets = frameName.startsWith(widgetPrefix);
      const wallpaper = frameName.startsWith(wallpaperPrefix);
      if (!widgets && !wallpaper && !frameName.startsWith(portalPrefix)) return;
      child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      child.webContents.on('will-navigate', event => event.preventDefault());
      if (widgets) child.webContents.setZoomFactor(1);
      const display = this.display(frameName);
      if (!display) { child.destroy(); return; }
      const portals = this.portals;
      portals.set(frameName, child);
      child.once('closed', () => {
        if (portals.get(frameName) === child) {
          portals.delete(frameName);
          if (this.widgetRects.delete(frameName)) this.change();
          if (this.drag?.name === frameName) this.endDrag();
        }
      });
      if (wallpaper) {
        // Forward motion only. Wallpaper windows are never hit or capture targets.
        child.setIgnoreMouseEvents(true, { forward: true });
        void this.placeWallpaper(child, display, true);
        return;
      }
      if (widgets) {
        this.bindWidgetInput(child, frameName);
        return; // Stay hidden until the first non-empty hit region.
      }
      child.setIgnoreMouseEvents(true, { forward: true });
      if (!this.suppressed.has(display.id)) child.showInactive();
      child.setAlwaysOnTop(true, 'floating');
    });
    owner.once('closed', () => { if (this.owner === owner) { this.stop(); this.owner = undefined; } });
  }

  track(win: BrowserWindow, slot: string, kind: Tracked['kind'], widget?: Tracked['widget']) {
    this.tracked.set(win, { slot, kind, widget, id: ++this.nextId });
    if (kind !== 'widget') win.on('focus', () => this.restoreEffectLayers());
    win.on('move', this.moved).on('resize', this.change).on('show', this.change).on('hide', this.change)
      .on('minimize', this.change).on('restore', this.change).on('maximize', this.change).on('unmaximize', this.change);
    win.once('closed', () => { this.tracked.delete(win); this.change(); });
    this.change();
  }

  private policy = desktopVisibility(null);
  private foreground?: { rect: Rectangle; exe: string; game: boolean };
  private suppressed = new Set<number>();

  setVisibility(value: unknown) {
    this.policy = desktopVisibility(value);
    this.change();
  }

  private updateVisibility(displays: ScreenDisplay[]) {
    const active = this.rows && this.foreground;
    if (!active && !this.suppressed.size) return;
    const next = new Set<number>();
    if (active) {
      // A windowed exception applies to the monitor with the largest overlap.
      const when = hideWhen(this.policy, active.exe, active.game);
      if (when !== 'never') {
        for (const d of displays) {
          if (covers(active.rect, screen.dipToScreenRect(null, d.rect))) next.add(d.id);
        }
        if (when === 'always' && !next.size) next.add(screen.getDisplayMatching(screen.screenToDipRect(null, active.rect)).id);
      }
    }
    for (const d of displays) {
      if (next.has(d.id) === this.suppressed.has(d.id)) continue;
      const layer = this.portals.get(portalPrefix + this.token + '-' + d.id);
      if (!layer || layer.isDestroyed()) continue;
      if (next.has(d.id)) layer.hide();
      else {
        layer.showInactive();
        layer.setAlwaysOnTop(true, 'floating');
      }
    }
    this.suppressed = next;
  }

  // Windows can demote floating surfaces while another app is fullscreen.
  // Recheck the native state on activation, even if the bounds never changed.

  private restoreEffectLayers(capturing = false) {
    const raised: BrowserWindow[] = [];
    for (const [name, win] of this.portals) {
      if (!name.startsWith(portalPrefix) || win.isDestroyed() || win.isAlwaysOnTop()) continue;
      win.setAlwaysOnTop(true, 'floating');
      if (capturing && !win.isAlwaysOnTop()) {
        // A drag may start before Windows has finished switching applications.
        win.setAlwaysOnTop(true, 'pop-up-menu');
        raised.push(win);
      }
    }
    return raised;
  }

  private display(name: string) {
    const widgets = name.startsWith(widgetPrefix);
    if (!this.token || (widgets ? process.platform !== 'win32' : !this.enabled)) return;
    const prefix = widgets ? widgetPrefix : name.startsWith(wallpaperPrefix) ? wallpaperPrefix : portalPrefix;
    return screen.getAllDisplays().find(d => name === prefix + this.token + '-' + d.id);
  }

  async wallpaperFrame(name: string) {
    if (typeof name !== 'string' || !name.startsWith(wallpaperPrefix) || !this.display(name)) return;
    const win = this.portals.get(name);
    if (!win || win.isDestroyed()) return;
    // Capture only our own wallpaper even when the desktop is fully covered.
    const image = await capturePreviewFrame(win.webContents, () => !win.isDestroyed() && win === this.portals.get(name));
    if (!image) return;
    const scaleFactor = image.getScaleFactors()[0] || 1;
    return { ...image.getSize(scaleFactor), pixels: image.toBitmap({ scaleFactor }) };
  }

  portal(name: string): WindowOpenHandlerResponse | undefined {
    const widgets = name.startsWith(widgetPrefix);
    const wallpaper = name.startsWith(wallpaperPrefix);
    if (!widgets && !wallpaper && !name.startsWith(portalPrefix)) return;
    const display = this.display(name);
    const bounds = wallpaper ? display?.bounds : display?.workArea;
    if (!bounds || this.portals.has(name)) return { action: 'deny' };
    return { action: 'allow', overrideBrowserWindowOptions: {
      ...bounds, show: false, transparent: true, frame: false, hasShadow: false,
      focusable: widgets, resizable: false, movable: false, skipTaskbar: true, alwaysOnTop: !widgets && !wallpaper,
      fullscreenable: false, backgroundColor: '#00000000', enableLargerThanScreen: true,
      webPreferences: { nodeIntegration: false, contextIsolation: true, backgroundThrottling: false,
        ...(widgets && { zoomFactor: 1 }) },
    } };
  }

  // Attach while hidden. Chromium must present its own first frame, then Win32
  // corrects the position in parent-client coordinates (including negative origins).
  private async placeWallpaper(child: BrowserWindow, display: Electron.Display, attach = false) {
    const handle = child.getNativeWindowHandle().readUInt32LE();
    const { x, y } = screen.dipToScreenPoint(display.bounds);
    const { width, height } = display.bounds;
    const size = [width, height].map(n => Math.round(n * display.scaleFactor));
    const place = () => this.nativeCommand('wallpaper', handle, process.pid, x, y, ...size);
    let ok = await place();
    if (child.isDestroyed()) return;
    if (ok && attach) {
      child.showInactive();
      ok = await place();
    }
    if (!ok && !child.isDestroyed()) {
      console.warn('DesktopWallpaper unavailable: no compatible desktop host');
      child.destroy();
      // The display bounds didn't change, but its projection was lost.
      this.last = '';
      this.change();
    }
  }

  async widgetDropTarget(name: string, point: Electron.Point): Promise<Electron.Point | null> {
    const owner = this.owner;
    const surface = this.portals.get(name);
    if (name && (!surface || surface.isDestroyed() || !this.widgetInput.has(surface))) return null;
    if (!owner || owner.isDestroyed() ||
      !owner.isVisible() || owner.isMinimized() || !Number.isFinite(point?.x) || !Number.isFinite(point?.y)) return null;
    const area = owner.getContentBounds();
    const x = point.x - area.x, y = point.y - area.y;
    if (x < 0 || y < 0 || x >= area.width || y >= area.height) return null;
    // Ignore the projection while checking the actual visible window underneath.
    if (surface) {
      const input = this.widgetInput.get(surface)!;
      input.pressed = false;
      input.testing = true;
      surface.setIgnoreMouseEvents(true, { forward: true });
      input.hit = false;
    }
    const physical = screen.dipToScreenPoint({ x: Math.round(point.x), y: Math.round(point.y) });
    const handle = owner.getNativeWindowHandle().readUInt32LE();
    const hit = await new Promise<boolean>(resolve => {
      execFile(geometryHelper, ['--widget-drop', String(handle), String(physical.x), String(physical.y)],
        { windowsHide: true, timeout: 1000 }, (error, stdout) => resolve(!error && stdout.trim() === '1'));
    });
    if (surface && !surface.isDestroyed()) {
      this.widgetInput.get(surface)!.testing = false;
      this.widgetHit(surface, name);
    }
    if (!hit || surface?.isDestroyed() || owner.isDestroyed() || !owner.isVisible() || owner.isMinimized()) return null;
    const zoom = owner.webContents.getZoomFactor();
    return { x: x / zoom, y: y / zoom };
  }

  private bindWidgetInput(child: BrowserWindow, frameName: string) {
    // Like DesktopOverlay, forward motion through transparent space. Changing
    // the Win32 clipping region repaints exposed strips white during a drag.
    // Electron starts with input enabled. On Windows, enabling click-through
    // before showing the window can leave an opaque white backing over the display.
    const input = { hit: true, pressed: false, ready: false };
    this.widgetInput.set(child, input);
    // Hit regions can arrive before Chromium has submitted a transparent frame.
    child.once('ready-to-show', () => {
      input.ready = true;
      if (this.portals.get(frameName) === child && this.widgetRects.get(frameName)?.length) child.showInactive();
    });
    child.on('show', () => this.widgetHit(child, frameName));
    child.on('blur', () => { input.pressed = false; });
    child.webContents.on('before-mouse-event', (event, mouse) => {
      if (mouse.type === 'mouseDown') input.pressed = mouse.button === 'left';
      if (mouse.type !== 'mouseMove' && mouse.type !== 'mouseUp') return;
      // Reconcile on motion too, in case another window took capture.
      if (mouse.type === 'mouseUp' || mouse.button !== 'left') input.pressed = false;
      const wasHit = input.hit;
      this.widgetHit(child, frameName, mouse.x, mouse.y);
      // Deliver the exit once. Further desktop motion needn't enter Chromium.
      if (!wasHit && !input.hit && mouse.type === 'mouseMove') event.preventDefault();
    });
    child.webContents.on('before-input-event', (event, input) => {
      if (input.alt && input.key === 'F4') event.preventDefault();
    });
    child.on('show', this.change).on('hide', this.change).on('minimize', this.change).on('restore', this.change);
  }

  isWidgetPortal(win: BrowserWindow) {
    return this.widgetInput.has(win) && !win.isDestroyed();
  }

  private widgetHit(win: BrowserWindow, name: string, x?: number, y?: number) {
    const input = this.widgetInput.get(win);
    // Keep pointer capture through fast moves, resizes and display handoffs.
    if (!input || input.pressed || input.testing || win.isDestroyed()) return;
    if (x === undefined || y === undefined) {
      const cursor = screen.getCursorScreenPoint(), origin = win.getContentBounds();
      x = cursor.x - origin.x;
      y = cursor.y - origin.y;
    }
    const hit = !!this.widgetRects.get(name)?.some(({ rect: r }) =>
      x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height);
    if (input.hit === hit) return;
    input.hit = hit;
    this.interactive(name, hit);
  }

  setWidgetRects(token: string, name: string, items: WidgetRect[]) {
    const win = this.portals.get(name);
    if (token !== this.token || !win || !this.widgetInput.has(win) || win.isDestroyed() || !Array.isArray(items)) return false;
    const seen = new Set<string>();
    for (const item of items) {
      if (!item || typeof item.id !== 'string' || !item.id || seen.has(item.id) ||
        item.widget?.instanceId !== item.id || typeof item.widget.projectId !== 'string' ||
        typeof item.widget.name !== 'string' || !item.rect) return false;
      seen.add(item.id);
      const { x, y, width, height } = item.rect;
      if (![x, y, width, height].every(v => Number.isFinite(v) && Math.abs(v) <= 100000) ||
        width <= 0 || height <= 0) return false;
    }
    const held = items.some(item => item.held);
    if (held !== win.isAlwaysOnTop()) win.setAlwaysOnTop(held, 'floating');
    this.widgetRects.set(name, items);
    if (win.isVisible()) this.widgetHit(win, name);
    else if (items.length && this.widgetInput.get(win)?.ready) win.showInactive();
    if (this.enabled) this.change();
    return true;
  }

  interactive(name: string, enabled: boolean) {
    if (name.startsWith(wallpaperPrefix)) return;
    const win = this.portals.get(name);
    if (!win || win.isDestroyed()) return;
    win.setIgnoreMouseEvents(!enabled, enabled ? undefined : { forward: true });
  }

  capture(name: string, id: number, active: boolean) {
    if (name.startsWith(wallpaperPrefix)) return;
    if (!active) {
      if (this.drag?.name === name && this.drag.id === id) this.endDrag();
      return;
    }
    if (!this.enabled || (!this.portals.has(name) && name !== '') || !this.worker?.stdin?.writable) {
      this.sendDrag(id, { type: 'idle' });
      return;
    }
    if (this.drag) this.endDrag();
    this.drag = { name, id, raised: this.restoreEffectLayers(true) };
    this.worker.stdin.write(id + '\n');
  }

  controlWindow(token: string, id: number, value: unknown): Promise<boolean> | false {
    const input = this.worker?.stdin;
    if (!this.enabled || token !== this.token || !input?.writable || this.commands.size >= 16) return false;
    const target = [...this.external].find(([, w]) => w.id === id);
    const command = parseWindowCommand(value);
    if (!target || !command) return false;
    const [handle, { pid, rect }] = target;
    let x = 0, y = 0;
    if (command.action === 'resize') {
      const display = screen.getDisplayMatching(rect);
      // A window straddling monitors must keep a reachable part of its title bar.
      if (!screen.getAllDisplays().some(({ workArea: a }) =>
        rect.x < a.x + a.width && rect.x + command.width > a.x &&
        rect.y < a.y + a.height && rect.y + 24 > a.y)) return false;
      x = Math.round(command.width * display.scaleFactor);
      y = Math.round(command.height * display.scaleFactor);
    } else if (command.action === 'move') {
      const origin = { x: Math.round(command.x), y: Math.round(command.y) };
      // Keep part of the title bar reachable, including across adjacent displays.
      const area = screen.getDisplayNearestPoint(origin).workArea;
      const grip = Math.min(48, rect.width);
      const maxX = area.x + area.width - grip;
      const adjacent = origin.x > maxX && screen.getAllDisplays().some(({ workArea: a }) =>
        a.x === area.x + area.width && origin.y >= a.y && origin.y < a.y + a.height);
      if (!adjacent) origin.x = Math.min(origin.x, maxX);
      origin.x = Math.max(origin.x, area.x - rect.width + grip);
      origin.y = Math.max(area.y, Math.min(origin.y, area.y + area.height - 24));
      ({ x, y } = screen.dipToScreenPoint(origin));
    }
    return this.nativeCommand(command.action, handle, pid, x, y);
  }

  private nativeCommand(action: string, ...args: number[]): Promise<boolean> | false {
    const input = this.worker?.stdin;
    if (!input?.writable) return false;
    const serial = this.commandId = (this.commandId % 0x7fffffff) + 1;
    return new Promise(resolve => {
      const timeout = setTimeout(() => this.commands.get(serial)?.(false), 1500);
      this.commands.set(serial, ok => {
        clearTimeout(timeout);
        this.commands.delete(serial);
        resolve(ok);
      });
      input.write([serial, action, ...args].join(':') + '\n');
    });
  }

  private sendDrag(id: number, sample: DragSample) {
    if (this.owner && !this.owner.isDestroyed()) this.owner.webContents.send('effects:drag', id, sample);
  }

  private endDrag() {
    if (!this.drag) return;
    for (const win of this.drag.raised) {
      if (!win.isDestroyed()) win.setAlwaysOnTop(true, 'floating');
    }
    this.drag = undefined;
    if (this.worker?.stdin?.writable) this.worker.stdin.write('0\n');
  }

  private sample(line: string) {
    const [, serial, type, x, y] = line.split(':');
    if (!this.drag || this.drag.id !== Number(serial)) return;
    const { id } = this.drag;
    if (type === 'held' || type === 'up') {
      const point = screen.screenToDipPoint({ x: Number(x), y: Number(y) });
      this.sendDrag(id, { type, ...point });
    } else this.sendDrag(id, { type: 'idle' });
    // 'idle' only stops native sampling. Chromium still owns the pointer.
    if (type === 'up') this.endDrag();
  }

  start(token: string, desktop: boolean, controllers: string[] = []) {
    if (!/^[a-f0-9-]{36}$/.test(token)) return;
    desktop = desktop && process.platform === 'win32';
    if (this.token !== token) {
      this.stop();
      this.token = token;
      screen.on('display-added', this.displaysChanged).on('display-removed', this.displaysChanged)
        .on('display-metrics-changed', this.displaysChanged);
    } else if (this.paused || this.enabled === desktop) {
      // Refresh membership without implicitly resuming a paused session.
      const paused = this.paused;
      this.requested = desktop ? controllers : undefined;
      if (this.enabled) this.setControllers(controllers);
      if (paused && !desktop) this.updateTray();
      return;
    }
    this.requested = desktop ? controllers : undefined;
    if (desktop) return this.resume();
    this.stopEffects();
    this.change();
  }

  disable() {
    if (!this.enabled) return;
    this.stopEffects();
    this.flush();
  }

  resume() {
    if (!this.token || !this.requested || this.enabled) return;
    this.enabled = true;
    this.setControllers(this.requested);
    this.watch();
    this.updateTray();
    this.change();
  }

  stop(token?: string) {
    if (!this.token || (token && token !== this.token)) return;
    screen.removeListener('display-added', this.displaysChanged).removeListener('display-removed', this.displaysChanged)
      .removeListener('display-metrics-changed', this.displaysChanged);
    this.token = this.last = '';
    const paused = this.paused;
    this.requested = undefined;
    for (const win of this.portals.values()) if (!win.isDestroyed()) win.destroy();
    this.portals.clear();
    this.widgetRects.clear();
    this.widgetIds.clear();
    this.stopEffects();
    if (paused) this.updateTray();
  }

  private stopEffects() {
    clearTimeout(this.scheduled);
    this.scheduled = undefined;
    if (this.drag) this.sendDrag(this.drag.id, { type: 'cancel' });
    this.drag = undefined;
    for (const finish of this.commands.values()) finish(false);
    this.controls.stop();
    this.worker?.kill();
    this.worker = undefined;
    this.rows = undefined;
    this.foreground = undefined;
    this.suppressed.clear();
    this.external.clear();
    for (const [name, win] of this.portals) {
      if (this.widgetInput.has(win)) continue;
      this.portals.delete(name);
      if (!win.isDestroyed()) win.destroy();
    }
    if (this.enabled) {
      this.enabled = false;
      this.setControllers([]);
      this.updateTray();
    }
  }

  private displaysChanged = () => {
    for (const [name, win] of this.portals) {
      const display = this.display(name);
      if (!display) { win.destroy(); continue; }
      if (name.startsWith(wallpaperPrefix)) void this.placeWallpaper(win, display);
      else win.setBounds(display.workArea);
      // Recheck the pointer after a display move or DPI change.
      const items = this.widgetRects.get(name);
      if (items?.length) this.setWidgetRects(this.token, name, items);
    }
    this.change();
  };

  private watch() {
    const worker = this.worker = spawn(geometryHelper,
      [], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    createInterface({ input: worker.stdout }).on('line', line => {
      if (this.worker !== worker) return;
      if (line.startsWith('drag:')) return this.sample(line);
      if (line.startsWith('window:')) {
        const [, serial, ok] = line.split(':');
        return this.commands.get(Number(serial))?.(ok === '1');
      }
      this.rows = [];
      this.foreground = undefined;
      for (const row of line.split(';')) {
        const fields = row.split(',');
        const numbers = fields.slice(0, 7).map(Number);
        if (numbers.length !== 7 || !numbers.every(Number.isFinite)) continue;
        const [handle, pid, x, y, width, height, state] = numbers;
        const rect = { x, y, width, height };
        this.rows.push({ handle, pid, rect, state });
        if (fields[7] !== undefined && state !== 1 && state !== 3 && pid !== process.pid) {
          this.foreground = { rect, game: fields[7] === '1', exe: Buffer.from(fields[8] ?? '', 'base64').toString() };
        }
      }
      // The Win32 helper already batches geometry events. A second debounce
      // makes attached visuals trail the window by another frame.
      this.flush();
    });
    const stopped = () => {
      if (this.worker !== worker) return;
      this.rows = undefined;
      this.worker = undefined;
      for (const finish of this.commands.values()) finish(false);
      if (this.drag) this.sendDrag(this.drag.id, { type: 'cancel' });
      this.endDrag();
      this.change();
    };
    worker.stdin.on('error', stopped);
    worker.on('error', stopped).on('exit', stopped);
  }

  // A desktop attachment lives in another window. Send the owner's native
  // move immediately, before the next compositor frame, just like helper moves.
  private moved = () => this.enabled ? this.flush() : this.change();

  change = () => {
    if (!this.token || this.scheduled) return;
    this.scheduled = setTimeout(() => this.flush(), 8);
  };

  private flush() {
    clearTimeout(this.scheduled);
    this.scheduled = undefined;
    if (!this.owner || this.owner.isDestroyed() || !this.token) return;
    const widgets: ScreenState['widgets'] = {};
    const windows: ScreenView[] = [], slots: ScreenState['slots'] = {};
    const rows = this.rows ?? [];
    const order = new Map(rows.map((w, index) => [w.handle, index]));
    const appWindows = new Set<number>();
    for (const [win, item] of this.tracked) {
      if (win.isDestroyed() || (item.kind === 'widget' && !this.enabled)) continue;
      const minimized = win.isMinimized();
      const { id, kind, widget } = item;
      const visible = win.isVisible() && !minimized;
      const handle = rows.length ? win.getNativeWindowHandle().readUInt32LE() : 0;
      if (visible && kind !== 'widget') appWindows.add(handle);
      const z = order.get(handle) ?? rows.length;
      windows.push({ id, kind, widget, rect: minimized ? win.getNormalBounds() : win.getContentBounds(),
        visible, minimized, maximized: win.isMaximized(), z });
      if (widget) {
        const scene = this.scene(win.webContents, widget.instanceId);
        if (scene) widgets[id] = { ...scene, scale: win.webContents.getZoomFactor() };
      }
      if (kind !== 'widget') slots[item.slot] = { id, scale: win.webContents.getZoomFactor() };
    }
    const placed = new Set<string>();
    if (this.enabled) for (const [name, items] of this.widgetRects) {
      const win = this.portals.get(name);
      if (!win || win.isDestroyed() || !items.length) continue;
      const { x, y } = win.getContentBounds();
      const minimized = win.isMinimized();
      const visible = win.isVisible() && !minimized;
      const z = order.get(win.getNativeWindowHandle().readUInt32LE()) ?? rows.length;
      // The last child paints on top. Keep all children between adjacent native windows.
      for (const [index, { id: instance, widget, rect, held, scale = 1 }] of items.entries()) {
        if (placed.has(instance)) continue;
        placed.add(instance);
        const id = this.widgetIds.get(instance) ?? ++this.nextId;
        this.widgetIds.set(instance, id);
        windows.push({ id, kind: 'widget', widget, rect: { ...rect, x: x + rect.x, y: y + rect.y },
          visible, minimized, maximized: false,
          z: held ? -1 : z + (items.length - 1 - index) / items.length });
        const scene = this.scene(this.owner.webContents, instance);
        if (scene) widgets[id] = { ...scene, scale };
      }
    }
    const seen = new Set<number>();
    for (const { handle, pid, rect, state } of rows) {
      // Passive click-through layers still participate in the order map above.
      if (pid === process.pid || state === 3 || seen.size >= 128) continue;
      const minimized = state === 1;
      const previous = this.external.get(handle);
      if (minimized && previous?.pid !== pid) continue;
      if (!minimized && (rect.width < 32 || rect.height < 24)) continue;
      const id = previous?.pid === pid ? previous.id : ++this.nextId;
      const bounds = minimized ? previous!.rect : screen.screenToDipRect(null, rect);
      this.external.set(handle, { id, pid, rect: bounds });
      seen.add(handle);
      windows.push({ id, kind: 'external', rect: bounds, visible: !minimized, minimized, maximized: state === 2, z: order.get(handle)! });
    }
    for (const handle of this.external.keys()) if (!seen.has(handle)) this.external.delete(handle);
    windows.sort((a,b) => a.z - b.z);
    const displays = desktopDisplays();
    this.updateVisibility(displays);
    // Use DWM's visible frames even for Chatter, so cloaked windows on other
    // virtual desktops and our own display-sized projection windows never count.
    const areas = rows.length ? displays.map(d => screen.dipToScreenRect(null, d.workArea)) : [];
    const wallpaperCovered = this.worker ? this.rows?.some(({ handle, pid, rect, state }) => {
      if (state === 1 || state === 3 || (pid === process.pid && !appWindows.has(handle))) return false;
      if (state === 2) return true;
      return areas.some(a => covers(rect, a));
    }) : false;
    const state: ScreenState = { token: this.token, widgets, windows, slots, displays, desktop: this.enabled,
      tracking: !!this.worker, wallpaperCovered };
    const signature = JSON.stringify(state);
    if (this.last === signature) return;
    this.last = signature;
    this.owner.webContents.send('effects:screens', state);
  }
}
