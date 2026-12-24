import type { BrowserWindow, Rectangle } from 'electron';
import { ChatterBrowser, normalizeBrowserUrl, type ChatterBrowserOptions } from './browser';
import type { BrowserAgent, BrowserControlPayload, BrowserTabsState, BrowserViewport } from './browser-types';

const DEFAULT_VIEWPORT = { width: 1280, height: 800 };

type TabOptions = {
  createdFor?: number;
  lastCall?: string;
  agent?: BrowserAgent;
  viewport?: BrowserViewport;
  displayedIn?: string;
};

/** Only the interactive browser has tabs. Each page keeps its own native history and tool snapshots. */
export class BrowserTabs {
  private readonly pages = new Map<number, ChatterBrowser>();
  private readonly optionsById = new Map<number, TabOptions>();
  private readonly cursors = new Map<string, number>();
  private placeholder?: ChatterBrowser;
  active: ChatterBrowser;

  constructor(private readonly host: BrowserWindow, private readonly options: ChatterBrowserOptions = {}) {
    this.active = this.createPlaceholder(options.homeUrl);
  }

  private createPlaceholder(homeUrl?: string) {
    this.placeholder = this.create(homeUrl);
    return this.placeholder;
  }

  private create(homeUrl?: string) {
    const page = new ChatterBrowser(this.host, {
      backgroundSize: DEFAULT_VIEWPORT,
      ...this.options,
      homeUrl,
      onTabUpdate: () => this.publish(),
      downloadChatId: id => this.optionsById.get(id)?.agent?.chatId,
      onOpenTab: (url, background) => {
        if (!this.pages.has(page.id)) return;
        const owner = this.optionsById.get(page.id);
        void this.open(url, background || this.active !== page, owner?.agent ? {
          action: 'new_tab', agent: owner.agent, viewport: owner.viewport,
        } : undefined).catch(error => console.warn('[browser] new tab:', error));
      },
    });
    this.pages.set(page.id, page);
    this.optionsById.set(page.id, {});
    return page;
  }

  getState(page = this.active, requester?: BrowserAgent): BrowserTabsState {
    return {
      ...page.getState(),
      activeTabId: page.id,
      tabs: Array.from(this.pages.values(), tab => {
        const { agent, createdFor: _chat, ...options } = this.optionsById.get(tab.id)!;
        return { id: tab.id, ...tab.getState(), ...options,
          ...(requester && { owned: agent?.key === requester.key }),
          agent: agent && { chatId: agent.chatId, name: agent.name } };
      }),
    };
  }

  private publish() {
    if (!this.pages.size) return;
    const state = this.getState();
    // Even an empty tab may have an address draft once the user has seen it.
    if (this.active === this.placeholder && (state.visible || state.url)) this.placeholder = undefined;
    this.active.publishState(state);
    if (!this.host.isDestroyed() && this.active.presentationHost !== this.host) this.host.webContents.send('browser:state', state);
  }

  private select(page: ChatterBrowser) {
    const options = this.optionsById.get(page.id)!;
    // A native view can belong to just one panel. Hand it back before
    // transferring the browser's layout, including for a detached panel.
    delete options.lastCall;
    if (options.displayedIn) {
      this.present(page.id, options.displayedIn, false, undefined, true);
    }
    if (page === this.active) return this.publish();
    const previous = this.active;
    this.active = page;
    page.takeSurfaceFrom(previous, this.host, !!this.optionsById.get(previous.id)?.agent);
    // A previously silent check can be shown later via switch_tab / open_widget.
    if (previous === this.placeholder) this.close(previous);
  }

  private claim(page: ChatterBrowser, agent: BrowserAgent, show = false) {
    const options = this.optionsById.get(page.id)!;
    if (options.agent && options.agent.key !== agent.key) throw Error('browser_tab_busy');
    if (page === this.placeholder) this.placeholder = undefined;
    options.agent = agent;
    // Activity must not take the native view away from a user reading this tab.
    options.lastCall = show || (page === this.active && page.getState().visible) ? undefined : agent.callId;
    this.cursors.set(agent.key, page.id);
    this.publish();
  }

  release(key?: string) {
    if (key) this.cursors.delete(key);
    else this.cursors.clear();
    for (const options of this.optionsById.values()) {
      if (!key || options.agent?.key === key) delete options.agent;
      if (!key) delete options.createdFor;
    }
    this.publish();
  }

  resetWorkspace() {
    for (const [id, options] of this.optionsById) {
      if (options.displayedIn) this.present(id, options.displayedIn, false, undefined, true);
    }
    this.release();
  }

  releaseHost(host: BrowserWindow) {
    for (const page of this.pages.values()) page.releaseSurface(host.contentView, this.host);
  }

  // A native page has one parent. Move the normal browser to a free tab
  // before lending this one to the workspace. A covered view keeps its slot.
  present(id: number, owner: string, visible: boolean, bounds?: Rectangle, release = false, host = this.host) {
    const page = this.pages.get(id), options = this.optionsById.get(id);
    if (!page || !options || !owner) return;
    // Ignore a late layout frame from Activity after the handoff.
    if (visible && owner.startsWith('activity:') && !options.lastCall) return;
    if (options.displayedIn && options.displayedIn !== owner) {
      // The old activity view can finish unmounting after the handoff.
      if (!visible) return;
      if (!owner.startsWith('workspace:') || !options.displayedIn.startsWith('activity:')) throw Error('browser_tab_displayed');
      page.setVisible(false, undefined, options.displayedIn);
    }
    if (release) {
      if (options.displayedIn !== owner) return;
      page.setVisible(false, undefined, owner);
      page.moveToHost(this.host);
      delete options.displayedIn;
      this.publish();
      return;
    }
    if (!visible && !options.displayedIn) return;
    if (page === this.active) this.select(this.freePage(page));
    options.displayedIn = owner;
    return page.setVisible(visible, bounds, owner, host);
  }

  private freePage(except: ChatterBrowser) {
    return Array.from(this.pages.values()).find(p => {
      const state = this.optionsById.get(p.id);
      return p !== except && !state?.displayedIn && !state?.agent;
    }) ?? this.createPlaceholder('about:blank');
  }

  private findAgentTab(agent: BrowserAgent, url: string, size?: BrowserViewport) {
    const target = new URL(normalizeBrowserUrl(url)).href;
    for (const page of this.pages.values()) {
      const { agent: owner, createdFor, viewport } = this.optionsById.get(page.id)!;
      if (owner ? owner.key !== agent.key : !agent.chatId || createdFor !== agent.chatId) continue;
      if (size && (size.width !== viewport?.width || size.height !== viewport.height)) continue;
      const state = page.getState();
      // A person may have taken over the page since the previous turn.
      if (!owner && page === this.active && state.visible) continue;
      if (state.url === target) return page;
    }
  }

  private async open(url?: string, keepSelection = false, payload?: BrowserControlPayload) {
    const size = payload?.viewport;
    if (size && (!Number.isInteger(size.width) || size.width < 320 || size.width > 3840 ||
      !Number.isInteger(size.height) || size.height < 240 || size.height > 2160)) throw Error('invalid_browser_viewport');
    const page = this.placeholder && payload?.agent && payload.shared_preview && url && !keepSelection
      ? this.placeholder : this.create('about:blank');
    const options = this.optionsById.get(page.id)!;
    // New views already have a usable offscreen size. Only an explicit test
    // viewport should keep emulating that size when the page is shown.
    if (size) {
      options.viewport = size;
      page.setViewport(size);
    }
    if (payload?.agent) {
      options.createdFor = payload.agent.chatId;
      this.claim(page, payload.agent, payload.shared_preview);
    } else if (keepSelection) this.publish();
    else this.select(page);
    if (url) await page.control({ action: 'open', url });
    return { ...this.getState(payload?.agent ? page : this.active, payload?.agent), tab_id: page.id };
  }

  stopTab(id: number) {
    const page = this.pages.get(id);
    if (!page) return false;
    this.close(page, true);
    return true;
  }

  private close(page: ChatterBrowser, fromManager = false) {
    const pages = Array.from(this.pages.values()).filter(p => {
      const options = this.optionsById.get(p.id);
      return !options?.displayedIn && (!fromManager || p === page || !options?.agent);
    });
    const index = pages.indexOf(page);
    if (page === this.placeholder) this.placeholder = undefined;
    this.pages.delete(page.id);
    this.optionsById.delete(page.id);
    if (page === this.active) this.select(pages[index + 1] ?? pages[index - 1] ?? this.createPlaceholder('about:blank'));
    else this.publish();
    page.destroy();
  }

  async control(payload: BrowserControlPayload, onProgress?: () => void): Promise<unknown> {
    const { action, tab_id, agent } = payload;
    const cursor = agent && this.pages.get(this.cursors.get(agent.key) ?? -1);
    if (action === 'list_tabs') return { ...this.getState(cursor || this.active, agent), ...(agent && { assigned: !!cursor }) };
    // A user stopped this tab. Never redirect the agent's next action to the user's page.
    if (agent && !cursor && this.cursors.has(agent.key) && !['new_tab', 'switch_tab', 'close_tab'].includes(action)) {
      throw Error('browser_tab_not_found');
    }
    if (action === 'new_tab' || (agent && !cursor && tab_id === undefined && action === 'open')) {
      // Retries and follow-up turns may repeat the same URL. Keep form state
      // and the existing host, even if the requested workspace slot is full.
      if (agent && payload.url?.trim()) {
        const page = this.findAgentTab(agent, payload.url, payload.viewport);
        if (page) {
          this.claim(page, agent, payload.shared_preview);
          return { ...this.getState(page, agent), tab_id: page.id, reused: true };
        }
      }
      return this.open(payload.url, !!(payload.placement || payload.viewport), payload);
    }
    if (action === 'switch_tab' || action === 'close_tab') {
      const page = tab_id && this.pages.get(tab_id);
      if (!page) throw new Error('browser_tab_not_found');
      const options = this.optionsById.get(page.id)!;
      if (action === 'switch_tab' && agent) {
        this.claim(page, agent, payload.shared_preview);
        return this.getState(page, agent);
      }
      if (action === 'switch_tab') this.select(page);
      else {
        if (options.displayedIn?.startsWith('workspace:')) throw Error('browser_tab_displayed');
        if (options.agent && options.agent.key !== agent?.key) throw Error('browser_tab_busy');
        if (agent && cursor === page) this.cursors.delete(agent.key);
        this.close(page);
      }
      return this.getState(this.active, agent);
    }
    if (action === 'resolve_download') {
      const page = Array.from(this.pages.values()).find(tab => tab.ownsDownload(payload.download_id || ''));
      if (!page) throw new Error('browser_download_not_found_or_expired');
      return page.control(payload);
    }
    // Never redirect a pending confirmation to a different tab, even on the same origin.
    const page = cursor || this.active;
    if (tab_id !== undefined && tab_id !== page.id) throw new Error('browser_active_tab_changed');
    if (agent) this.claim(page, agent, payload.shared_preview);
    else if (this.optionsById.get(page.id)?.agent) throw Error('browser_tab_busy');
    else if (['open', 'back', 'forward'].includes(action)) {
      if (page === this.placeholder) this.placeholder = undefined;
      const options = this.optionsById.get(page.id)!;
      delete options.lastCall;
      delete options.createdFor;
    }
    const result = await page.control(payload, onProgress);
    if (action === 'open' && agent) return { ...this.getState(page, agent), tab_id: page.id };
    return { ...(result as object), tab_id: page.id };
  }

  cancelBrowserControl(requestId: string) {
    for (const page of this.pages.values()) {
      if (page.cancelBrowserControl(requestId).cancelled) return { cancelled: true };
    }
    return { cancelled: false };
  }

  destroy() {
    const pages = Array.from(this.pages.values());
    this.pages.clear();
    this.optionsById.clear();
    this.cursors.clear();
    for (const page of pages) page.destroy();
  }
}
