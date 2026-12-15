import type { BrowserControlPayload, BrowserTab, BrowserTabsState } from '../../main/browser-types';
import type { SnapZone } from './chat-windows';
import { closeTool, closeToolsPanel, getToolLayout, openToolInLastLayout, readSidebarTool, setToolLayout } from './tools';

type PlacementRequest = { tabId?: number; edge?: SnapZone; available?: SnapZone[]; accepted?: boolean };

// Synchronous so the browser tool can report the actual placement to the model.
export function onBrowserPlacement(handle: (request: PlacementRequest) => void) {
  const receive = (event: Event) => handle((event as CustomEvent<PlacementRequest>).detail);
  window.addEventListener('chatter-browser-placement', receive);
  return () => window.removeEventListener('chatter-browser-placement', receive);
}

export function requestTabPane(request: PlacementRequest = {}) {
  window.dispatchEvent(new CustomEvent('chatter-browser-placement', { detail: request }));
  return request;
}

// Docking updates React first. Only the native view can confirm that this tab
// is visible in its new host, including when a lazy import fails.
function waitForPresentation(id: number, host?: 'workspace' | 'activity') {
  return new Promise<BrowserTab | undefined>(resolve => {
    let settled: ReturnType<typeof setTimeout> | undefined;
    let visible: BrowserTab | undefined;
    const finish = () => {
      clearTimeout(settled);
      clearTimeout(timer);
      off();
      resolve(visible);
    };
    const check = ({ tabs }: BrowserTabsState) => {
      const tab = tabs.find(item => item.id === id);
      visible = tab?.visible && (host ? tab.displayedIn?.startsWith(host + ':') : !tab.displayedIn) ? tab : undefined;
      clearTimeout(settled);
      if (!tab) return finish();
      // The panel publishes new bounds every frame during its opening animation.
      if (visible) settled = setTimeout(finish, 80);
    };
    const timer = setTimeout(finish, 2500);
    const off = window.electronAPI.onBrowserState(check);
    void window.electronAPI.browserGetState().then(check, finish);
  });
}

export async function controlAgentBrowser({ shared_preview, ...payload }: BrowserControlPayload & { shared_preview?: boolean }) {
  const chatId = payload.agent?.chatId;
  const follow = Number.isSafeInteger(chatId)
    && ['new_tab', 'open', 'switch_tab'].includes(payload.action)
    && Array.from(document.querySelectorAll(`[data-browser-follow="${chatId}"]`)).some(el => el.checkVisibility({ visibilityProperty: true }));
  // Electron links the page to Activity only when no other host is requested.
  let { placement } = payload;
  if (follow && placement && (!shared_preview || (placement !== 'external' && !requestTabPane().available?.includes(placement)))) {
    placement = undefined;
  }
  const result = await window.electronAPI.browserControl({ ...payload, placement }) as BrowserTabsState & { tab_id?: number; reused?: boolean };
  if (!result?.tabs) return result;
  const id = result.tab_id ?? result.activeTabId;
  const tab = result.tabs.find(item => item.id === id);
  const state = { tab_id: result.tab_id ?? (payload.action === 'switch_tab' ? id : undefined), reused: result.reused, ...result, workspace: requestTabPane().available ?? [],
    tabs: result.tabs.map(({ agent, displayedIn, lastCall: _lastCall, ...item }) => ({
      ...item, busy: !!agent && !item.owned, displayed: !!displayedIn,
    })) };
  const presented = async (location: string, host?: 'workspace' | 'activity') => {
    const shown = await waitForPresentation(id, host);
    const entry = state.tabs.find(item => item.id === id);
    const changes = shown ? { visible: true, isLoading: shown.isLoading, title: shown.title, url: shown.url } : { visible: false };
    if (entry) Object.assign(entry, changes, { displayed: !!shown?.displayedIn });
    return { placement: shown ? location : 'unavailable', ...state, ...changes };
  };
  if ((placement || follow) && tab?.displayedIn?.startsWith('workspace:')) return presented('workspace', 'workspace');
  if (follow && !placement && tab) return presented('activity', 'activity');
  if (placement) {
    if (placement === 'external') {
      if (tab && !tab.displayedIn && !['workspace', 'external'].includes(getToolLayout('browser').mode)
        && !result.tabs.some(other => other.id !== id && other.visible && !other.displayedIn)) {
        await window.electronAPI.browserControl({ action: 'switch_tab', tab_id: id });
        const { opened } = await window.electronAPI.openToolWindow({ toolId: 'browser', title: 'Browser' });
        if (opened) {
          setToolLayout('browser', { mode: 'external' });
          return presented(placement);
        }
      }
    } else if (tab && (!tab.displayedIn || tab.displayedIn.startsWith('activity:'))) {
      const movingFromSidebar = readSidebarTool() === 'browser' && (await window.electronAPI.browserGetState()).activeTabId === id;
      const request = requestTabPane({ tabId: id, edge: placement });
      state.workspace = request.available ?? [];
      if (request.accepted) {
        if (movingFromSidebar && readSidebarTool() === 'browser') {
          closeToolsPanel();
          closeTool('browser');
        }
        return presented(placement, 'workspace');
      }
    }
    return { placement: 'unavailable', ...state };
  } else if (result.tab_id && !tab?.background && !tab?.displayedIn && !tab?.visible) {
    const current = await window.electronAPI.browserGetState();
    if (current.activeTabId === id) {
      openToolInLastLayout('browser');
      return presented(getToolLayout('browser').mode);
    }
  }
  return state;
}
