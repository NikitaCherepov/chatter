import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { EmbeddedWidget } from './EmbeddedWidget';
import { WidgetWorkspaceContext } from '../lib/widget-workspace-context';
import { useWidgets } from '../lib/widgets';
import { widgetFont, widgetShellState } from '../lib/widget-shell-state';
import { THEME_CHANGE_EVENT } from '../lib/theme';
import { getWidgetPreview, openWidgetPreview, readWidgetPreview, subscribeWidgetPreview, widgetApplied, type WidgetPreviewTarget, type WidgetCaptureJob, type WidgetCapture } from '../lib/widget-preview';
import { WIDGET_PRESETS, DEFAULT_WIDGET_SIZE } from '../../main/widget-shape';
import type { WidgetDraftPreview } from '../../main/widgets';
import { Button } from './UiPrimitives';
import s from './WidgetPreview.module.scss';

const sizes = WIDGET_PRESETS;
export function WidgetPreviewController() {
  const target = useSyncExternalStore(subscribeWidgetPreview, getWidgetPreview);
  const widgets = useWidgets(false);
  useEffect(() => {
    if (target && target.scope !== widgets.scope) openWidgetPreview(null);
  }, [target, widgets.scope]);
  return target && target.scope === widgets.scope ? <WidgetPreview key={target.scope + ':' + target.projectId} target={target} /> : null;
}
function WidgetPreview({ target }: { target: WidgetPreviewTarget & { capture?: WidgetCaptureJob } }) {
  const { t } = useTranslation();
  const widgets = useWidgets(false);
  const bridge = useContext(WidgetWorkspaceContext);
  const dialog = useRef<HTMLDialogElement>(null), frame = useRef<HTMLDivElement>(null);
  const [session] = useState(() => crypto.randomUUID());
  const [draft, setDraft] = useState<WidgetDraftPreview>();
  const [error, setError] = useState(''), [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false), [loading, setLoading] = useState(true);
  const [preset, setPreset] = useState<string>('full');
  const [size, setSize] = useState({ width: DEFAULT_WIDGET_SIZE.width as number, height: DEFAULT_WIDGET_SIZE.height as number });
  const [palette, setPalette] = useState<Record<string, string>>({});
  const [ready, setReady] = useState(false);
  const latest = useRef({ draft, error, failure });
  latest.current = { draft, error, failure };
  const selected = sizes.find(item => item.id === preset) ?? DEFAULT_WIDGET_SIZE;
  const placement = 'floating' as const;
  useLayoutEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    let current = true, sequence = 0;
    const reload = () => {
      const version = ++sequence;
      setLoading(true);
      void readWidgetPreview(target).then(next => {
        if (!current || sequence !== version) return;
        setDraft(previous => previous?.version === next.version ? previous : next);
        setError('');
      }).catch(e => { if (current && sequence === version) setError(String(e.message)); })
        .finally(() => { if (current && sequence === version) setLoading(false); });
    };
    reload();
    const close = window.electronAPI.onWidgetsChanged(reload);
    return () => {
      current = false; sequence++; close();
      void window.electronAPI.localWidgets({ action: 'close-preview', scope: target.scope, session }).catch(() => {});
    };
  }, [target, session]);
  useEffect(() => { setFailure(''); setReady(false); }, [draft?.version]);
  useEffect(() => {
    if (target.capture && (error || failure)) target.capture.reject(Error(error || failure));
  }, [target, error, failure]);
  useEffect(() => {
    const job = target.capture;
    if (!job || !draft || !ready || error || failure) return;
    let disposed = false, finished = false;
    const check = () => {
      if (disposed || job.signal?.aborted || !job.isCurrent()) throw Error('widget_capture_cancelled');
      if (latest.current.draft?.version !== draft.version) throw Error('widget_draft_changed');
      if (latest.current.error || latest.current.failure) throw Error(latest.current.error || latest.current.failure);
    };
    const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
    void (async () => {
      const captures: WidgetCapture[] = [];
      for (const id of job.presets) {
        check();
        const size = sizes.find(item => item.id === id)!;
        const node = frame.current!;
        setPreset(id); setSize({ width: size.width, height: size.height });
        node.style.width = size.width + 'px'; node.style.height = size.height + 'px';
        await pause(job.waitMs + 100);
        await Promise.race([document.fonts.ready, pause(1000)]);
        const images = [...(node.querySelector('[data-embedded-widget]')?.shadowRoot?.querySelectorAll('img') ?? [])];
        await Promise.race([Promise.all(images.map(image => image.decode().catch(() => {}))), pause(1000)]);
        check();
        node.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
        await pause(100);
        const rect = node.getBoundingClientRect();
        const stage = node.parentElement!.getBoundingClientRect();
        if (Math.round(rect.width) !== size.width || Math.round(rect.height) !== size.height
          || rect.left < Math.max(0, stage.left) || rect.top < Math.max(0, stage.top)
          || rect.right > Math.min(innerWidth, stage.right) || rect.bottom > Math.min(innerHeight, stage.bottom))
          throw Error('widget_capture_viewport_too_small');
        const { dataUrl } = await window.electronAPI.capturePageRegion({ x: rect.x, y: rect.y, width: rect.width, height: rect.height });
        check();
        if (!dataUrl.startsWith('data:image/png;base64,')) throw Error('widget_capture_invalid_image');
        captures.push({ preset: id, width: size.width, height: size.height, mime_type: 'image/png', screenshot_base64: dataUrl.slice('data:image/png;base64,'.length) });
      }
      check(); finished = true; job.resolve({ version: draft.version, captures });
    })().catch(error => { finished = true; job.reject(error); });
    return () => { disposed = true; if (!finished) job.reject(Error('widget_capture_cancelled')); };
  }, [target, draft?.version, ready]);
  useEffect(() => {
    const node = frame.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      setSize({ width: Math.round(entry.contentRect.width), height: Math.round(entry.contentRect.height) });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const read = () => {
      const css = getComputedStyle(document.documentElement);
      const names = ['--bg-primary', '--bg-secondary', '--bg-input', '--bg-modal-hover', '--text-primary', '--text-secondary', '--text-muted', '--border-light', '--border-input', '--border-medium', '--accent', '--accent-icon', '--accent-contrast', '--appearance-radius', '--appearance-ui-scale', '--appearance-density'];
      setPalette({ ...Object.fromEntries(names.map(key => [key, css.getPropertyValue(key)])), '--font-ui': widgetFont() });
    };
    read(); window.addEventListener(THEME_CHANGE_EVENT, read);
    return () => window.removeEventListener(THEME_CHANGE_EVENT, read);
  }, []);
  const instance = useMemo(() => ({ id: 'preview-' + session, projectId: target.projectId, placement, sizing: 'fixed' as const, shape: selected.shape }), [session, target.projectId, selected.shape]);
  const state = useMemo(() => widgetShellState(target.scope, instance, size, palette, bridge?.state), [target.scope, instance, size, palette, bridge?.state]);
  const project = useMemo(() => draft?.profile.shell && ({ entry: draft.profile.shell.entry, files: draft.profile.shell.files, assets: draft.profile.shell.assets }), [draft?.version]);
  async function apply() {
    if (!draft || loading || error || failure || busy || target.capture) return;
    setBusy(true); setError('');
    try {
      await widgets.command('apply', { projectId: target.projectId, version: draft.version, initialLayout: { ...size, shape: size.width === selected.width && size.height === selected.height ? selected.shape : 'auto' } });
      widgetApplied(target); openWidgetPreview(null);
    } catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  }
  return <dialog ref={dialog} className={s.dialog} data-native-overlay aria-label={t('widgets.preview.title')}
    onCancel={event => { event.preventDefault(); if (!busy) openWidgetPreview(null); }}>
    <header className={s.header}><div><h2>{draft?.profile.name ?? t('widgets.preview.title')}</h2><p>{t('widgets.preview.help')}</p></div>
      <Button aria-label={t('common.close')} onClick={() => openWidgetPreview(null)} disabled={busy}>×</Button></header>
    <div className={s.toolbar} role="group" aria-label={t('widgets.preview.sizes')}>
      {sizes.map(item => <Button key={item.id} disabled={!!target.capture} aria-pressed={preset === item.id} onClick={() => {
        setPreset(item.id);
        if (frame.current) { frame.current.style.width = item.width + 'px'; frame.current.style.height = item.height + 'px'; }
      }}>{t('widgets.preview.' + item.id)}</Button>)}
      <span>{size.width} × {size.height}</span>
    </div>
    <div className={s.stage} data-widget-capture={target.capture ? true : undefined}><div ref={frame} className={s.frame} style={{ width: DEFAULT_WIDGET_SIZE.width, height: DEFAULT_WIDGET_SIZE.height, ...(target.capture ? { resize: 'none' as const } : {}) }}>
      {project && draft && !failure && <EmbeddedWidget scope={target.scope} instanceId={instance.id} project={project} state={state}
        bridge={bridge} visible fillShape preview={{ projectId: target.projectId, version: draft.version, session }} onFailure={setFailure} onReady={() => setReady(true)} />}
    </div></div>
    {(error || failure) && <p className={s.error} role="alert">{error || failure}</p>}
    <footer className={s.footer}><Button onClick={() => openWidgetPreview(null)} disabled={busy}>{t('common.cancel')}</Button>
      <Button variant="primary" onClick={() => void apply()} busy={busy} disabled={!draft || loading || !!error || !!failure || !!target.capture}>{t('appearance.apply')}</Button></footer>
  </dialog>;
}
