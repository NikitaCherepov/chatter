import { Loader } from './Loader';
import { useToolViewport } from '../lib/use-tool-viewport';
import { type FormEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import type { BrowserControlPayload, BrowserTabsState } from '../../main/browser-types';
import { WorkspaceTabStrip } from './ChatWorkspaceTabs';
import { TabStatus } from './BrowserPane';
import { requestTabPane } from '../lib/browser-placement';
import { Icon } from './Icon';
import s from './BrowserTool.module.scss';

function pageAddress(url?: string) {
  return url === 'about:blank' ? '' : url || '';
}

// Do not send in-progress addresses to Electron.
let panelDrafts: Record<number, string> = {};

export function BrowserTool() {
  const { t } = useTranslation();
  const viewportRef = useToolViewport('browser');
  const inputRef = useRef<HTMLInputElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const [state, setState] = useState<BrowserTabsState>();
  const [drafts, setDrafts] = useState(panelDrafts);
  useLayoutEffect(() => { panelDrafts = drafts; }, [drafts]);
  const activeId = state?.activeTabId ?? 0;
  const current = state?.tabs?.find(tab => tab.id === activeId);
  const address = drafts[activeId] ?? pageAddress(state?.url);

  useEffect(() => {
    const api = window.electronAPI;
    let received = false;
    const accept = (next: BrowserTabsState) => {
      received = true;
      setState(next);
      setDrafts(previous => {
        if (!next.tabs || !Object.keys(previous).length) return previous;
        const kept: Record<number, string> = {};
        // A user can start typing even before the initial IPC response.
        if (previous[0] !== undefined) kept[next.activeTabId] = previous[0];
        for (const { id } of next.tabs) if (previous[id] !== undefined) kept[id] = previous[id];
        return kept;
      });
    };
    const unsubscribe = api.onBrowserState(accept);
    void api.browserGetState().then(next => { if (!received) accept(next); }).catch(() => {});
    return () => { received = true; unsubscribe(); };
  }, []);

  const discardDraft = (id: number, expected?: string) => {
    setDrafts(previous => {
      if (expected !== undefined && previous[id] !== expected) return previous;
      const next = { ...previous };
      delete next[id];
      return next;
    });
  };

  const run = async (action: BrowserControlPayload['action'], tab_id?: number, url?: string) => {
    const tab = state?.tabs?.find(page => page.id === tab_id);
    if (tab?.displayedIn) return void toast.info(t('agentBrowser.occupied'));
    if (tab?.agent && action !== 'switch_tab') return void toast.info(t('agentBrowser.busy'));
    try {
      const result = await window.electronAPI.browserControl({ action, tab_id, url });
      if (action === 'new_tab' || (action === 'close_tab' && state?.tabs.length === 1)) inputRef.current?.focus();
      if (action === 'open') discardDraft(result?.tab_id ?? activeId, address);
      if (action === 'back' || action === 'forward' || action === 'reload') discardDraft(activeId, address);
    } catch (error: any) {
      toast.error(error?.message || t(action === 'open' ? 'tools.browser.navigationFailed' : 'tools.browser.actionFailed'));
    }
  };

  const navigate = (event: FormEvent) => {
    event.preventDefault();
    const value = address.trim();
    if (value) void run('open', state?.activeTabId, value);
  };

  const addTab = t('tools.browser.addTab', { defaultValue: 'Open a new tab' });
  const newTab = t('tools.browser.newTab', { defaultValue: 'New tab' });
  const tabs = (state?.tabs ?? []).map(tab => {
    const url = pageAddress(tab.url);
    const title = tab.title || url || newTab;
    return {
      id: tab.id, title, tooltip: url && title !== url ? title + '\n' + url : title,
      icon: tab.displayedIn ? <Icon name="lock" size={14} /> : tab.agent ? <Icon name="agent" size={16} />
        : tab.isLoading ? <Loader size={16} /> : <Icon name="globe" />,
    };
  });

  return (
    <div className={s.browser}>
      <nav className={s.tabBar} aria-label={t('tools.browser.title')}>
        <WorkspaceTabStrip tabs={tabs} activeId={activeId} fallbackFocus={addRef}
          onSelect={id => void run('switch_tab', id)} onClose={id => void run('close_tab', id)} />
        <button ref={addRef} type="button" className={s.navButton} title={addTab} aria-label={addTab}
          onClick={() => void run('new_tab')}>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
            <path d="M5 12h14M12 5v14" />
          </svg>
        </button>
      </nav>
      <div className={s.toolbar}>
        <button type="button" className={s.navButton} disabled={!!current?.agent || !state?.canGoBack} onClick={() => void run('back', state?.activeTabId)}
          aria-label={t('tools.browser.back', { defaultValue: 'Go back' })} title={t('common.back')}>
          &larr;
        </button>
        <button type="button" className={s.navButton} disabled={!!current?.agent || !state?.canGoForward} onClick={() => void run('forward', state?.activeTabId)}
          aria-label={t('tools.browser.forward')} title={t('tools.browser.forward', { defaultValue: 'Forward' })}>
          &rarr;
        </button>
        <button type="button" className={s.navButton} disabled={!!current?.agent} onClick={() => void run('reload', state?.activeTabId)}
          aria-label={t('tools.browser.reload')} title={t('tools.browser.reload', { defaultValue: 'Reload' })}>
          <span className={state?.isLoading ? s.loading : ''}>&#x21bb;</span>
        </button>
        <form className={s.addressForm} onSubmit={navigate}>
          <span className={s.securityIcon} title={t('tools.browser.secureSession', { defaultValue: 'Isolated browser session' })}><Icon name="lock" size={14} /></span>
          <input readOnly={!!current?.agent}
            ref={inputRef}
            className={s.addressInput}
            value={address}
            onChange={event => {
              const value = event.currentTarget.value;
              setDrafts(previous => ({ ...previous, [activeId]: value }));
            }}
            onKeyDown={event => {
              if (event.key !== 'Escape') return;
              event.stopPropagation();
              discardDraft(activeId);
              requestAnimationFrame(() => inputRef.current?.select());
            }}
            onFocus={(event) => event.currentTarget.select()}
            placeholder={t('tools.browser.addressPlaceholder', { defaultValue: 'Search or enter an address' })}
            spellCheck={false}
          />
        </form>
        {activeId > 0 && !new URLSearchParams(location.search).has('toolWindow') && <button type="button" className={s.navButton} title={t('agentBrowser.beside')}
          onClick={() => {
            if (!requestTabPane({ tabId: activeId }).accepted) toast.info(t('chatWindows.limit'));
          }}><Icon name="split" size={16} /></button>}
      </div>
      <TabStatus tab={current} />
      <div ref={viewportRef} className={s.viewport}>
        <div className={s.placeholder}>
          <Icon name="globe" size={32} />
          {state?.isLoading ? t('tools.browser.loadingPage') : t('tools.browser.addressPlaceholder')}
        </div>
      </div>
    </div>
  );
}
