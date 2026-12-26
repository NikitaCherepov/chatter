import { offlineChannel, type ChannelPeer, type ExtensionChannels } from './extension-channels';
import { randomUUID } from 'node:crypto';
import { BrowserWindow, type WebContents } from 'electron';
import { parseToolPlacement, toolKind, type ThemeToolPlacement, type ToolKind } from './tool-surfaces-types';
import { boundedCustomToolJson, parseCustomToolRegistration, type CustomToolRegistration, type CustomToolSource } from './custom-tool-registration';
import type { ThemeToolHosts } from './theme-tool-hosts';
import type { WidgetBinding, WidgetNativeCommand, WidgetNativeContext, WidgetNativeEvent } from './widget-native-tools-types';

export const WIDGET_TOOL_KEY = 'embedded-widget:';

type Entry = {
  owner: WebContents;
  token: string;
  accountScope: string;
  published: boolean;
  peer?: ChannelPeer;
  scene?: import('./widget-native-tools-types').WidgetSceneData;
  instanceId: string;
  windowVisible: boolean;
  desktop?: boolean;
  revision: number;
  context?: WidgetNativeContext;
  placements: Map<ToolKind, ThemeToolPlacement>;
  registration?: CustomToolRegistration;
};

type Pending = {
  entry: Entry;
  revision: number;
  timer: ReturnType<typeof setTimeout>;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
};

export class WidgetNativeTools {
  private entries = new Map<string, Entry>();
  private desktopControllers = new Set<string>();
  private pending = new Map<string, Pending>();

  constructor(private hosts: ThemeToolHosts, private channels?: ExtensionChannels,
    private sceneChanged?: () => void) {}

  scene(owner: WebContents, instanceId: string) {
    for (const entry of this.entries.values()) {
      if (entry.owner === owner && entry.instanceId === instanceId && !entry.token.startsWith('effect:') && entry.peer && this.isVisible(entry))
        return entry.scene ?? { peer: entry.peer.id };
    }
  }

  attach(owner: WebContents, token: string, windowVisible: boolean, identity: WidgetBinding, published = true) {
    // Share only the installed identity. The binding also contains the private account scope.
    const widget = published && 'projectId' in identity
      ? { projectId: identity.projectId, instanceId: identity.instanceId, name: identity.name } : undefined;
    const entry: Entry = { owner, token, windowVisible, desktop: identity.desktop, published, revision: 0, placements: new Map(), accountScope: identity.scope, instanceId: identity.instanceId };
    this.entries.set(token, entry);
    if (published) entry.peer = this.channels?.attach(!widget && token.startsWith('effect:') ? 'theme' : 'widget',
      () => this.channelActive(entry) ? entry.accountScope : undefined,
      value => this.emit(entry, 'appearance-shell:channel', value), widget);
    return { channelPeer: entry.peer?.id, widget };
  }

  // Only the channel stays live for a running desktop controller. Tool calls,
  // embedded surfaces and widget geometry still require a visible host.
  setDesktopControllers(tokens: string[]) {
    const next = new Set(tokens);
    // Finish pending requests while the sender still has its original account scope.
    for (const token of this.desktopControllers) {
      const entry = this.entries.get(token);
      if (entry && !next.has(token) && !entry.windowVisible && !this.hasVisibleCard(entry)) entry.peer?.suspend();
    }
    this.desktopControllers = next;
  }

  // A widget can have a visible card in a separate renderer without drawing
  // a DesktopOverlay. Only its own installed card keeps the channel alive.
  private hasVisibleCard(entry: Entry) {
    if (!entry.token.startsWith('effect:') || entry.token === entry.instanceId) return false;
    for (const card of this.entries.values()) {
      if (card.published && !card.token.startsWith('effect:') && card.accountScope === entry.accountScope
        && card.instanceId === entry.instanceId && this.isVisible(card)) return true;
    }
    return false;
  }

  private channelActive(entry: Entry) {
    return !entry.owner.isDestroyed() && entry.context?.visible === true &&
      (entry.windowVisible || this.desktopControllers.has(entry.token) || this.hasVisibleCard(entry));
  }

  setPlacement(token: string, desktop: boolean, visible: boolean) {
    const entry = this.entries.get(token);
    if (!entry || !entry.published) return;
    entry.desktop = desktop;
    if (entry.windowVisible === visible) return;
    entry.windowVisible = visible;
    if (visible) this.restore(entry);
    else this.suspend(entry);
  }

  updateWindow(owner: WebContents, visible: boolean) {
    for (const entry of this.entries.values()) {
      if (entry.owner !== owner || entry.desktop || entry.windowVisible === visible) continue;
      entry.windowVisible = visible;
      if (!visible) this.suspend(entry);
      else this.restore(entry);
    }
  }

  release(token: string) {
    const entry = this.entries.get(token);
    if (!entry) return;
    this.entries.delete(token);
    if (entry.peer) this.sceneChanged?.();
    entry.peer?.dispose();
    this.suspend(entry);
    this.hosts.release(this.key(entry));
  }

  private key(entry: Entry) {
    return WIDGET_TOOL_KEY + entry.token;
  }

  private isVisible(entry: Entry) {
    return !entry.owner.isDestroyed() && entry.windowVisible && entry.context?.visible === true;
  }

  private emit(entry: Entry, channel: WidgetNativeEvent['channel'], value: unknown) {
    if (!entry.owner.isDestroyed())
      entry.owner.send('widgets:native-event', { token: entry.token, channel, value });
  }

  private rejectCall(id: string, call: Pending, code: string) {
    clearTimeout(call.timer);
    this.pending.delete(id);
    call.reject(Error(code));
    this.emit(call.entry, 'appearance-shell:custom-tool-cancel', id);
  }

  private cancelCalls(entry: Entry) {
    entry.revision++;
    for (const [id, call] of this.pending)
      if (call.entry === entry) this.rejectCall(id, call, 'theme_tool_scope_changed');
  }

  private suspend(entry: Entry) {
    this.cancelCalls(entry);
    if (!this.channelActive(entry)) entry.peer?.suspend();
    this.hosts.hide(this.key(entry));
  }

  private restore(entry: Entry) {
    if (!this.isVisible(entry)) return;
    for (const placement of entry.placements.values()) this.place(entry, placement);
  }

  private context(entry: Entry, next: WidgetNativeContext | null) {
    if (next === null) {
      entry.peer?.suspend();
      this.cancelCalls(entry);
      entry.context = undefined;
      entry.placements.clear();
      this.hosts.release(this.key(entry));
      return;
    }
    if (!next || typeof next.scopeId !== 'string' || !next.scopeId || next.scopeId.length > 2048
      || typeof next.viewId !== 'string' || !next.viewId || next.viewId.length > 256
      || typeof next.visible !== 'boolean'
      || (next.chatId !== null && (!Number.isSafeInteger(next.chatId) || next.chatId <= 0))
      || (next.tools && (typeof next.tools.scopeId !== 'string' || !Array.isArray(next.tools.catalog)
        || !Array.isArray(next.tools.instances) || next.tools.catalog.length > 32 || next.tools.instances.length > 32
        || !next.tools.catalog.every(tool => tool && toolKind(tool.id)
          && (tool.context === 'account' || tool.context === 'chat')
          && typeof tool.embedded === 'boolean' && typeof tool.available === 'boolean')
        || !next.tools.instances.every(instance => instance && toolKind(instance.id) && instance.id === instance.toolId
          && ['theme', 'native', 'external'].includes(instance.presentation)
          && typeof instance.minimized === 'boolean' && Number.isFinite(instance.order)
          && (instance.chatId === null || (Number.isSafeInteger(instance.chatId) && instance.chatId > 0)))))) return;
    let scope: unknown;
    try { scope = JSON.parse(next.scopeId); } catch { return; }
    if (!Array.isArray(scope) || scope[0] !== entry.accountScope || scope[1] !== entry.instanceId
      || (next.tools && next.tools.scopeId !== entry.accountScope)) return;
    const previous = entry.context;
    entry.context = next;
    if (previous?.scopeId !== next.scopeId || previous.viewId !== next.viewId || previous.chatId !== next.chatId) {
      this.cancelCalls(entry);
      entry.placements.clear();
      this.hosts.release(this.key(entry));
    } else if (previous.visible && !next.visible) {
      this.suspend(entry);
    }
    for (const id of entry.placements.keys())
      if (!next.tools?.instances.some(instance => instance.id === id && instance.presentation === 'theme'))
        entry.placements.delete(id);
    this.hosts.reconcile(this.key(entry), next.tools);
    if (!previous?.visible && next.visible) this.restore(entry);
  }

  message(owner: WebContents, token: string, command: WidgetNativeCommand) {
    const entry = this.entries.get(token);
    if (!entry || entry.owner !== owner || !command || typeof command !== 'object') return;
    switch (command.channel) {
      case 'widget-scene': {
        if (!entry.peer) break;
        const { field, json } = command.value ?? {};
        if (field !== 'regions' && field !== 'properties') break;
        entry.scene ??= { peer: entry.peer.id };
        entry.scene[field] = typeof json === 'string' && json.length <= 16384 ? json : undefined;
        this.sceneChanged?.();
        break;
      }
      case 'appearance-shell:channel':
        if (entry.peer) entry.peer.receive(command.value);
        else offlineChannel(command.value, value => this.emit(entry, 'appearance-shell:channel', value));
        break;
      case 'context':
        this.context(entry, command.value);
        if (entry.peer) this.sceneChanged?.();
        break;
      case 'appearance-shell:custom-tools': {
        const registration = parseCustomToolRegistration(command.value);
        if (!registration || (!registration.definitions.length
          && entry.registration?.registrationId !== registration.registrationId)) return;
        this.cancelCalls(entry);
        entry.registration = registration.definitions.length ? registration : undefined;
        break;
      }
      case 'appearance-shell:custom-tool-result':
        this.complete(entry, command.value);
        break;
      case 'appearance-shell:tool-place': {
        const placement = parseToolPlacement(command.value);
        if (placement && entry.context?.tools?.scopeId === placement.scopeId) {
          entry.placements.set(placement.id, placement);
          this.place(entry, placement);
        }
        break;
      }
    }
  }

  cancelAccount(scope: string | null) {
    for (const entry of this.entries.values())
      if (entry.accountScope === scope) { this.cancelCalls(entry); entry.peer?.dispose(); }
  }

  // Widgets belong to the account. The caller supplies the chat for this invocation.
  sources(scope: string, chatId: number): CustomToolSource[] {
    return [...this.entries.values()].flatMap(entry => {
      const registration = entry.registration;
      if (entry.accountScope !== scope || !entry.published || !registration || !this.isVisible(entry))
        return [];
      const revision = entry.revision;
      return [{
        key: this.key(entry) + ':' + revision,
        registration,
        call: (name, args) => this.call(entry, revision, registration.registrationId, chatId, name, args),
      }];
    });
  }

  private call(entry: Entry, revision: number, registrationId: string, chatId: number, name: string, args: Record<string, unknown>) {
    if (this.entries.get(entry.token) !== entry || entry.revision !== revision || !this.isVisible(entry)
      || entry.registration?.registrationId !== registrationId)
      throw Error('theme_tool_scope_changed');
    if (this.pending.size >= 16) throw Error('theme_tools_busy');
    return new Promise<unknown>((resolve, reject) => {
      const id = randomUUID();
      const timer = setTimeout(() => {
        const call = this.pending.get(id);
        if (call) this.rejectCall(id, call, 'theme_tool_timeout');
      }, 30000);
      this.pending.set(id, { entry, revision, timer, reject, resolve });
      this.emit(entry, 'appearance-shell:custom-tool-call', { id, registrationId, chatId, name, args });
    });
  }

  private complete(entry: Entry, raw: unknown) {
    const value = raw as { id?: string; error?: string; result?: unknown } | null;
    const call = value?.id && this.pending.get(value.id);
    if (!call || call.entry !== entry || !value?.id) return;
    if (!this.isVisible(entry) || call.revision !== entry.revision) {
      this.rejectCall(value.id, call, 'theme_tool_scope_changed');
      return;
    }
    clearTimeout(call.timer);
    this.pending.delete(value.id);
    if (typeof value.error === 'string') call.reject(Error(value.error.slice(0, 500)));
    else if (!boundedCustomToolJson(value.result ?? null)) call.reject(Error('theme_tool_result_too_large'));
    else call.resolve(value.result ?? null);
  }

  private place(entry: Entry, p: ThemeToolPlacement) {
    const context = entry.context;
    const tools = context?.tools;
    const instance = tools?.instances.find(item => item.id === p.id && item.presentation === 'theme');
    const tool = tools?.catalog.find(item => item.id === p.id && item.embedded && item.available);
    const host = BrowserWindow.fromWebContents(entry.owner);
    if (!tools || tools.scopeId !== p.scopeId || !host || !instance || !tool
      || (tool.context === 'chat' && (instance.chatId === null || instance.chatId !== context?.chatId))
      || (tool.context === 'account' && instance.chatId !== null)) return;

    const factor = entry.owner.getZoomFactor();
    const [maxWidth, maxHeight] = host.getContentSize();
    const { bounds: b, clip: c } = p;
    const x = Math.max(0, b.x, c.x) * factor;
    const y = Math.max(0, b.y, c.y) * factor;
    const right = Math.min(maxWidth, Math.min(b.x + b.width, c.x + c.width) * factor);
    const bottom = Math.min(maxHeight, Math.min(b.y + b.height, c.y + c.height) * factor);
    const scope = context?.scopeId;
    const view = context?.viewId;
    const chat = context?.chatId;
    this.hosts.place(this.key(entry), entry.owner, host, host.contentView, tools, {
      ...p,
      bounds: { x: b.x * factor, y: b.y * factor, width: b.width * factor, height: b.height * factor },
      clip: { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) },
      visible: p.visible && this.isVisible(entry) && host.isVisible() && !host.isMinimized(),
    }, factor, status => {
      if (this.entries.get(entry.token) === entry && entry.context?.tools?.scopeId === p.scopeId
        && entry.context?.scopeId === scope && entry.context?.viewId === view && entry.context?.chatId === chat)
        this.emit(entry, 'appearance-shell:tool-status', status);
    }, 'widget');
  }

  focus(key: string, toolId: ToolKind) {
    const entry = this.entries.get(key.slice(WIDGET_TOOL_KEY.length));
    if (entry && this.isVisible(entry)
      && entry.context?.tools?.instances.some(item => item.id === toolId && item.presentation === 'theme' && !item.minimized))
      this.emit(entry, 'tool-focus', toolId);
  }
}

