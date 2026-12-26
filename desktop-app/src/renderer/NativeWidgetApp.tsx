import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { DesktopWidgets } from './components/DesktopWidgets';
import { MoveWidget, PlacementButton, ResizeWidget, useWidgetPlacementMenu } from './components/WidgetWindowControls';
import { useTranslation } from 'react-i18next';
import type { NativeWidgetSpeechUpdate, NativeWidgetState } from '../main/native-widget-windows';
import { WindowWidgetContent } from './components/WindowWidgetContent';
import { WidgetUpdateButton } from './components/WidgetUpdateButton';
import { createNativeWidgetSpeechFeed } from './lib/appearance-speech';
import { receiveNativeWidgetResource } from './lib/api';
import s from './NativeWidgetApp.module.scss';
import { resolveWidgetShapeSize } from '../main/widget-shape';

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
  const openPlacementMenu = useWidgetPlacementMenu(state?.placement === 'taskbar');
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
  const recovery = state.safeMode && <div className={s.recovery} role="alert">
    <span>{t(retryFailed ? 'rendererRecovery.restoreError' : 'widgets.stopped')}</span>
    <button type="button" onClick={retry}>{t('widgets.restart')}</button>
  </div>;
  if (state.surface) return <DesktopWidgets native={state} standalone={{
    speech: speech?.scope === state.scope ? speech.value : null, speechSource, recovery: recovery || undefined,
  }} />;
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
              {recovery || <WindowWidgetContent instance={instance} profile={profile} scope={state.scope}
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
