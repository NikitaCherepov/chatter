import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { BrowserTab, BrowserTabsState } from '../../main/browser-types';
import { requestTabPane } from '../lib/browser-placement';
import { useToolViewport } from '../lib/use-tool-viewport';
import { PaneControls } from './ChatWindows';
import { Icon } from './Icon';
import s from './BrowserTool.module.scss';
import pane from './ActivityPane.module.scss';

function useBrowserTabs() {
  const [tabs, setTabs] = useState<BrowserTab[]>();
  useEffect(() => {
    const api = window.electronAPI;
    if (!api?.onBrowserState || !api.browserGetState) return;
    let updated = false;
    const accept = (state: BrowserTabsState) => { updated = true; setTabs(state.tabs); };
    const off = api.onBrowserState(accept);
    void api.browserGetState().then(state => { if (!updated) accept(state); }).catch(() => {});
    return () => { updated = true; off(); };
  }, []);
  return tabs;
}

export function TabSplitButton({ tabId }: { tabId: number }) {
  const { t } = useTranslation();
  return <button type="button" className={s.navButton} title={t('agentBrowser.beside')} onClick={() => {
    if (!requestTabPane({ tabId }).accepted) toast.info(t('chatWindows.limit'));
  }}><Icon name="split" size={16} /></button>;
}

export function TabStatus({ tab, showTitle }: { tab?: BrowserTab; showTitle?: boolean }) {
  const { t } = useTranslation();
  if (!tab || (!tab.agent && !tab.viewport && !showTitle)) return null;
  return <div className={s.pageTitle} title={showTitle ? tab.url : undefined}>
    {[tab.agent && (tab.agent.name || t('agentBrowser.agent')),
      tab.viewport && tab.viewport.width + ' × ' + tab.viewport.height,
      showTitle && (tab.title || tab.url)].filter(Boolean).join(' · ')}
  </div>;
}

function Surface({ tab, slot }: { tab: BrowserTab; slot: string }) {
  const viewport = useToolViewport('browser', tab.id, slot);
  return <div className={s.viewport} ref={viewport} data-web-content={tab.id} />;
}

export function BrowserPane({ tabId, onReturn }: { tabId: number; onReturn: () => void }) {
  const { t } = useTranslation();
  const tabs = useBrowserTabs();
  const tab = tabs?.find(page => page.id === tabId);
  const slot = 'workspace:' + tabId;
  const previousSlot = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    // Only close a pane that actually held this view. The first state
    // arrives before the native surface is attached.
    const returned = previousSlot.current === slot && !tab?.displayedIn;
    previousSlot.current = tab?.displayedIn;
    if (returned) onReturn();
  }, [tab?.displayedIn, slot, onReturn]);
  return <section className={pane.panel}>
    <header className={pane.header}><PaneControls>
      <h1 title={tab?.url}>{tab?.title || tab?.url || t('tools.browser.title')}</h1>
    </PaneControls></header>
    {tab ? <><TabStatus tab={tab} /><Surface tab={tab} slot={slot} /></> :
      tabs && <div className={pane.empty}>{t('agentBrowser.closed')}</div>}
  </section>;
}

export function BrowserActivity({ chatId, callId }: { chatId: number; callId?: string }) {
  const tabs = useBrowserTabs();
  const [slot] = useState(() => 'activity:' + crypto.randomUUID());
  const tab = callId && tabs?.find(page => page.lastCall === callId && (!page.agent || page.agent.chatId === chatId));
  if (!tab || (tab.displayedIn && tab.displayedIn !== slot)) return null;
  return <div className={s.agentView}>
    <div className={s.agentBar}><TabStatus tab={tab} showTitle /><TabSplitButton tabId={tab.id} /></div>
    <Surface tab={tab} slot={slot} />
  </div>;
}
