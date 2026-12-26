import type { BrowserWindow, Point, Rectangle, WebContents } from 'electron';
import type { AppearanceShellState } from './appearance-shell-types';
import type { WidgetInstance, WidgetSnapshot } from './widgets';
import { desktopGripVisible, resolveWidgetShapeSize, normalizeWidgetShape, widgetPreset, WIDGET_MIN_SIZE } from './widget-shape';

export type NativeWidgetSpeechContext = {
  viewId: string;
  chatId: number;
  speech: AppearanceShellState['speech'];
  dice?: AppearanceShellState['dice'];
  level: number | null;
};
export type NativeWidgetSpeechUpdate = { scope: string; revision: number; value: NativeWidgetSpeechContext | null };

export type DesktopDrop = Point & { id: string; offset?: Point };
export type DesktopSurface = { area: Rectangle; displays: import('./effect-desktop').ScreenDisplay[] };
export type DesktopAction = { id: string } & (
  | { type: 'close' | 'reset' }
  | { type: 'return'; point: Point; offset: Point; width: number; height: number }
);

export type NativeWidgetState = {
  surface?: DesktopSurface;
  scope: string;
  placement: 'desktop' | 'tray' | 'taskbar';
  instances: WidgetInstance[];
  profiles: WidgetSnapshot['profiles'];
  projects?: WidgetSnapshot['projects'];
  speech?: NativeWidgetSpeechUpdate;
  manualSize?: boolean;
  supportsWindowMove?: boolean;
  safeMode?: boolean;
};

export type NativeBounds = Rectangle & { manualSize?: boolean };

type Host = { window: BrowserWindow; placement: NativeWidgetState['placement']; id?: string; trayInstanceId?: string; manualSize?: boolean; appliedLayout?: string; appliedShape: NonNullable<WidgetInstance['shape']>; autoSize: { width: number; height: number } };

export function nativeWidgetWindowOptions(placement: NativeWidgetState['placement']) {
  return {
    skipTaskbar: placement !== 'taskbar',
    alwaysOnTop: placement === 'tray',
    resizable: false,
    minimizable: placement === 'taskbar',
  };
}

export function taskbarWidgetAppId(storageId: string) {
  return 'com.ncherepov.chatter.Widget.' + storageId;
}

export class NativeWidgetWindows {
  private scope?: string;
  private snapshot?: WidgetSnapshot;
  private windows = new Map<string, Host>();
  private tray?: Host;
  private desktop?: Host;
  private surface?: DesktopSurface;
  private speech?: NativeWidgetSpeechUpdate;
  private speechRevision = 0;

  constructor(private readonly options: {
    sharedDesktop?: boolean;
    desktopSurface?: () => DesktopSurface | undefined;
    create: (placement: Host['placement'], bounds: Rectangle, scope: string, item?: WidgetInstance) => BrowserWindow;
    load: (window: BrowserWindow) => Promise<unknown>;
    workArea: (anchor?: Rectangle) => Rectangle;
    readBounds: (scope: string, id: string) => NativeBounds | undefined;
    saveBounds: (scope: string, id: string, bounds: NativeBounds) => void;
    setVisible: (contents: WebContents, visible: boolean) => void;
    release: (contents: WebContents) => void;
  }) {}

  desktopItem(scope: string, id: string) {
    return this.scope === scope && this.options.sharedDesktop
      ? this.snapshot?.instances.find(item => item.id === id && item.placement === 'desktop' && !item.collapsed)
      : undefined;
  }

  desktopBounds(scope: string, id: string, change?: NativeBounds | 'reset'): NativeBounds | undefined {
    const item = this.desktopItem(scope, id);
    if (!item) return;
    if (change) {
      if (change === 'reset') {
        const saved = this.options.readBounds(scope, id);
        if (saved) this.options.saveBounds(scope, id, { ...saved, manualSize: false });
      } else {
        const { x, y, width, height, manualSize } = change;
        if (![x, y, width, height].every(Number.isSafeInteger) || width < 1 || height < 1) return;
        this.options.saveBounds(scope, id, { x, y, width, height, manualSize: manualSize === true });
      }
    }
    return this.initialBounds(item).bounds;
  }

  private initialBounds(item: WidgetInstance, drop?: DesktopDrop) {
    const cursor = item.placement === 'desktop' && drop?.id === item.id ? drop : undefined;
    // A live drag brings its own size. Menu placements still restore desktop geometry.
    const saved = cursor?.offset ? undefined : this.options.readBounds(this.scope!, item.id);
    const landing = cursor?.offset ? {
      x: cursor.x - cursor.offset.x, y: cursor.y - cursor.offset.y, width: item.width, height: item.height,
    } : cursor ? undefined : saved;
    const candidate = landing ?? saved;
    const area = item.placement === 'desktop' && candidate && this.surface && desktopGripVisible(this.surface.displays, candidate)
      ? this.surface.area : this.options.workArea(cursor ? { x: cursor.x, y: cursor.y, width: 1, height: 1 } : saved);
    const autoSize = {
      width: Math.max(WIDGET_MIN_SIZE.width, (saved?.manualSize ? saved.width : undefined) ?? item.width),
      height: Math.max(WIDGET_MIN_SIZE.height, (saved?.manualSize ? saved.height : undefined) ?? item.height),
    };
    const size = resolveWidgetShapeSize(autoSize, saved?.manualSize ? 'auto' : item.shape, area);
    const width = Math.round(size.width), height = Math.round(size.height);
    const x = Math.max(area.x, Math.min(area.x + area.width - width, Math.round(cursor ? cursor.x - (cursor.offset?.x ?? width / 2) : saved?.x ?? (area.x + item.x))));
    const y = Math.max(area.y, Math.min(area.y + area.height - height, Math.round(cursor ? cursor.y - (cursor.offset?.y ?? height / 2) : saved?.y ?? (area.y + item.y))));
    if (cursor) this.options.saveBounds(this.scope!, item.id, { x, y, ...autoSize, manualSize: saved?.manualSize });
    return { bounds: { x, y, width, height, manualSize: saved?.manualSize }, autoSize };
  }

  sync(scope: string | null, snapshot?: WidgetSnapshot, drop?: DesktopDrop) {
    if (this.scope !== (scope ?? undefined)) {
      this.clear();
      this.speech = undefined;
    }
    this.scope = scope ?? undefined;
    this.snapshot = scope ? snapshot : undefined;
    this.surface = this.snapshot?.instances.some(i => i.placement === 'desktop' && !i.collapsed)
      ? this.options.desktopSurface?.() : undefined;
    if (drop && scope) {
      const dropped = this.desktopItem(scope, drop.id);
      if (dropped) this.initialBounds(dropped, drop);
    }
    if (this.surface && !this.options.sharedDesktop) {
      const area = this.surface.area;
      if (!this.desktop) this.open('desktop', area, area);
      else {
        const old = this.desktop.window.getContentBounds();
        if (old.x !== area.x || old.y !== area.y || old.width !== area.width || old.height !== area.height)
          this.desktop.window.setBounds(area);
      }
    } else if (this.desktop) this.destroy(this.desktop);
    const individual = (this.snapshot?.instances ?? []).filter(item =>
      ((!this.options.sharedDesktop && item.placement === 'desktop') || item.placement === 'taskbar') && !item.collapsed);
    for (const [id, host] of this.windows) {
      const item = individual.find(item => item.id === id && item.placement === host.placement);
      if (!item) this.destroy(host);
      else {
        if (host.window.getTitle() !== item.name) host.window.setTitle(item.name);
        this.applyShape(host, item.shape);
      }
    }
    for (const item of individual) {
      if (!this.windows.has(item.id)) {
        const { bounds: { x, y, width, height, manualSize }, autoSize } = this.initialBounds(item, drop);
        this.open(item.placement === 'taskbar' ? 'taskbar' : 'desktop', { x, y, width, height }, autoSize, item, undefined, manualSize);
      }
    }
    if (this.tray) {
      const trayInstances = this.instances(this.tray);
      if (!trayInstances.length) this.destroy(this.tray);
      else this.applyShape(this.tray, trayInstances.length === 1 ? trayInstances[0].shape : 'auto');
    }
    for (const host of this.hosts()) {
      const contents = host.window.webContents;
      if (!contents.isDestroyed() && !contents.isLoadingMainFrame())
        contents.send('widgets:native-state-changed');
    }
  }

  toggleTray(anchor?: Rectangle, instanceId?: string) {
    const widgets = this.snapshot?.instances.some(item => item.placement === 'tray' && !item.collapsed && (!instanceId || item.id === instanceId));
    if (!this.scope || !widgets) return false;
    if (this.tray) {
      const same = this.tray.trayInstanceId === instanceId;
      this.destroy(this.tray);
      if (same) return true;
    }
    const area = this.options.workArea(anchor);
    const trayItems = this.snapshot?.instances.filter(item => item.placement === 'tray' && !item.collapsed
      && (!instanceId || item.id === instanceId));
    const selected = trayItems?.length === 1 ? trayItems[0] : undefined;
    const autoSize = { width: Math.min(360, selected?.width ?? 360), height: selected?.height ?? 420 };
    const size = resolveWidgetShapeSize(autoSize, selected?.shape, area);
    const width = Math.round(size.width), height = Math.round(size.height);
    const x = Math.max(area.x, Math.min(area.x + area.width - width, (anchor?.x ?? area.x + area.width) - width + (anchor?.width ?? 0)));
    const y = Math.max(area.y, Math.min(area.y + area.height - height, (anchor?.y ?? area.y + area.height) - height));
    this.open('tray', { x, y, width, height }, autoSize, undefined, instanceId);
    return true;
  }

  ownsSurface(contents: WebContents) {
    return this.desktop?.window.webContents === contents;
  }

  owns(contents: WebContents) {
    return this.hosts().some(host => host.window.webContents === contents);
  }

  state(contents: WebContents): NativeWidgetState | null {
    const host = this.hosts().find(item => item.window.webContents === contents);
    if (!host || !this.scope || !this.snapshot) return null;
    const instances = this.instances(host);
    return {
      scope: this.scope, placement: host.placement, instances: host.manualSize ? instances.map(item => ({ ...item, shape: 'auto', sizing: 'fixed' })) : instances, speech: this.speech, manualSize: host.manualSize,
      surface: host === this.desktop ? this.surface : undefined,
      supportsWindowMove: host !== this.desktop,
      profiles: this.snapshot.profiles.filter(profile => instances.some(item => item.projectId === profile.id)),
      projects: this.snapshot.projects.filter(project => instances.some(item => item.projectId === project.id)),
    };
  }

  allows(contents: WebContents, scope: unknown, id: unknown) {
    const state = this.state(contents);
    return state?.scope === scope && state?.instances.some(item => item.id === id) === true;
  }

  move(contents: WebContents, raw: unknown) {
    const position = raw as { x?: number; y?: number } | null;
    if (typeof position?.x !== 'number' || typeof position.y !== 'number'
      || !Number.isFinite(position.x) || !Number.isFinite(position.y)) return;
    const host = this.hosts().find(item => item.window.webContents === contents);
    if (!host || host === this.desktop || host.placement === 'tray' || host.window.isMinimized()) return;
    host.window.setPosition(Math.round(position.x), Math.round(position.y));
  }

  resize(contents: WebContents, raw: unknown) {
    const size = raw as { width?: number; height?: number } | null;
    if (typeof size?.width !== 'number' || typeof size.height !== 'number'
      || !Number.isFinite(size.width) || !Number.isFinite(size.height)) return;
    const host = this.hosts().find(item => item.window.webContents === contents);
    const instance = host && this.instances(host)[0];
    if (!host || host === this.desktop || !instance || host.placement === 'tray' || host.window.isMinimized()) return;
    if (!host.manualSize) {
      host.manualSize = true;
      host.appliedShape = 'auto';
      host.window.webContents.send('widgets:native-state-changed');
    }
    const edge = (raw as { edge?: unknown }).edge;
    this.applySize(host, { width: Math.max(WIDGET_MIN_SIZE.width, size.width), height: Math.max(WIDGET_MIN_SIZE.height, size.height) }, 'auto',
      typeof edge === 'string' ? edge : undefined);
  }

  resetInstanceSize(scope: string, id: string, shape: WidgetInstance['shape']) {
    if (this.desktopItem(scope, id)) {
      this.desktopBounds(scope, id, 'reset');
      return;
    }
    if (scope !== this.scope) return;
    const host = this.hosts().find(item => this.instances(item).some(instance => instance.id === id));
    if (host) this.resetManualSize(host.window.webContents, shape);
  }

  resetManualSize(contents: WebContents, shape?: WidgetInstance['shape']) {
    const host = this.hosts().find(item => item.window.webContents === contents);
    if (!host || host === this.desktop || host.window.isDestroyed()) return;
    const selected = normalizeWidgetShape(shape ?? (host.manualSize ? 'auto' : this.instances(host)[0]?.shape));
    host.manualSize = false;
    host.appliedShape = selected;
    host.appliedLayout = undefined;
    const preset = widgetPreset(selected);
    host.autoSize = { width: preset.width, height: preset.height };
    this.applySize(host, host.autoSize, selected);
    if (host.id) this.options.saveBounds(this.scope!, host.id, { ...host.window.getBounds(), manualSize: false });
    host.window.webContents.send('widgets:native-state-changed');
  }

  private applyShape(host: Host, shape: WidgetInstance['shape'] = 'auto') {
    shape = normalizeWidgetShape(shape);
    const instance = this.instances(host)[0];
    const size = instance ? { width: instance.width, height: instance.height } : host.autoSize;
    const key = shape + ':' + size.width + ':' + size.height;
    if (host.manualSize || host.appliedLayout === key || host.window.isMinimized()) return;
    host.appliedShape = shape;
    host.appliedLayout = key;
    host.autoSize = size;
    this.applySize(host, size, shape);
  }

  private applySize(host: Host, size: { width: number; height: number }, shape: WidgetInstance['shape'], edge?: string) {
    const bounds = host.window.getBounds(), area = this.options.workArea(bounds);
    const geometry = resolveWidgetShapeSize(size, shape, area);
    const width = Math.round(geometry.width), height = Math.round(geometry.height);
    const left = edge === 'w' || edge === 'sw' || edge === 'nw';
    const top = edge === 'n' || edge === 'ne' || edge === 'nw';
    const x = Math.max(area.x, Math.min(area.x + area.width - width, left ? bounds.x + bounds.width - width : bounds.x));
    const y = Math.max(area.y, Math.min(area.y + area.height - height, top ? bounds.y + bounds.height - height : bounds.y));
    if (width !== bounds.width || height !== bounds.height || x !== bounds.x || y !== bounds.y)
      host.window.setBounds({ x, y, width, height });
  }

  /** Ignore obsolete content-size reports from an older renderer. Geometry belongs to the host. */
  fitContent(_contents: WebContents, _raw: unknown) {}

  publishSpeech(scope: string, raw: unknown) {
    if (scope !== this.scope) return;
    let value: NativeWidgetSpeechContext | null = null;
    if (raw !== null) {
      const next = raw as NativeWidgetSpeechContext | undefined;
      if (!next || typeof next.viewId !== 'string' || !next.viewId || next.viewId.length > 128
        || !Number.isSafeInteger(next.chatId) || next.chatId <= 0 || !next.speech
        || !['idle', 'loading', 'playing', 'paused'].includes(next.speech.status)) return;
      const { messageId, status } = next.speech;
      if (status === 'idle' ? messageId !== null : !Number.isSafeInteger(messageId) || messageId! <= 0) return;
      if (next.level !== null && (status !== 'playing' || !Number.isFinite(next.level) || next.level < 0 || next.level > 1)) return;
      if (next.dice && (typeof next.dice.enabled !== 'boolean'
        || !['normal', 'always_one', 'always_twenty'].includes(next.dice.mode)
        || !['idle', 'rolling', 'success', 'crit', 'fail', 'crit_fail'].includes(next.dice.status)
        || next.dice.value !== null && (!Number.isInteger(next.dice.value) || next.dice.value < 1 || next.dice.value > 20))) return;
      value = { viewId: next.viewId, chatId: next.chatId, speech: { messageId, status }, level: next.level,
        ...(next.dice ? { dice: { enabled: next.dice.enabled, mode: next.dice.mode, status: next.dice.status, value: next.dice.value, canControl: false } } : {}) };
    }
    this.speech = { scope, revision: ++this.speechRevision, value };
    this.publish('widgets:native-speech', this.speech);
  }

  publish(channel: string, payload: unknown) {
    for (const host of this.hosts()) {
      const contents = host.window.webContents;
      if (!contents.isDestroyed() && !contents.isLoadingMainFrame()) contents.send(channel, payload);
    }
  }

  private instances(host: Host) {
    return (this.snapshot?.instances ?? []).filter(item => item.placement === host.placement
      && !item.collapsed && (!host.id || host.id === item.id) && (!host.trayInstanceId || host.trayInstanceId === item.id));
  }

  private hosts() {
    return [...this.windows.values(), ...(this.tray ? [this.tray] : []), ...(this.desktop ? [this.desktop] : [])];
  }

  private clear() {
    for (const host of this.hosts()) this.destroy(host);
  }

  private destroy(host: Host) {
    if (host.id && this.windows.get(host.id) === host) this.windows.delete(host.id);
    if (this.tray === host) this.tray = undefined;
    if (this.desktop === host) this.desktop = undefined;
    if (!host.window.isDestroyed()) host.window.destroy();
  }

  private open(placement: Host['placement'], bounds: Rectangle, autoSize: Host['autoSize'],
    item?: WidgetInstance, trayInstanceId?: string, manualSize?: boolean) {
    const scope = this.scope!, id = item?.id;
    const window = this.options.create(placement, bounds, scope, item);
    const contents = window.webContents;
    const host: Host = { window, placement, id, trayInstanceId, appliedShape: 'auto', autoSize, manualSize };
    const instances = this.instances(host);
    if (!manualSize && instances.length === 1) host.appliedShape = instances[0].shape ?? 'auto';
    if (id) this.windows.set(id, host);
    else if (placement === 'desktop') this.desktop = host;
    else this.tray = host;
    let initialMinimize = placement === 'taskbar';
    const syncVisibility = () => this.options.setVisible(contents, !initialMinimize && window.isVisible() && !window.isMinimized());
    window.on('show', syncVisibility).on('hide', syncVisibility).on('minimize', syncVisibility);
    window.on('restore', () => {
      const instance = this.instances(host)[0];
      if (instance && host !== this.desktop) this.applyShape(host, instance.shape);
      syncVisibility();
    });
    syncVisibility();
    let timer: ReturnType<typeof setTimeout> | undefined, pending: NativeBounds | undefined;
    const persist = () => {
      clearTimeout(timer);
      if (!id || !pending) return;
      this.options.saveBounds(scope, id, { ...pending, manualSize: host.manualSize });
      pending = undefined;
    };
    const geometryChanged = () => {
      if (window.isMinimized()) return;
      const bounds = window.getBounds();
      if (host.appliedShape === 'auto') host.autoSize = { width: bounds.width, height: bounds.height };
      pending = { ...bounds, ...host.autoSize };
      clearTimeout(timer);
      timer = setTimeout(persist, 100);
    };
    if (id) window.on('move', geometryChanged).on('resize', geometryChanged);
    window.once('closed', () => {
      if (id && this.windows.get(id) === host) this.windows.delete(id);
      if (this.tray === host) this.tray = undefined;
      if (this.desktop === host) this.desktop = undefined;
      this.options.release(contents);
      persist();
    });
    window.once('ready-to-show', () => {
      if (window.isDestroyed() || host === this.desktop) return; // Surface shows after its first hit map.
      if (placement === 'tray') window.show();
      else {
        window.showInactive();
        if (placement === 'taskbar') window.minimize();
      }
      initialMinimize = false;
      syncVisibility();
    });
    void this.options.load(window).catch(() => this.destroy(host));
  }
}
