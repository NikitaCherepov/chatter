import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { NativeEffectLayer } from './NativeEffectLayer';
import { widgetEffectProfile, overlayOnly } from '../../main/widget-effects';
import { EmbeddedWidget } from './EmbeddedWidget';
import { WidgetWorkspaceContext } from '../lib/widget-workspace-context';
import { useWidgets } from '../lib/widgets';
import { localWidgetSpeechSource } from '../lib/native-widget-speech';
import { widgetPalette, widgetShellState } from '../lib/widget-shell-state';
import { THEME_CHANGE_EVENT } from '../lib/theme';
import { getWidgetPreview, openWidgetPreview, readWidgetPreview, subscribeWidgetPreview, widgetApplied, type WidgetPreviewTarget } from '../lib/widget-preview';
import { WIDGET_PRESETS, DEFAULT_WIDGET_SIZE } from '../../main/widget-shape';
import type { WidgetDraftPreview } from '../../main/widgets';
import { Button } from './UiPrimitives';
import s from './WidgetPreview.module.scss';

const sizes = WIDGET_PRESETS;
export function WidgetPreviewController() {
  const target = useSyncExternalStore(subscribeWidgetPreview, getWidgetPreview);
  const widgets = useWidgets(false);
  useEffect(() => window.electronAPI.onWidgetPreviewOpen?.(next => {
    if (next.scope === widgets.scope) openWidgetPreview(next);
  }), [widgets.scope]);
  useEffect(() => {
    if (target && target.scope !== widgets.scope) openWidgetPreview(null);
  }, [target, widgets.scope]);
  return target && target.scope === widgets.scope ? <WidgetPreview key={target.scope + ':' + target.projectId} target={target} /> : null;
}
function WidgetPreview({ target }: { target: WidgetPreviewTarget }) {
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
  useEffect(() => { setFailure(''); }, [draft?.version]);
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
      setPalette(widgetPalette());
    };
    read(); window.addEventListener(THEME_CHANGE_EVENT, read);
    return () => window.removeEventListener(THEME_CHANGE_EVENT, read);
  }, []);
  const instance = useMemo(() => ({ id: 'preview-' + session, projectId: target.projectId, placement, sizing: 'fixed' as const, shape: selected.shape }), [session, target.projectId, selected.shape]);
  const state = useMemo(() => widgetShellState(target.scope, instance, size, palette, bridge?.state), [target.scope, instance, size, palette, bridge?.state]);
  const project = useMemo(() => draft?.profile.shell && ({ entry: draft.profile.shell.entry, files: draft.profile.shell.files, assets: draft.profile.shell.assets }), [draft?.version]);
  const effect = draft && widgetEffectProfile(draft.profile);
  const widget = useMemo(() => ({ scope: target.scope, instanceId: instance.id, preview: true as const, onFailure: setFailure }),
    [target.scope, instance.id]);
  async function apply() {
    if (!draft || loading || error || failure || busy) return;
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
      {sizes.map(item => <Button key={item.id} aria-pressed={preset === item.id} onClick={() => {
        setPreset(item.id);
        if (frame.current) { frame.current.style.width = item.width + 'px'; frame.current.style.height = item.height + 'px'; }
      }}>{t('widgets.preview.' + item.id)}</Button>)}
      <span>{size.width} × {size.height}</span>
    </div>
    <div className={s.stage}><div ref={frame} className={s.frame} style={{ width: DEFAULT_WIDGET_SIZE.width, height: DEFAULT_WIDGET_SIZE.height }}>
      {project && draft && !failure && !overlayOnly(draft.profile) && <EmbeddedWidget scope={target.scope} instanceId={instance.id} project={project} state={state}
        bridge={bridge} speechSource={localWidgetSpeechSource} visible fillShape preview={{ projectId: target.projectId, version: draft.version, session }} onFailure={setFailure} />}
      {effect && !failure && <NativeEffectLayer widget={widget} overlay="WindowOverlay"
        profile={effect} mode={state.dark ? 'dark' : 'light'} />}
    </div></div>
    {(error || failure) && <p className={s.error} role="alert">{error || failure}</p>}
    <footer className={s.footer}><Button onClick={() => openWidgetPreview(null)} disabled={busy}>{t('common.cancel')}</Button>
      <Button variant="primary" onClick={() => void apply()} busy={busy} disabled={!draft || loading || !!error || !!failure}>{t('appearance.apply')}</Button></footer>
  </dialog>;
}
