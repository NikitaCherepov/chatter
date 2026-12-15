import type { BrowserControlPayload, BrowserTab, BrowserTabsState } from '../../main/browser-types';
import type { SnapZone } from './chat-windows';
import { closeTool, closeToolsPanel, getToolLayout, openToolInLastLayout, readSidebarTool, setToolLayout } from './tools';

type PlacementRequest = { tabId?: number; edge?: SnapZone; available?: SnapZone[]; accepted?: boolean; followChatId?: number; following?: boolean };

// Synchronous so the browser tool can report the actual placement to the model.
export function onBrowserPlacement(handle: (request: PlacementRequest) => void) {
  const receive = (event: Event) => handle((event as CustomEvent<PlacementRequest>).detail);
  window.addEventListener('chatter-browser-placement', receive);
  return () => window.removeEventListener('chatter-browser-placement', receive);
}

export function preferredTabEdge(available: SnapZone[]) {
  return available.find(edge => edge.endsWith('right')) ?? available[0];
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
    let frame = 0;
    let visible: BrowserTab | undefined;
    const finish = () => {
      cancelAnimationFrame(frame);
      clearTimeout(settled);
      clearTimeout(timer);
      off();
      resolve(visible);
    };
    const check = ({ tabs }: BrowserTabsState) => {
      const tab = tabs.find(item => item.id === id);
      visible = tab?.visible && (host ? tab.displayedIn?.startsWith(host + ':') : !tab.displayedIn) ? tab : undefined;
      cancelAnimationFrame(frame);
      clearTimeout(settled);
      if (!tab) return finish();
      // Let the viewport publish its next bounds before counting quiet time.
      // A slow first layout can otherwise look like a settled sidebar.
      if (visible) frame = requestAnimationFrame(() => { settled = setTimeout(finish, 80); });
    };
    const timer = setTimeout(finish, 2500);
    const off = window.electronAPI.onBrowserState(check);
    void window.electronAPI.browserGetState().then(check, finish);
  });
}

export async function controlAgentBrowser({ shared_preview, ...payload }: BrowserControlPayload) {
  const chatId = payload.agent?.chatId;
  // Older servers send a bare open for "open this in the browser".
  const show = shared_preview ?? (payload.action === 'open' && payload.tab_id === undefined);
  const follow = !show && Number.isSafeInteger(chatId)
    && ['new_tab', 'open', 'switch_tab'].includes(payload.action)
    && requestTabPane({ followChatId: chatId }).following;
  // Electron links the page to Activity only when no other host is requested.
  const requested = show ? payload.placement : undefined;
  const placement = requested === 'external' || (requested && requestTabPane().available?.includes(requested)) ? requested : undefined;
  const result = await window.electronAPI.browserControl({ ...payload, placement, shared_preview: show }) as BrowserTabsState & { tab_id?: number; reused?: boolean };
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
  if ((show || follow) && tab?.displayedIn?.startsWith('workspace:')) return presented('workspace', 'workspace');
  if (show && !requested && tab) {
    await window.electronAPI.browserControl({ action: 'switch_tab', tab_id: id });
    openToolInLastLayout('browser', { activeChatId: chatId });
    return presented('browser');
  }
  if (follow && tab && (!tab.visible || tab.displayedIn)) return presented('activity', 'activity');
  if (placement) {
    if (placement === 'external') {
      if (tab && !['workspace', 'external'].includes(getToolLayout('browser').mode)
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
  }
  return show ? { placement: 'unavailable', ...state } : state;
}
