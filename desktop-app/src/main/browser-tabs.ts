import type { BrowserWindow } from 'electron';
import { ChatterBrowser, type ChatterBrowserOptions } from './browser';
import type { BrowserControlPayload, BrowserTabsState } from './browser-types';

/** Only the interactive browser has tabs. Each page keeps its own native history and tool snapshots. */
export class BrowserTabs {
  private readonly pages = new Map<number, ChatterBrowser>();
  active: ChatterBrowser;

  constructor(private readonly host: BrowserWindow, private readonly options: ChatterBrowserOptions = {}) {
    this.active = this.create(options.homeUrl);
  }

  private create(homeUrl?: string) {
    const page = new ChatterBrowser(this.host, {
      ...this.options,
      homeUrl,
      onTabUpdate: () => this.publish(),
      onOpenTab: (url, background) => {
        if (!this.pages.has(page.id)) return;
        void this.open(url, background || this.active !== page).catch(error => console.warn('[browser] new tab:', error));
      },
    });
    this.pages.set(page.id, page);
    return page;
  }

  getState(): BrowserTabsState {
    return {
      ...this.active.getState(),
      activeTabId: this.active.id,
      tabs: Array.from(this.pages.values(), page => ({ id: page.id, ...page.getState() })),
    };
  }

  private publish() {
    if (this.pages.size) this.active.publishState(this.getState());
  }

  private select(page: ChatterBrowser) {
    if (page === this.active) return;
    const previous = this.active;
    this.active = page;
    page.takeSurfaceFrom(previous, this.host);
  }

  private async open(url?: string, background = false) {
    const page = this.create('about:blank');
    if (background) this.publish();
    else this.select(page);
    if (url) await page.control({ action: 'open', url });
    return { ...this.getState(), tab_id: page.id };
  }

  private close(page: ChatterBrowser) {
    const pages = Array.from(this.pages.values());
    const index = pages.indexOf(page);
    this.pages.delete(page.id);
    if (page === this.active) this.select(pages[index + 1] ?? pages[index - 1] ?? this.create('about:blank'));
    else this.publish();
    page.destroy();
  }

  async control(payload: BrowserControlPayload, onProgress?: () => void): Promise<unknown> {
    const { action, tab_id } = payload;
    if (action === 'list_tabs') return this.getState();
    if (action === 'new_tab') return this.open(payload.url);
    if (action === 'switch_tab' || action === 'close_tab') {
      const page = tab_id && this.pages.get(tab_id);
      if (!page) throw new Error('browser_tab_not_found');
      if (action === 'switch_tab') this.select(page);
      else this.close(page);
      return this.getState();
    }
    if (action === 'resolve_download') {
      const page = Array.from(this.pages.values()).find(tab => tab.ownsDownload(payload.download_id || ''));
      if (!page) throw new Error('browser_download_not_found_or_expired');
      return page.control(payload);
    }
    // Never redirect a pending confirmation to a different tab, even on the same origin.
    const page = this.active;
    if (tab_id !== undefined && tab_id !== page.id) throw new Error('browser_active_tab_changed');
    const result = await page.control(payload, onProgress);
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
    for (const page of pages) page.destroy();
  }
}
