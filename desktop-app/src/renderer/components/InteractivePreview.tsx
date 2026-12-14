import { Loader } from './Loader';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { InteractiveLanguage, InteractiveStatus,InteractiveFailure } from '../../main/interactive-types';
import type { AppearanceProject } from '../lib/appearance-project';
import { canReadAppearanceRequest, type AppearanceShellAction, type AppearanceShellState, type AppearanceBridgeRequest } from '../../main/appearance-shell-types';
import { Icon } from './Icon';
import s from './InteractivePreview.module.scss';
import { appearanceSpeechLevel } from '../lib/appearance-speech';
import { ttsGetPlaybackLevel, ttsSubscribePlaybackLevel } from '../lib/tts';
import { appearanceImageRequestAllowed } from '../lib/appearance-media';
import { captureDesktopRequestScope, onRuntimeResourceUpdate, resolveImageUrl } from '../lib/api';
import { fileToBase64 } from '../lib/attachment-files';
import type {ThemeRequestContext} from '../../main/theme-ai-types';

type AppearanceBridge = {
  state: AppearanceShellState;
  onAction: (action: AppearanceShellAction) => void;
  onClose: () => void;
  onFailure: (failure:InteractiveFailure) => void;
  onReadDocument?: (request: AppearanceBridgeRequest, context:ThemeRequestContext) => Promise<unknown>;
  onCancelRequest?: (requestId:string) => void;
  onRequestComplete?: (request: AppearanceBridgeRequest) => void;
  resolvePendingImage?: (id: string) => string | null;
  onVisibility?:(visible:boolean)=>void;
  onReady?:()=>void;
  onHover?:(hovered:boolean)=>void;
  clipElement?:()=>Element|null;
  onCaptureReady?:(capture:(()=>Promise<string|null>)|null)=>void;
};

export function InteractivePreview({ source, language, visible, actions, appearance, project, themeId, sample = false }: {
  source: string;
  language: InteractiveLanguage;
  visible: boolean;
  actions?: ReactNode;
  appearance?: AppearanceBridge;
  project?: AppearanceProject;
  themeId?: string;
  sample?: boolean;
}) {
  const { t } = useTranslation();
  const appearanceRef = useRef(appearance);
  appearanceRef.current = appearance;
  const bridge = appearance ? 'appearance-chat-list-v1' as const : undefined;
  const slot = useRef<HTMLDivElement>(null);
  const expandedSlot = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const expandButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const id = useRef<string | null>(null);
  const publishSpeechLevel = useRef<(() => void) | undefined>(undefined);
  const recovery=useRef({at:0,count:0});
  const hasBeenReady=useRef(false);
  const [seen, setSeen] = useState(false);
  const [run, setRun] = useState(0);
  const [stopped, setStopped] = useState(false);
  const [phase, setPhase] = useState('loading');
  const [contentHeight, setContentHeight] = useState<number>();
  const [expanded, setExpanded] = useState(false);
  const errorLabel = t('interactivePreview.error');
  const available = typeof window.electronAPI?.interactiveCreate === 'function';
  const startVisible=Boolean(bridge)||seen;

  useEffect(() => {
    if (!slot.current) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setSeen(true);
    });
    observer.observe(slot.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!available || !startVisible || stopped) return;
    let disposed = false;
    setPhase('loading');
    setContentHeight(undefined);
    // Capabilities belong to this running preview. A parent refresh must not
    // discard them while the subscribed theme is still mounted.
    if (bridge) appearanceRef.current?.onAction({ type: 'confirmationPresentation', custom: false });
    const api = window.electronAPI;
    const failed=(reason?:InteractiveStatus['reason'],detail?:string,stack?:string)=>{
      const failure:InteractiveFailure={reason:reason??'load',detail,stack,phase:hasBeenReady.current?'runtime':'startup',recovering:false,at:Date.now()};
      if(bridge){
        console.warn('[appearance-shell] renderer failed',{id:id.current,reason:reason??'load',detail});
        const now=Date.now();if(now-recovery.current.at>30000)recovery.current={at:now,count:0};
        if(recovery.current.count<1&&(reason!=='render'||hasBeenReady.current)){
          failure.recovering=true;appearanceRef.current?.onFailure(failure);
          recovery.current.count++;recovery.current.at=now;setRun(value=>value+1);return;
        }
      }
      setPhase('failed');appearanceRef.current?.onFailure(failure);
    };
    const applyStatus = (status: InteractiveStatus) => {
      if (!bridge && status.contentHeight !== undefined) setContentHeight(status.contentHeight || undefined);
      if(status.hovered!==undefined)appearanceRef.current?.onHover?.(status.hovered);
      if(status.visible!==undefined)appearanceRef.current?.onVisibility?.(status.visible);
      if(status.visible)publishSpeechLevel.current?.();
      setPhase(status.phase);
      if (status.confirmations !== undefined)
        appearanceRef.current?.onAction({ type: 'confirmationPresentation', custom: status.confirmations });
      if (status.escape) {
        setExpanded(false);
        const shell = appearanceRef.current;
        if (shell?.state.view === 'conversation') shell.onAction({ type: 'home' });
        else {
          if (shell) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
          shell?.onClose();
        }
      }
      if (status.reset) {
        window.dispatchEvent(new KeyboardEvent('keydown', {
          code: 'Backspace', key: 'Backspace', ctrlKey: true, altKey: true,
        }));
        appearanceRef.current?.onClose();
      }
      if(status.phase==='ready'){hasBeenReady.current=true;appearanceRef.current?.onReady?.();}
      if (status.phase === 'failed') failed(status.reason,status.detail,status.stack);
    };
    const pendingStatuses = new Map<string, InteractiveStatus>();
    const unsubscribe = api.onInteractiveStatus(status => {
      if (status.id === id.current) applyStatus(status);
      else pendingStatuses.set(status.id, status);
    });
    const unsubscribeActions = bridge ? api.onAppearanceShellAction(event => {
      if (event.id === id.current) appearanceRef.current?.onAction(event.action);
    }) : () => {};
    const unsubscribeImages = bridge ? api.onAppearanceImageRequest(request => {
      if (request.id !== id.current) return;
      void (async () => {
        let url: string | null = null;
        try {
          const state = appearanceRef.current?.state;
          url = state && appearanceImageRequestAllowed(state, request)
            ? request.pendingId ? appearanceRef.current?.resolvePendingImage?.(request.pendingId) ?? null : resolveImageUrl(request.url, request.width || undefined) : null;
          if (url?.startsWith('blob:')) {
            const blob = await (await fetch(url)).blob();
            url = blob.size <= 16 * 1024 * 1024 ? await fileToBase64(blob) : null;
          }
        } catch { url = null; }
        await api.appearanceImageResult(request.id, request.requestId, url).catch(() => {});
      })();
    }) : () => {};
    const ownsRuntimeSession = captureDesktopRequestScope();
    const publishSpeech = () => {
      if (!id.current || !ownsRuntimeSession()) return;
      const sample = appearanceSpeechLevel(appearanceRef.current?.state, ttsGetPlaybackLevel);
      if (sample) void api.appearanceSpeechLevel?.(id.current, sample).catch(() => {});
    };
    const unsubscribeSpeech = bridge && !sample ? ttsSubscribePlaybackLevel(publishSpeech) : undefined;
    publishSpeechLevel.current = unsubscribeSpeech ? publishSpeech : undefined;
    const unsubscribeResources = bridge && !sample ? onRuntimeResourceUpdate(event => {
      const scopeId = appearanceRef.current?.state.scopeId;
      if (id.current && scopeId)
        void api.appearanceRuntimeResource?.(id.current, scopeId, event).catch(() => {});
    }) : undefined;
    const requests = new Map<string,AbortController>();
    const unsubscribeCancel = bridge ? api.onAppearanceRequestCancel?.(event => {
      if (event.id !== id.current) return;
      requests.get(event.request.requestId)?.abort();
      if (event.request.method === 'settings') appearanceRef.current?.onCancelRequest?.(event.request.requestId);
    }) : undefined;
    const unsubscribeDocuments = bridge ? api.onAppearanceDocumentRequest(event => {
      if (event.id !== id.current) return;
      const abort = new AbortController();
      requests.set(event.request.requestId,abort);
      void (async () => {
        let result: unknown, error: string | undefined;
        try {
          const shell = appearanceRef.current;
          if (event.request.method === 'service' && !ownsRuntimeSession()) throw Error('runtime_scope_changed');
          if (!shell?.onReadDocument || !canReadAppearanceRequest(shell.state, event.request)) throw new Error(event.request.method === 'ai' ? 'ai_scope_changed' : event.request.method === 'settings' ? 'settings_scope_changed' : 'attachment_scope_changed');
          result = await shell.onReadDocument(event.request,{signal:abort.signal,onProgress:progress => {
            if (abort.signal.aborted || disposed) return;
            for(let start=0;start<progress.text.length;start+=16000)
              void api.appearanceDocumentProgress?.(event.id,event.request.requestId,{...progress,text:progress.text.slice(start,start+16000)}).catch(()=>{});
          }});
          if (event.request.method === 'service' && !ownsRuntimeSession()) throw Error('runtime_scope_changed');
        } catch (reason: any) { error = event.request.method === 'service'
          ? abort.signal.aborted ? 'runtime_canceled' : String(reason?.message ?? 'runtime_service_failed').slice(0, 500)
          : event.request.method === 'ai'
          ? abort.signal.aborted ? 'ai_canceled' : String(reason?.message??'ai_failed').slice(0,500)
          : event.request.method === 'settings'
          ? typeof reason?.message === 'string' && /^[a-z][a-z0-9_]{0,100}$/.test(reason.message) ? reason.message : 'settings_operation_failed'
          : reason?.message?.startsWith('attachment_') ? reason.message : 'attachment_preview_failed'; }
        finally { requests.delete(event.request.requestId); if (event.request.method === 'settings'||event.request.method==='ai') event.request.params = {}; }
        await api.appearanceDocumentResult(event.id, event.request.requestId, result, error).catch(() => {});
        appearanceRef.current?.onRequestComplete?.(event.request);
      })();
    }) : () => {};
    void api.interactiveCreate({ source, language, project, dark: document.documentElement.dataset.theme === 'dark', errorLabel, bridge, themeId, sample })
      .then(created => {
        if (disposed) { void api.interactiveStop(created); return; }
        id.current = created;
        appearanceRef.current?.onCaptureReady?.(()=>api.interactiveSnapshot?.(created)??Promise.resolve(null));
        if (appearanceRef.current)
          void api.appearanceShellState(created, appearanceRef.current.state).catch(() => {});
        const pending = pendingStatuses.get(created);
        if (pending) applyStatus(pending);
        pendingStatuses.clear();
      }).catch(error => {
        if (!disposed) failed('load',String(error?.message??error).slice(0,500),typeof error?.stack==='string'?error.stack.slice(0,4000):undefined);
      });
    return () => {
      disposed = true; appearanceRef.current?.onCaptureReady?.(null);unsubscribe(); unsubscribeActions(); unsubscribeImages(); unsubscribeDocuments(); unsubscribeCancel?.();
      unsubscribeResources?.();
      unsubscribeSpeech?.();
      publishSpeechLevel.current = undefined;
      requests.forEach((abort,requestId)=>{abort.abort();appearanceRef.current?.onCancelRequest?.(requestId);});requests.clear();
      appearanceRef.current?.onVisibility?.(false);
      if (id.current) { void api.interactiveStop(id.current).catch(() => {}); id.current = null; }
    };
  }, [available, startVisible, stopped, source, project, language, errorLabel, run, bridge, themeId, sample]);

  useEffect(() => {
    if (appearance && id.current)
      void window.electronAPI.appearanceShellState(id.current, appearance.state).then(() => publishSpeechLevel.current?.()).catch(() => {});
  }, [appearance?.state, phase]);

  useEffect(() => {
    if (bridge && visible && (phase === 'failed' || phase === 'stopped')) {
      setPhase('loading');
      setRun(value => value + 1);
    }
  }, [bridge, visible]);

  useEffect(() => {
    if (!expanded || !visible) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButton.current?.focus();
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); setExpanded(false); }
    };
    window.addEventListener('keydown', close, true);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', close, true);
      expandButton.current?.focus({ preventScroll: true });
    };
  }, [expanded, visible]);

  useEffect(() => {
    if (!available) return;
    let frame = 0, last = '';
    const sync = () => {
      const element = expanded && visible ? expandedSlot.current : slot.current, previewId = id.current;
      if (element && previewId) {
        if (!visible && last === previewId + ':hidden') {
          frame = requestAnimationFrame(sync);
          return;
        }
        const rect = element.getBoundingClientRect();
        let left = Math.max(0, rect.left), top = Math.max(40, rect.top);
        let right = Math.min(innerWidth, rect.right), bottom = Math.min(innerHeight, rect.bottom);
        for (let parent = appearanceRef.current?.clipElement?.()?.parentElement??element.parentElement; parent; parent = parent.parentElement) {
          const style = getComputedStyle(parent), bounds = parent.getBoundingClientRect();
          if (/(auto|scroll|hidden|clip)/.test(style.overflowX)) { left = Math.max(left, bounds.left); right = Math.min(right, bounds.right); }
          if (/(auto|scroll|hidden|clip)/.test(style.overflowY)) { top = Math.max(top, bounds.top); bottom = Math.min(bottom, bounds.bottom); }
        }
        // The floating composer is a sibling of the scroll area, so overflow
        // clipping alone never excludes it from a native view's rectangle.
        if (!bridge && !expanded) {
          const dock = element.closest('[data-chat-messages]')?.parentElement
            ?.querySelector('[data-chat-composer-dock]')?.getBoundingClientRect();
          if (dock?.height && dock.right > left && dock.left < right) bottom = Math.min(bottom, dock.top - 1);
        }
        const modal = [...document.querySelectorAll<HTMLElement>('[aria-modal="true"]')].some(node => node !== overlay.current && !node.contains(element)
          && node.getClientRects().length && getComputedStyle(node).visibility !== 'hidden' && getComputedStyle(node).display !== 'none');
        // Native WebContentsView sits above DOM z-index. Yield its surface while a
        // foreground menu/tooltip overlaps it; never stop/recreate the running UI.
        const covered = [...document.querySelectorAll<HTMLElement>('[data-native-overlay], [data-sonner-toast], [role="menu"], [role="listbox"], [role="tooltip"]')].some(layer => {
          if (layer.contains(element) || element.contains(layer) || layer.closest('[aria-hidden="true"]')) return false;
          if (!layer.getClientRects().length) return false;
          // Menus left behind the immersive dialog must not hide its preview.
          if (overlay.current && !overlay.current.contains(layer)) return false;
          const style = getComputedStyle(layer);
          if (style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
          const box = layer.getBoundingClientRect();
          return box.right > left && box.left < right && box.bottom > top && box.top < bottom;
        });
        // Backdrops without a dialog role (including settings) still intercept
        // pointer events in the DOM. Keep their controls above inline snippets.
        const front = !bridge && !expanded && right > left && bottom > top
          ? document.elementFromPoint((left + right) / 2, (top + bottom) / 2) : null;
        const placement = { id: previewId,
          dark: bridge ? undefined : document.documentElement.dataset.theme === 'dark',
          expanded: expanded && visible,
          visible: visible && !stopped && phase !== 'failed' && phase !== 'stopped' && !modal && !covered && (!front || element.contains(front))
            && getComputedStyle(element).visibility !== 'hidden'
            && right > left && bottom > top && element.getClientRects().length > 0,
          bounds: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
          clip: { x: left, y: top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) } };
        // Hidden native surfaces need one visibility update, not per-frame geometry IPC
        // while their host animates a cached image. Reveal sends the final full bounds.
        const key = placement.visible ? JSON.stringify(placement) + devicePixelRatio : previewId + ':hidden';
        if (key !== last) { last = key; void window.electronAPI.interactivePlace(placement).catch(() => {}); }
      }
      frame = requestAnimationFrame(sync);
    };
    frame = requestAnimationFrame(sync);
    return () => cancelAnimationFrame(frame);
  }, [available, visible, stopped, phase, expanded, bridge]);

  const status = (!available || phase !== 'ready') && <p role={phase === 'failed' ? 'alert' : undefined}>
    {available && !stopped && phase !== 'stopped' && phase !== 'failed'
      ? <Loader inline>{t('interactivePreview.loading')}</Loader>
      : t(!available ? 'interactivePreview.desktopOnly' : stopped || phase === 'stopped' ? 'interactivePreview.stopped' : 'interactivePreview.error')}
  </p>;
  const controls = <>
    <button type="button" title={t('interactivePreview.restart')} aria-label={t('interactivePreview.restart')}
      onClick={() => { setStopped(false); setRun(value => value + 1); }}><Icon name="restart" size={16} /></button>
    <button type="button" disabled={stopped || phase === 'stopped'} title={t('interactivePreview.stop')} aria-label={t('interactivePreview.stop')}
      onClick={() => { setStopped(true); setPhase('stopped'); }}><Icon name="stop" size={16} /></button>
  </>;
  const label = <span className={s.label} title={t('interactivePreview.isolated')}>
    <Icon name="shield" size={16} />{t('interactivePreview.title')}
  </span>;
  return <>
  <section className={`${s.preview} ${appearance ? s.embedded : ''}`} hidden={!visible} aria-hidden={expanded && visible ? true : undefined} data-interactive-preview>
    {!appearance && <div className={s.toolbar}>
      {label}
      <div>
        {actions}
        {available && <>{controls}
          <button ref={expandButton} type="button" title={t('interactivePreview.expand')} aria-label={t('interactivePreview.expand')}
            onClick={() => setExpanded(true)}><Icon name="expand" size={16} /></button>
        </>}
      </div>
    </div>}
    <div ref={slot} className={s.slot} style={!bridge && !status && contentHeight ? { height: contentHeight } : undefined}
      data-status={status ? phase : undefined}>
      {status}
    </div>
  </section>
  {expanded && visible && createPortal(
    <div ref={overlay} className={s.overlay} role="dialog" aria-modal="true" aria-label={t('interactivePreview.title')}
      onMouseDown={event => { if (event.target === event.currentTarget) setExpanded(false); }}>
      <section className={s.dialog}>
        <div className={s.toolbar}>
          {label}
          <div>{controls}<button ref={closeButton} type="button" onClick={() => setExpanded(false)}>{t('interactivePreview.collapse')}</button></div>
        </div>
        <div ref={expandedSlot} className={s.expandedSlot}>{status}</div>
      </section>
    </div>, document.body)}
  </>;
}
