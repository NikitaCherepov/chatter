import type { BrowserControlPayload, BrowserTabsState } from '../../main/browser-types';
import type { SnapZone } from './chat-windows';
import { getToolLayout, openToolInLastLayout, setToolLayout } from './tools';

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
  const state = { tab_id: result.tab_id, reused: result.reused, ...result, workspace: requestTabPane().available ?? [],
    tabs: result.tabs.map(({ agent, displayedIn, lastCall: _lastCall, ...item }) => ({
      ...item, busy: !!agent && !item.owned, displayed: !!displayedIn,
    })) };
  if ((placement || follow) && tab?.displayedIn?.startsWith('workspace:')) return { placement: 'workspace', ...state };
  if (follow && !placement && tab) return { placement: 'activity', ...state };
  if (placement) {
    let placed = false;
    if (placement === 'external') {
      if (tab && !tab.displayedIn && !['workspace', 'external'].includes(getToolLayout('browser').mode)
        && !result.tabs.some(other => other.id !== id && other.visible && !other.displayedIn)) {
        await window.electronAPI.browserControl({ action: 'switch_tab', tab_id: id });
        const { opened } = await window.electronAPI.openToolWindow({ toolId: 'browser', title: 'Browser' });
        if (opened) setToolLayout('browser', { mode: 'external' });
        placed = opened;
      }
    } else if (tab && (!tab.displayedIn || tab.displayedIn.startsWith('activity:'))) {
      const request = requestTabPane({ tabId: id, edge: placement });
      placed = !!request.accepted;
      state.workspace = request.available ?? [];
      if (placed) {
        const entry = state.tabs.find(item => item.id === id);
        if (entry) entry.displayed = true;
      }
    }
    return { placement: placed ? placement : 'unavailable', ...state };
  } else if (result.tab_id && !tab?.background && !tab?.displayedIn && !tab?.visible) {
    const current = await window.electronAPI.browserGetState();
    if (current.activeTabId === id) openToolInLastLayout('browser');
  }
  return state;
}
