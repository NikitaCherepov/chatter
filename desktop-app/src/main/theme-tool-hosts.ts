import { BrowserWindow, View, WebContentsView, type WebContents, type Rectangle } from 'electron';
import * as path from 'node:path';
import {
  type ThemeToolsState,
  type ThemeToolPlacement,
  type ToolRect,
  type ToolKind,
} from './tool-surfaces-types';
import type { ChatterBrowser } from './browser';
type BrowserToolId = 'browser' | 'youtube-music';
type ToolStatus = { id: string; toolId: ToolKind; ready: boolean; error?: string };
type Host = {
  id: string;
  key: string;
  toolId: ToolKind;
  surface: 'shell' | 'widget';
  requested: boolean;
  blocked: boolean;
  onStatus?: (status: ToolStatus) => void;
  scope: string;
  owner: WebContents;
  parent: View;
  host: BrowserWindow;
  clip: View;
  view: WebContentsView;
  browserClip?: View;
  browserOwner?: string;
  browserBounds?: ToolRect;
  visible: boolean;
  factor: number;
  offset: Rectangle;
  clipSize: { width: number; height: number };
  chatId: number | null;
  ready: boolean;
};
export class ThemeToolHosts {
  private hosts = new Map<string, Host>();
  constructor(
    private options: {
      load: (contents: WebContents, query: Record<string, string>) => Promise<void>;
      browser: (toolId: BrowserToolId) => ChatterBrowser | null | undefined;
      openExternal: (url: string) => void;
      focus?: (key: string, id: ToolKind) => void;
    },
  ) {}
  trusted(contents: WebContents) {
    return [...this.hosts.values()].some((host) => host.view.webContents === contents);
  }
  broadcast(channel: string, value: unknown) {
    for (const host of this.hosts.values())
      if (!host.view.webContents.isDestroyed()) host.view.webContents.send(channel, value);
  }
  /** All bounds are parent-relative physical pixels, already clipped by the isolated shell host. */
  place(
    key: string,
    owner: WebContents,
    host: BrowserWindow,
    parent: View,
    state: ThemeToolsState,
    p: ThemeToolPlacement,
    factor: number,
    onStatus?: (status: ToolStatus) => void,
    surface: Host['surface'] = 'shell',
  ) {
    const instance = state.instances.find(
      (item) => item.id === p.id && item.presentation === 'theme',
    );
    const tool = state.catalog.find((item) => item.id === p.id && item.available && item.embedded);
    if (!instance || !tool) return;
    const id = key + ':' + p.id;
    let entry = this.hosts.get(id);
    if (entry && (entry.scope !== state.scopeId || entry.chatId !== instance.chatId)) {
      this.remove(id);
      entry = undefined;
    }
    if (!entry) {
      if (!p.visible || instance.minimized) return;
      const clip = new View();
      const view = new WebContentsView({
        webPreferences: {
          preload: path.join(__dirname, 'preload.js'),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          backgroundThrottling: false,
        },
      });
      clip.addChildView(view);
      clip.setVisible(false);
      parent.addChildView(clip);
      entry = {
        id,
        key,
        toolId: p.id,
        surface,
        requested: false,
        blocked: false,
        onStatus,
        scope: state.scopeId,
        owner,
        parent,
        host,
        clip,
        view,
        visible: false,
        factor,
        offset: { x: 0, y: 0, width: 1, height: 1 },
        clipSize: { width: 1, height: 1 },
        chatId: instance.chatId,
        ready: false,
      };
      this.hosts.set(id, entry);
      view.webContents.setWindowOpenHandler(({ url }) => {
        this.options.openExternal(url);
        return { action: 'deny' };
      });
      view.webContents.on('will-navigate', (event) => event.preventDefault());
      const created = entry;
      view.webContents.on('focus', () => { if (created.visible) this.options.focus?.(key, p.id); });
      view.webContents.on('did-finish-load', () => {
        if (this.hosts.get(id) !== created) return;
        created.ready = true;
        this.status(created);
      });
      view.webContents.on('render-process-gone', () =>
        this.status(created, 'tool_renderer_failed'),
      );
      const query = {
        toolWindow: p.id,
        embeddedTool: '1',
        ...(instance.chatId ? { activeChatId: String(instance.chatId) } : {}),
      };
      void this.options
        .load(view.webContents, query)
        .catch(() => this.status(created, 'tool_load_failed'));
    }
    entry.factor = factor;
    const c = p.clip,
      b = p.bounds;
    entry.requested = p.visible && !instance.minimized && c.width > 0 && c.height > 0;
    entry.clipSize = {
      width: Math.max(0, Math.round(c.width)),
      height: Math.max(0, Math.round(c.height)),
    };
    entry.offset = {
      x: Math.round(b.x - c.x),
      y: Math.round(b.y - c.y),
      width: Math.max(1, Math.round(b.width)),
      height: Math.max(1, Math.round(b.height)),
    };
    entry.clip.setBounds({ x: Math.round(c.x), y: Math.round(c.y), ...entry.clipSize });
    entry.view.setBounds(entry.offset);
    entry.view.webContents.setZoomFactor(factor);
    this.syncVisibility(entry.host, entry.toolId);
    // Keep native contents in the same front-to-back order as their theme-owned frames.
    for (const item of state.instances.slice().sort((a, b) => a.order - b.order)) {
      const mounted = this.hosts.get(key + ':' + item.id);
      if (mounted) parent.addChildView(mounted.clip);
    }
  }
  // A native tool instance has one active viewport per window. A shell keeps
  // its viewport while visible; otherwise the first mounted widget takes over.
  private syncVisibility(host: BrowserWindow, toolId: ToolKind) {
    const entries = [...this.hosts.values()].filter(entry => entry.host === host && entry.toolId === toolId);
    const winner = entries.find(entry => entry.requested && entry.surface === 'shell')
      ?? entries.find(entry => entry.requested);
    for (const entry of entries) {
      if (entry === winner) continue;
      entry.visible = false;
      entry.clip.setVisible(false);
      this.syncBrowser(entry);
      const blocked = entry.requested;
      if (entry.blocked !== blocked) {
        entry.blocked = blocked;
        this.status(entry);
      }
    }
    if (winner) {
      winner.visible = true;
      winner.clip.setVisible(true);
      this.syncBrowser(winner);
      if (winner.blocked) {
        winner.blocked = false;
        this.status(winner);
      }
    }
  }
  private status(entry: Host, error?: string) {
    if (this.hosts.get(entry.id) !== entry || entry.owner.isDestroyed()) return;
    const code = error ?? (entry.blocked ? 'tool_slot_busy' : undefined);
    const status = { id: entry.id, toolId: entry.toolId, ready: !code && entry.ready, error: code };
    if (entry.onStatus) entry.onStatus(status);
    else entry.owner.send('appearance-shell:tool-status', status);
  }
  private browser(entry: Host) {
    return entry.toolId === 'browser' || entry.toolId === 'youtube-music'
      ? this.options.browser(entry.toolId)
      : undefined;
  }
  private syncBrowser(entry: Host) {
    if (!entry.browserBounds || !entry.browserOwner) return;
    const browser = this.browser(entry);
    if (!browser) return;
    const b = entry.browserBounds,
      f = entry.factor;
    const raw = {
      x: entry.offset.x + b.x * f,
      y: entry.offset.y + b.y * f,
      width: b.width * f,
      height: b.height * f,
    };
    const x = Math.max(0, raw.x),
      y = Math.max(0, raw.y),
      right = Math.min(entry.clipSize.width, raw.x + raw.width),
      bottom = Math.min(entry.clipSize.height, raw.y + raw.height);
    if (!entry.browserClip) {
      entry.browserClip = new View();
      entry.clip.addChildView(entry.browserClip);
    }
    entry.browserClip.setBounds({
      x: Math.round(x),
      y: Math.round(y),
      width: Math.max(0, Math.round(right - x)),
      height: Math.max(0, Math.round(bottom - y)),
    });
    browser.placeSurface(
      entry.host,
      entry.browserClip,
      {
        x: Math.round(raw.x - x),
        y: Math.round(raw.y - y),
        width: Math.max(1, Math.round(raw.width)),
        height: Math.max(1, Math.round(raw.height)),
      },
      entry.browserOwner,
      entry.visible && right > x && bottom > y,
    );
  }
  browserFocused(ownerId: string) {
    const entry = [...this.hosts.values()].find(
      (host) => host.browserOwner === ownerId && host.visible,
    );
    if (entry) this.options.focus?.(entry.key, entry.toolId);
  }
  placeBrowser(
    sender: WebContents,
    payload: { visible?: boolean; ownerId?: string; bounds?: ToolRect },
    toolId: BrowserToolId = 'browser',
  ) {
    const entry = [...this.hosts.values()].find((host) => host.view.webContents === sender);
    if (!entry) return null;
    if (entry.toolId !== toolId) throw new Error('tool_browser_scope');
    const browser = this.browser(entry);
    if (payload.bounds) entry.browserBounds = payload.bounds;
    entry.browserOwner = payload.ownerId;
    if (payload.visible !== true && entry.browserOwner) {
      browser?.setVisible(false, undefined, entry.browserOwner);
      return browser?.getState();
    }
    this.syncBrowser(entry);
    return browser?.getState();
  }
  reconcile(key: string, state: ThemeToolsState | undefined) {
    for (const [id, entry] of this.hosts) {
      if (!id.startsWith(key + ':')) continue;
      const instance = state?.instances.find(
        (item) => item.id === entry.toolId && item.presentation === 'theme',
      );
      if (
        !state ||
        entry.scope !== state.scopeId ||
        !instance ||
        !state.catalog.some(tool => tool.id === entry.toolId && tool.available && tool.embedded) ||
        entry.chatId !== instance.chatId
      ) {
        this.remove(id);
        continue;
      }
      if (instance.minimized) {
        entry.requested = false;
        this.syncVisibility(entry.host, entry.toolId);
      }
    }
  }
  hide(key: string) {
    for (const [id, entry] of this.hosts)
      if (id.startsWith(key + ':')) {
        entry.requested = false;
        this.syncVisibility(entry.host, entry.toolId);
      }
  }
  release(key: string) {
    for (const id of [...this.hosts.keys()]) if (id.startsWith(key + ':')) this.remove(id);
  }
  private remove(id: string) {
    const entry = this.hosts.get(id);
    if (!entry) return;
    this.hosts.delete(id);
    const browser = this.browser(entry);
    if (entry.browserOwner) browser?.setVisible(false, undefined, entry.browserOwner);
    if (entry.browserClip) browser?.releaseSurface(entry.browserClip, entry.host);
    entry.parent.removeChildView(entry.clip);
    if (!entry.view.webContents.isDestroyed())
      entry.view.webContents.close({ waitForBeforeUnload: false });
    this.syncVisibility(entry.host, entry.toolId);
  }
}
