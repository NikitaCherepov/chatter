import { type PointerEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { NativeWidgetSpeechContext, NativeWidgetSpeechUpdate, NativeWidgetState } from '../main/native-widget-windows';
import type { WidgetInstance, WidgetSnapshot } from '../main/widgets';
import { EmbeddedWidget } from './components/EmbeddedWidget';
import { WidgetUpdateButton } from './components/WidgetUpdateButton';
import { createNativeWidgetSpeechFeed, type WidgetSpeechSource } from './lib/appearance-speech';
import { widgetFont, widgetShellState } from './lib/widget-shell-state';
import { THEME_CHANGE_EVENT } from './lib/theme';
import { receiveNativeWidgetResource } from './lib/api';
import s from './NativeWidgetApp.module.scss';
import { widgetPlacementOptions } from '../main/widget-placements';
import { WIDGET_SHAPES, resolveWidgetShapeSize } from '../main/widget-shape';

export function NativeWidgetApp() {
  const [state, setState] = useState<NativeWidgetState | null>(null);
  const [speech, setSpeech] = useState<NativeWidgetSpeechUpdate | undefined>(undefined);
  const speechFeed = useMemo(createNativeWidgetSpeechFeed, []);
  const [resizing, setResizing] = useState(false);
  const [retryFailed, setRetryFailed] = useState(false);
  const retry = async () => {
    try {
      await window.electronAPI.rendererRecoveryEnable();
      setState(current => current && { ...current, safeMode: false });
    } catch { setRetryFailed(true); }
  };
  const scope = state?.scope;
  const grouped = state?.placement === 'tray' && state.instances.length > 1;
  const speechSource = useMemo(() => scope ? speechFeed.source(scope) : undefined, [speechFeed, scope]);
  const { t } = useTranslation();
  const openPlacementMenu = (id: string) => void window.electronAPI.chooseNativeWidgetPlacement(id, Object.fromEntries([
    ['placement', t('widgets.placement')],
    ['close', t(state?.placement === 'taskbar' ? 'widgets.minimize' : 'common.close')],
    ['remove', t('widgets.remove')],
    ...WIDGET_SHAPES.map(key => [key, t('widgets.shapes.' + key)]),
    ...widgetPlacementOptions(window.electronAPI.platform).map(key => [key, t('widgets.place.' + key)]),
  ]));
  useEffect(() => {
    let current = true, sequence = 0;
    const receiveSpeech = (update: NativeWidgetSpeechUpdate | undefined) => {
      if (!current || !update || !speechFeed.receive(update)) return;
      setSpeech(previous => {
        const old = previous?.value, next = update.value;
        return previous?.scope === update.scope && old?.chatId === next?.chatId && old?.viewId === next?.viewId
          && old?.speech.status === next?.speech.status && old?.speech.messageId === next?.speech.messageId
          && old?.dice?.enabled === next?.dice?.enabled && old?.dice?.mode === next?.dice?.mode
          && old?.dice?.value === next?.dice?.value && old?.dice?.status === next?.dice?.status ? previous : update;
      });
    };
    const reload = () => {
      const version = ++sequence;
      void window.electronAPI.nativeWidgetState().then(next => {
        if (!current || version !== sequence) return;
        receiveSpeech(next?.speech);
        setState(previous => {
          if (!next || previous?.scope !== next.scope) return next;
          const profiles = next.profiles.map(profile =>
            previous.profiles.find(item => item.id === profile.id && item.revision === profile.revision) ?? profile);
          return { ...next, profiles };
        });
      }).catch(() => {});
    };
    const unsubscribe = window.electronAPI.onNativeWidgetStateChanged(reload);
    const unsubscribeResource = window.electronAPI.onNativeWidgetResource(receiveNativeWidgetResource);
    const unsubscribeSpeech = window.electronAPI.onNativeWidgetSpeech?.(receiveSpeech);
    reload();
    return () => { current = false; unsubscribe(); unsubscribeResource(); unsubscribeSpeech?.(); };
  }, [speechFeed]);
  useLayoutEffect(() => {
    document.documentElement.setAttribute('data-native-widget', '');
    return () => document.documentElement.removeAttribute('data-native-widget');
  }, []);
  if (!state) return null;
  return (
    <main className={s.window} data-placement={state.placement} data-grouped={grouped || undefined} data-resizing={resizing || undefined}>
      <div className={s.widgets}>
        <div className={s.list}>
          {state.instances.map(instance => {
            const profile = state.profiles.find(item => item.id === instance.projectId);
            const pending = state.projects?.some(project => project.id === instance.projectId && project.pending);
            return profile?.shell && <div key={instance.id} className={s.item} aria-label={instance.name} data-widget-update={pending || undefined}
              style={grouped ? { height: resolveWidgetShapeSize(instance, instance.shape).height } : undefined}
              tabIndex={0}
              onContextMenu={event => {
                if (event.defaultPrevented) return;
                event.preventDefault();
                openPlacementMenu(instance.id);
              }}
              onKeyDown={event => {
                if (event.defaultPrevented || !(event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) return;
                event.preventDefault();
                openPlacementMenu(instance.id);
              }}>
              {state.safeMode ? <div className={s.recovery} role="alert">
                <span>{t(retryFailed ? 'rendererRecovery.restoreError' : 'widgets.stopped')}</span>
                <button type="button" onClick={retry}>{t('widgets.restart')}</button>
              </div> : <NativeWidget instance={instance} profile={profile} scope={state.scope}
                speech={speech?.scope === state.scope ? speech.value : null} speechSource={speechSource} />}
              {state.placement !== 'tray' && <MoveWidget nativeDrag={!state.supportsWindowMove || typeof window.electronAPI.moveNativeWidget !== 'function'} />}
              {pending && state.placement !== 'tray' && <WidgetUpdateButton className={s.update} onClick={() => void window.electronAPI.reviewNativeWidgetUpdate(instance.id)} />}
              {state.placement === 'tray' && <div className={s.controls}>
                <PlacementButton onClick={() => openPlacementMenu(instance.id)} />
                {pending && <WidgetUpdateButton onClick={() => void window.electronAPI.reviewNativeWidgetUpdate(instance.id)} />}
                {instance.id === state.instances[0].id && <button className={s.close} type="button"
                  aria-label={t('common.close')}
                  onClick={() => void window.electronAPI.closeNativeWidget().catch(() => {})}>
                  ×
                </button>}
              </div>}
            </div>;
          })}
        </div>
      </div>
      {state.placement !== 'tray' && <ResizeWidget onGesture={setResizing} />}
    </main>
  );
}

function MoveWidget({ nativeDrag }: { nativeDrag: boolean }) {
  const { t } = useTranslation();
  const drag = useRef<{ pointerX: number; pointerY: number; x: number; y: number }>(undefined);
  const [moving, setMoving] = useState(false);
  const end = () => {
    drag.current = undefined;
    setMoving(false);
  };
  const move = (event: PointerEvent<HTMLSpanElement>) => {
    const start = drag.current;
    if (!start) return;
    void window.electronAPI.moveNativeWidget({
      x: start.x + event.screenX - start.pointerX,
      y: start.y + event.screenY - start.pointerY,
    }).catch(() => {});
  };
  return <span className={s.drag} title={t('widgets.drag')} data-moving={moving || undefined} data-native-drag={nativeDrag || undefined} aria-hidden="true"
    onPointerDown={event => {
      if (nativeDrag || event.button !== 0) return;
      event.preventDefault();
      drag.current = { pointerX: event.screenX, pointerY: event.screenY, x: window.screenX, y: window.screenY };
      event.currentTarget.setPointerCapture(event.pointerId);
      setMoving(true);
    }}
    onPointerMove={move}
    onPointerUp={event => { move(event); end(); }}
    onPointerCancel={end}
    onLostPointerCapture={end}
  />;
}

function PlacementButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation();
  const label = t('widgets.shape');
  return <button type="button" className={s.return} title={label} aria-label={label} aria-haspopup="menu"
    onClick={onClick}>
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <rect x="2.5" y="4" width="12" height="7" rx="1.5"/><rect x="16.5" y="4" width="5" height="15" rx="1.5"/>
      <rect x="6.5" y="13" width="8" height="7" rx="1.5"/>
    </svg>
  </button>;
}

function NativeWidget({ instance, profile, scope, speech, speechSource }: {
  instance: WidgetInstance;
  profile: WidgetSnapshot['profiles'][number];
  scope: string;
  speech: NativeWidgetSpeechContext | null;
  speechSource?: WidgetSpeechSource;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: instance.width, height: instance.height });
  const [palette, setPalette] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');
  const { t } = useTranslation();
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize(previous => previous.width === width && previous.height === height ? previous : { width, height });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const read = () => {
      const css = getComputedStyle(document.documentElement);
      const keys = ['--bg-primary','--bg-secondary','--bg-input','--bg-modal-hover','--text-primary',
        '--text-secondary','--text-muted','--border-light','--border-input','--border-medium','--error',
        '--accent','--accent-icon','--accent-contrast','--appearance-radius','--appearance-ui-scale','--appearance-density'];
      setPalette({ ...Object.fromEntries(keys.map(key => [key, css.getPropertyValue(key)])), '--font-ui': widgetFont() });
    };
    read();
    window.addEventListener(THEME_CHANGE_EVENT, read);
    return () => window.removeEventListener(THEME_CHANGE_EVENT, read);
  }, []);
  useEffect(() => setFailure(''), [profile.revision]);
  const state = useMemo(() => {
    const base = widgetShellState(scope, instance, size, palette);
    return speech ? { ...base, activeChatId: speech.chatId,
      conversation: { chatId: speech.chatId, viewId: speech.viewId }, speech: { ...speech.speech, canControl: false },
      dice: speech.dice ? { ...speech.dice, canControl: false } : undefined } : base;
  }, [scope, instance, size, palette, speech]);
  const project = useMemo(() => {
    const { entry, files, assets } = profile.shell!;
    return { entry, files, assets };
  }, [profile.id, profile.revision]);
  return (
    <section ref={ref} className={s.widget}>
      {failure
        ? <div className={s.recovery} role="alert">
            <span>{failure}</span>
            <button type="button" onClick={() => setFailure('')}>{t('widgets.restart')}</button>
          </div>
        : <EmbeddedWidget scope={scope} instanceId={instance.id} project={project} state={state} speechSource={speechSource}
            visible fillShape onFailure={setFailure} />}
    </section>
  );
}

const RESIZE_EDGES = ['n', 'e', 's', 'w', 'se'] as const;
type ResizeEdge = typeof RESIZE_EDGES[number];

function ResizeWidget({ onGesture }: { onGesture: (active: boolean) => void }) {
  const { t } = useTranslation();
  const drag = useRef<{ x: number; y: number; width: number; height: number; edge: ResizeEdge; dx: number; dy: number }>(undefined);
  const label = t('widgets.resizeNative');
  const send = (width: number, height: number, edge: ResizeEdge) =>
    void window.electronAPI.resizeNativeWidget({ width, height, edge }).catch(() => {});
  const reset = () => void window.electronAPI.resetNativeWidgetSize().catch(() => {});
  const end = () => {
    drag.current = undefined;
    onGesture(false);
  };
  const move = (event: PointerEvent<HTMLButtonElement>) => {
    const start = drag.current;
    if (!start) return;
    const dx = event.screenX - start.x, dy = event.screenY - start.y;
    const horizontal = start.edge === 'w' ? -dx : start.edge === 'e' || start.edge === 'se' ? dx : 0;
    const vertical = start.edge === 'n' ? -dy : start.edge === 's' || start.edge === 'se' ? dy : 0;
    if (horizontal === start.dx && vertical === start.dy) return;
    start.dx = horizontal;
    start.dy = vertical;
    send(start.width + horizontal, start.height + vertical, start.edge);
  };
  return <>{RESIZE_EDGES.map(edge => <button key={edge} type="button" className={s.resize}
    data-resize-edge={edge} title={edge === 'se' ? label : undefined}
    aria-label={edge === 'se' ? label : undefined} aria-hidden={edge !== 'se' || undefined}
    tabIndex={edge === 'se' ? 0 : -1}
    onDoubleClick={reset}
    onPointerDown={event => {
      if (event.button !== 0) return;
      event.preventDefault();
      // Screen coordinates and BrowserWindow bounds use DIP. innerWidth/Height change with page zoom.
      drag.current = { x: event.screenX, y: event.screenY, width: window.outerWidth, height: window.outerHeight, edge, dx: 0, dy: 0 };
      event.currentTarget.setPointerCapture(event.pointerId);
      onGesture(true);
    }}
    onPointerMove={move}
    onPointerUp={event => { move(event); end(); }}
    onLostPointerCapture={end}
    onKeyDown={event => {
      if (event.key === 'Enter') { event.preventDefault(); reset(); return; }
      const offsets: Record<string, [number, number]> = {
        ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16],
      };
      const direction = offsets[event.key];
      if (!direction) return;
      event.preventDefault();
      send(window.outerWidth + direction[0], window.outerHeight + direction[1], 'se');
    }}
  >{edge === 'se' ? '⌟' : ''}</button>)}</>;
}
