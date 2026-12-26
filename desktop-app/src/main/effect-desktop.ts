import { screen, type BrowserWindow, type Rectangle, type WindowOpenHandlerResponse } from 'electron';
import type { WidgetIdentity, WidgetSceneData } from './widget-native-tools-types';
import { desktopWidgetArea } from './widget-shape';
import { parseWindowCommand } from './effect-window-command';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { join } from 'node:path';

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
  widgets: Record<number, WidgetSceneData & { scale: number }>;
  windows: ScreenView[]; slots: Record<string, { id: number; scale: number }>;
};
export type DragSample = { type: 'held' | 'up'; x: number; y: number } | { type: 'idle' } | { type: 'cancel' };
type Tracked = { id: number; slot: string; kind: ScreenView['kind']; widget?: ScreenView['widget'] };
type External = { handle: number; pid: number; rect: Rectangle; state: number };
const portalPrefix = 'chatter-effect-display-';
const widgetPrefix = 'chatter-widget-display-';
const dragFrame = /^chatter-widget-drag-[a-f0-9-]{36}$/;
const geometryHelper = join(__dirname, 'window-geometry.exe').replace('app.asar\\', 'app.asar.unpacked\\');
type WidgetRect = import('./widget-native-tools-types').DesktopWidgetRect & { widget: WidgetIdentity };
type WidgetDrag = { name: string; win: BrowserWindow; instanceId?: string; rect?: Rectangle; dropping?: boolean };

// Native handles and process IDs are used only in main to join the two window lists.
export class EffectDesktop {
  private tracked = new Map<BrowserWindow, Tracked>();
  private portals = new Map<string, BrowserWindow>();
  private widgetPortals = new Map<string, BrowserWindow>();
  private widgetRects = new Map<string, WidgetRect[]>();
  private widgetInput = new WeakMap<BrowserWindow, { hit: boolean; pressed: boolean; testing?: boolean }>();
  private widgetIds = new Map<string, number>();
  private widgetDrag?: WidgetDrag;
  private external = new Map<number, { id: number; pid: number; rect: Rectangle }>();
  private nextId = 0;
  private commandId = 0;
  private commands = new Map<number, (ok: boolean) => void>();
  private token = '';
  private rows: External[] = [];
  private worker?: ChildProcess;
  private drag?: { name: string; id: number };
  private scheduled?: NodeJS.Timeout;
  private last = '';
  private owner?: BrowserWindow;
  private paused = false;
  enabled = false;

  constructor(private updateTray: () => void,
    private setControllers: (tokens: string[]) => void,
    private scene: (owner: Electron.WebContents, instance: string) => WidgetSceneData | undefined) {}

  bind(owner: BrowserWindow) {
    this.owner = owner;
    this.track(owner, '', 'main');
    owner.webContents.on('did-create-window', (child, { frameName }) => {
      if (/^chatter-chat-[1-9]\d*$/.test(frameName)) this.track(child, frameName, 'chat');
      const widgets = frameName.startsWith(widgetPrefix);
      const preview = dragFrame.test(frameName);
      if (!preview && !widgets && !frameName.startsWith(portalPrefix)) return;
      child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      child.webContents.on('will-navigate', event => event.preventDefault());
      if (preview || widgets) child.webContents.setZoomFactor(1);
      if (preview) {
        if (this.widgetDrag) { child.destroy(); return; }
        this.widgetDrag = { name: frameName, win: child };
        child.setIgnoreMouseEvents(true);
        child.webContents.once('render-process-gone', () => { if (!child.isDestroyed()) child.destroy(); });
        child.once('closed', () => {
          if (this.widgetDrag?.win !== child) return;
          this.widgetDrag = undefined;
          if (this.enabled) this.change();
        });
        return;
      }
      const display = this.display(frameName);
      if (!display) { child.destroy(); return; }
      const portals = widgets ? this.widgetPortals : this.portals;
      portals.set(frameName, child);
      child.once('closed', () => {
        if (portals.get(frameName) === child) {
          portals.delete(frameName);
          if (this.widgetRects.delete(frameName)) this.change();
          if (this.drag?.name === frameName) this.endDrag();
        }
      });
      if (widgets) {
        // Windows can cap the initial transparent window to one monitor.
        child.setBounds(display.workArea);
        child.once('show', () => child.setOpacity(1));
        this.bindWidgetInput(child, frameName);
        return; // Stay hidden until the first non-empty hit region.
      }
      child.setIgnoreMouseEvents(true, { forward: true });
      child.showInactive();
      child.setAlwaysOnTop(true, 'floating');
    });
    owner.once('closed', () => { if (this.owner === owner) { this.closeWidgetDrag(); this.stop(); this.owner = undefined; } });
  }

  track(win: BrowserWindow, slot: string, kind: Tracked['kind'], widget?: Tracked['widget']) {
    this.tracked.set(win, { slot, kind, widget, id: ++this.nextId });
    win.on('move', this.change).on('resize', this.change).on('show', this.change).on('hide', this.change)
      .on('minimize', this.change).on('restore', this.change).on('maximize', this.change).on('unmaximize', this.change);
    win.once('closed', () => { this.tracked.delete(win); this.change(); });
    this.change();
  }

  private display(name: string) {
    const widgets = name.startsWith(widgetPrefix);
    if (!this.token || (widgets ? process.platform !== 'win32' : !this.enabled)) return;
    const prefix = widgets ? widgetPrefix : portalPrefix;
    const displays = desktopDisplays();
    const display = displays.find(d => name === prefix + this.token + '-' + d.id);
    if (!widgets || !display) return display;
    const area = desktopWidgetArea(displays);
    return area ? { ...display, workArea: area } : display;
  }

  portal(name: string): WindowOpenHandlerResponse | undefined {
    const widgets = name.startsWith(widgetPrefix);
    const preview = dragFrame.test(name);
    if (!preview && !widgets && !name.startsWith(portalPrefix)) return;
    if (preview && (process.platform !== 'win32' || this.widgetDrag)) return { action: 'deny' };
    const bounds = preview ? { width: 1, height: 1 } : this.display(name)?.workArea;
    if (!bounds || (widgets ? this.widgetPortals : this.portals).has(name)) return { action: 'deny' };
    return { action: 'allow', overrideBrowserWindowOptions: {
      ...bounds, show: false, transparent: true, frame: false, hasShadow: false,
      ...(widgets && { opacity: 0 }),
      focusable: widgets, resizable: false, movable: false, skipTaskbar: true, alwaysOnTop: !widgets,
      fullscreenable: false, backgroundColor: '#00000000', enableLargerThanScreen: true,
      webPreferences: { nodeIntegration: false, contextIsolation: true, backgroundThrottling: false,
        ...((widgets || preview) && { zoomFactor: 1 }) },
    } };
  }

  closeWidgetDrag() {
    const win = this.widgetDrag?.win;
    if (win && !win.isDestroyed()) win.destroy();
  }

  moveWidgetDrag(name: string, rect: Rectangle, instanceId?: string) {
    const drag = this.widgetDrag;
    if (!drag || drag.name !== name || drag.dropping || drag.win.isDestroyed() || !rect) return;
    const { x, y, width, height } = rect;
    if (![x, y, width, height].every(v => Number.isFinite(v) && Math.abs(v) <= 100000) ||
      width < 1 || height < 1 || width > 16384 || height > 16384) return;
    const next = { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
    if (drag.rect?.width === next.width && drag.rect.height === next.height) drag.win.setPosition(next.x, next.y);
    else drag.win.setBounds(next);
    if (!drag.rect) drag.win.showInactive();
    drag.rect = next;
    drag.instanceId = instanceId;
    if (this.enabled && instanceId) this.change();
  }

  async widgetDropTarget(name: string, point: Electron.Point): Promise<Electron.Point | null> {
    const surface = this.widgetPortals.get(name);
    const drag = this.widgetDrag, owner = this.owner;
    if (!surface && (!drag || drag.name !== name || drag.dropping || drag.win.isDestroyed())) return null;
    if (!owner || owner.isDestroyed() ||
      !owner.isVisible() || owner.isMinimized() || !Number.isFinite(point?.x) || !Number.isFinite(point?.y)) return null;
    const area = owner.getContentBounds();
    const x = point.x - area.x, y = point.y - area.y;
    if (x < 0 || y < 0 || x >= area.width || y >= area.height) return null;
    // The preview ignores mouse input. Only test the release point, without starting desktop tracking.
    if (surface) {
      const input = this.widgetInput.get(surface)!;
      input.pressed = false;
      input.testing = true;
      surface.setIgnoreMouseEvents(true, { forward: true });
      input.hit = false;
    } else if (drag) drag.dropping = true;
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
    if (!hit || (surface ? surface.isDestroyed() : this.widgetDrag !== drag) || owner.isDestroyed() || !owner.isVisible() || owner.isMinimized()) return null;
    const zoom = owner.webContents.getZoomFactor();
    return { x: x / zoom, y: y / zoom };
  }

  bindWidgetSurface(win: BrowserWindow) {
    const name = 'desktop';
    this.widgetPortals.set(name, win);
    this.bindWidgetInput(win, name);
    win.webContents.on('render-process-gone', () => {
      if (win.isDestroyed()) return;
      this.widgetRects.delete(name);
      const input = this.widgetInput.get(win)!;
      input.pressed = input.testing = input.hit = false;
      win.setIgnoreMouseEvents(true, { forward: true });
      win.hide();
    });
    win.once('closed', () => {
      if (this.widgetPortals.get(name) !== win) return;
      this.widgetPortals.delete(name);
      this.widgetRects.delete(name);
      this.change();
    });
  }

  private bindWidgetInput(child: BrowserWindow, frameName: string) {
    // Like DesktopOverlay, forward motion through transparent space. Changing
    // the Win32 clipping region repaints exposed strips white during a drag.
    const input = { hit: false, pressed: false };
    this.widgetInput.set(child, input);
    child.setIgnoreMouseEvents(true, { forward: true });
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
    return [...this.widgetPortals.values()].includes(win);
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
    win.setIgnoreMouseEvents(!hit, hit ? undefined : { forward: true });
  }

  setWidgetRects(token: string, name: string, items: WidgetRect[]) {
    const win = this.widgetPortals.get(name);
    if ((name !== 'desktop' && token !== this.token) || !win || win.isDestroyed() || !Array.isArray(items)) return false;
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
    this.widgetRects.set(name, items);
    if (!items.length) win.hide();
    else {
      this.widgetHit(win, name);
      if (!win.isVisible()) win.showInactive();
    }
    if (this.enabled) this.change();
    return true;
  }

  interactive(name: string, enabled: boolean) {
    const win = this.portals.get(name);
    if (!win || win.isDestroyed()) return;
    win.setIgnoreMouseEvents(!enabled, enabled ? undefined : { forward: true });
  }

  capture(name: string, id: number, active: boolean) {
    if (!active) {
      if (this.drag?.name === name && this.drag.id === id) this.endDrag();
      return;
    }
    if (!this.enabled || !this.portals.has(name) || !this.worker?.stdin?.writable) {
      this.sendDrag(id, { type: 'idle' });
      return;
    }
    this.drag = { name, id };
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
    const serial = this.commandId = (this.commandId % 0x7fffffff) + 1;
    return new Promise(resolve => {
      const timeout = setTimeout(() => this.commands.get(serial)?.(false), 1500);
      this.commands.set(serial, ok => {
        clearTimeout(timeout);
        this.commands.delete(serial);
        resolve(ok);
      });
      input.write([serial, command.action, handle, pid, x, y].join(':') + '\n');
    });
  }

  private sendDrag(id: number, sample: DragSample) {
    if (this.owner && !this.owner.isDestroyed()) this.owner.webContents.send('effects:drag', id, sample);
  }

  private endDrag() {
    if (!this.drag) return;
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
    if (type !== 'held') this.drag = undefined;
  }

  start(token: string, desktop: boolean, controllers: string[] = []) {
    if (!/^[a-f0-9-]{36}$/.test(token)) return;
    // Joining an existing session must not undo the user's tray switch.
    if (this.paused && token === this.token && desktop) return;
    this.paused = false;
    desktop = desktop && process.platform === 'win32';
    if (this.token === token && this.enabled === desktop) {
      if (desktop) this.setControllers(controllers);
      return;
    }
    if (this.token !== token) {
      this.stop();
      this.token = token;
      screen.on('display-added', this.displaysChanged).on('display-removed', this.displaysChanged)
        .on('display-metrics-changed', this.displaysChanged);
    } else this.stopEffects();
    this.enabled = desktop;
    if (this.enabled) {
      this.setControllers(controllers);
      this.watch();
      this.updateTray();
    }
    this.change();
  }

  disable() {
    if (!this.token) return;
    this.start(this.token, false);
    this.paused = true;
  }

  stop(token?: string) {
    if (!this.token || (token && token !== this.token)) return;
    screen.removeListener('display-added', this.displaysChanged).removeListener('display-removed', this.displaysChanged)
      .removeListener('display-metrics-changed', this.displaysChanged);
    this.token = this.last = '';
    this.paused = false;
    // The independent native host outlives the theme session.
    for (const [name, win] of this.widgetPortals) if (name !== 'desktop' && !win.isDestroyed()) win.destroy();
    this.widgetIds.clear();
    this.stopEffects();
  }

  private stopEffects() {
    clearTimeout(this.scheduled);
    this.scheduled = undefined;
    this.drag = undefined;
    for (const finish of this.commands.values()) finish(false);
    this.worker?.kill();
    this.worker = undefined;
    this.rows = [];
    this.external.clear();
    for (const w of this.portals.values()) if (!w.isDestroyed()) w.destroy();
    this.portals.clear();
    if (this.enabled) {
      this.enabled = false;
      this.setControllers([]);
      this.updateTray();
    }
  }

  private displaysChanged = () => {
    for (const [name, win] of [...this.portals, ...this.widgetPortals]) {
      if (name === 'desktop') continue;
      const display = this.display(name);
      if (!display) { win.destroy(); continue; }
      win.setBounds(display.workArea);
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
      for (const row of line.split(';')) {
        const numbers = row.split(',').map(Number);
        if (numbers.length !== 7 || !numbers.every(Number.isFinite)) continue;
        const [handle, pid, x, y, width, height, state] = numbers;
        this.rows.push({ handle, pid, rect: { x, y, width, height }, state });
      }
      // The Win32 helper already batches geometry events. A second debounce
      // makes attached visuals trail the window by another frame.
      clearTimeout(this.scheduled);
      this.scheduled = undefined;
      this.flush();
    });
    const stopped = () => {
      if (this.worker !== worker) return;
      this.rows = [];
      this.worker = undefined;
      for (const finish of this.commands.values()) finish(false);
      if (this.drag) this.sendDrag(this.drag.id, { type: 'cancel' });
      this.drag = undefined;
      this.change();
    };
    worker.stdin.on('error', stopped);
    worker.on('error', stopped).on('exit', stopped);
  }

  change = () => {
    if (!this.token || this.scheduled) return;
    this.scheduled = setTimeout(() => {
      this.scheduled = undefined;
      this.flush();
    }, 8);
  };

  private flush() {
    if (!this.owner || this.owner.isDestroyed() || !this.token) return;
    const widgets: ScreenState['widgets'] = {};
    const windows: ScreenView[] = [], slots: ScreenState['slots'] = {};
    const order = new Map(this.rows.map((w, index) => [w.handle, index]));
    for (const [win, item] of this.tracked) {
      if (win.isDestroyed() || (item.kind === 'widget' && !this.enabled)) continue;
      const minimized = win.isMinimized();
      const { id, kind, widget } = item;
      const z = this.rows.length ? order.get(win.getNativeWindowHandle().readUInt32LE()) ?? this.rows.length : 0;
      windows.push({ id, kind, widget, rect: minimized ? win.getNormalBounds() : win.getContentBounds(),
        visible: win.isVisible() && !minimized, minimized, maximized: win.isMaximized(), z });
      if (widget) {
        const scene = this.scene(win.webContents, widget.instanceId);
        if (scene) widgets[id] = { ...scene, scale: win.webContents.getZoomFactor() };
      }
      if (kind !== 'widget') slots[item.slot] = { id, scale: win.webContents.getZoomFactor() };
    }
    const placed = new Set<string>();
    if (this.enabled) for (const [name, items] of this.widgetRects) {
      const win = this.widgetPortals.get(name);
      if (!win || win.isDestroyed() || !items.length) continue;
      const { x, y } = win.getContentBounds();
      const minimized = win.isMinimized();
      const visible = win.isVisible() && !minimized;
      const z = order.get(win.getNativeWindowHandle().readUInt32LE()) ?? this.rows.length;
      // The last child paints on top. Keep all children between adjacent native windows.
      for (const [index, { id: instance, widget, rect }] of items.entries()) {
        if (placed.has(instance)) continue;
        placed.add(instance);
        const preview = this.widgetDrag?.instanceId === instance ? this.widgetDrag.rect : undefined;
        const id = this.widgetIds.get(instance) ?? ++this.nextId;
        this.widgetIds.set(instance, id);
        windows.push({ id, kind: 'widget', widget, rect: preview ?? { ...rect, x: x + rect.x, y: y + rect.y },
          visible: !!preview || visible, minimized: !preview && minimized, maximized: false,
          z: preview ? -1 : z + (items.length - 1 - index) / items.length });
        const scene = this.scene(name === 'desktop' ? win.webContents : this.owner.webContents, instance);
        if (scene) widgets[id] = { ...scene, scale: name === 'desktop' ? 1 : this.owner.webContents.getZoomFactor() };
      }
    }
    const seen = new Set<number>();
    for (const { handle, pid, rect, state } of this.rows) {
      if (pid === process.pid || seen.size >= 128) continue;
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
    const state: ScreenState = { token: this.token, widgets, windows, slots, displays, desktop: this.enabled, tracking: !!this.worker };
    const signature = JSON.stringify(state);
    if (this.last === signature) return;
    this.last = signature;
    this.owner.webContents.send('effects:screens', state);
  }
}
