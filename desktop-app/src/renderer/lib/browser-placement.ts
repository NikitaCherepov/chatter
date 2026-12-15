import type { BrowserPlacement, BrowserTabsState } from '../../main/browser-types';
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

export async function browserAgentResult(placement: BrowserPlacement | undefined, result: BrowserTabsState & { tab_id?: number }) {
  const id = result.tab_id ?? result.activeTabId;
  const tab = result.tabs.find(item => item.id === id);
  const state = { ...result, workspace: requestTabPane().available ?? [],
    tabs: result.tabs.map(({ agent, displayedIn, lastCall: _lastCall, ...item }) => ({
      ...item, busy: !!agent, displayed: !!displayedIn,
    })) };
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
    } else if (tab && !tab.displayedIn) {
      const request = requestTabPane({ tabId: id, edge: placement });
      placed = !!request.accepted;
      state.workspace = request.available ?? [];
      if (placed) {
        const entry = state.tabs.find(item => item.id === id);
        if (entry) entry.displayed = true;
      }
    }
    return { ...state, placement: placed ? placement : 'unavailable' };
  } else if (result.tab_id && !tab?.background && !tab?.displayedIn && !tab?.visible) {
    const current = await window.electronAPI.browserGetState();
    if (current.activeTabId === id) openToolInLastLayout('browser');
  }
  return state;
}
