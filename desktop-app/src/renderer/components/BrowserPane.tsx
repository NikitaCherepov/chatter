import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { BrowserTab, BrowserTabsState } from '../../main/browser-types';
import { useToolViewport } from '../lib/use-tool-viewport';
import { PaneControls } from './ChatWindows';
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

export function TabStatus({ tab }: { tab?: BrowserTab }) {
  const { t } = useTranslation();
  if (!tab?.agent && !tab?.viewport) return null;
  return <div className={s.pageTitle}>
    {[tab.agent && (tab.agent.name || t('agentBrowser.agent')), tab.background && t('agentBrowser.background'),
      tab.viewport && tab.viewport.width + ' × ' + tab.viewport.height].filter(Boolean).join(' · ')}
  </div>;
}

function Surface({ tab, slot }: { tab: BrowserTab; slot: string }) {
  const viewport = useToolViewport('browser', tab.id, slot);
  return <div className={s.viewport} ref={viewport} data-web-content={tab.id} />;
}

function TabView({ tab, slot }: { tab: BrowserTab; slot: string }) {
  const { t } = useTranslation();
  return <>
    <TabStatus tab={tab} />
    {tab.displayedIn && tab.displayedIn !== slot ?
      <div className={pane.empty}>{t('agentBrowser.occupied')}</div> : <Surface tab={tab} slot={slot} />}
  </>;
}

export function BrowserPane({ tabId }: { tabId: number }) {
  const { t } = useTranslation();
  const tabs = useBrowserTabs();
  const tab = tabs?.find(page => page.id === tabId);
  return <section className={pane.panel}>
    <header className={pane.header}><PaneControls>
      <h1 title={tab?.url}>{tab?.title || tab?.url || t('tools.browser.title')}</h1>
    </PaneControls></header>
    {tab ? <TabView tab={tab} slot={'workspace:' + tabId} /> :
      tabs && <div className={pane.empty}>{t('agentBrowser.closed')}</div>}
  </section>;
}

export function BrowserActivity({ chatId, callId }: { chatId: number; callId?: string }) {
  const tabs = useBrowserTabs();
  const [slot] = useState(() => 'activity:' + crypto.randomUUID());
  const tab = callId && tabs?.find(page => page.lastCall === callId && (!page.agent || page.agent.chatId === chatId));
  if (!tab) return null;
  return <div className={s.agentView}><TabView tab={tab} slot={slot} /></div>;
}
