import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { overlayOnly } from '../main/widget-effects';
import { WidgetPreviewContent } from './components/WidgetPreviewContent';
import type { WidgetCaptureState } from '../main/widget-capture';
import type { ThemeRequestContext } from '../main/theme-ai-types';
import type { WidgetWorkspace } from './lib/widget-workspace';

/** The installed DOM renderer and SDK, filling a private window's whole viewport. */
export function WidgetCaptureApp() {
  const [capture, setCapture] = useState<WidgetCaptureState>();
  const [cardReady, setCardReady] = useState(false);
  const [effectReady, setEffectReady] = useState(false);
  const progress = useRef(new Map<string, ThemeRequestContext['onProgress']>());
  useEffect(() => {
    let live = true;
    const reload = () => void window.electronAPI.widgetCaptureState().then(value => { if (live) setCapture(value); });
    const close = window.electronAPI.onWidgetCaptureState(reload);
    const stopProgress = window.electronAPI.onWidgetCaptureProgress(value => progress.current.get(value.requestId)?.(value.event));
    reload();
    return () => { live = false; close(); stopProgress(); };
  }, []);
  const state = useMemo(() => capture && ({ ...capture.state, widget: { ...capture.state.widget!,
    layout: { placement: capture.preset.id === 'workspace' ? 'workspace' as const : 'floating' as const, width: capture.preset.width, height: capture.preset.height, shape: capture.preset.shape, sizing: 'fixed' as const },
  } }), [capture]);
  const bridge = useMemo<WidgetWorkspace | undefined>(() => state && ({ state,
    onAction: action => { void window.electronAPI.widgetCaptureAction(action); },
    onRequest: async (request, context) => {
      const cancel = () => { void window.electronAPI.widgetCaptureCancelRequest(request.requestId); };
      context.signal.addEventListener('abort', cancel, { once: true });
      progress.current.set(request.requestId, context.onProgress);
      try { return await window.electronAPI.widgetCaptureRequest(request); }
      finally { context.signal.removeEventListener('abort', cancel); progress.current.delete(request.requestId); }
    },
  }), [state]);
  const profile = useMemo(() => capture?.profile, [capture?.version]);
  const card = profile && !overlayOnly(profile);
  const ready = (!card || cardReady) && effectReady;
  const sequence = useRef(0);
  sequence.current = capture?.sequence ?? 0;
  const mounted = useRef(new Set<string>());
  const widget = useMemo(() => capture && ({
    scope: capture.scope, instanceId: 'preview-' + capture.id, preview: true as const,
    request: (action: string, payload?: Record<string, unknown>) =>
      window.electronAPI.widgetCaptureRequest({ method: 'widget-effect', action, url: payload?.url }),
    onReady: (layer: string, layers: string[]) => {
      mounted.current.add(layer);
      // Settings mount only after a click. A card has no separate message viewport.
      if (layers.every(name => mounted.current.has(name) || name === 'SettingsOverlay' || name === 'DesktopWallpaper' ||
        (card && name !== 'WindowOverlay' && name !== 'DesktopOverlay'))) setEffectReady(true);
    },
    onFailure: (message: string) => { void window.electronAPI.widgetCaptureReady(sequence.current, message); },
  }), [capture?.id]);
  useLayoutEffect(() => {
    if (!state) return;
    document.documentElement.dataset.theme = state.dark ? 'dark' : 'light';
    document.documentElement.style.colorScheme = state.dark ? 'dark' : 'light';
    document.documentElement.lang = state.locale;
    for (const [key, value] of Object.entries(state.widget!.palette)) document.documentElement.style.setProperty(key, value);
    document.documentElement.style.height = '100%';
    document.body.style.cssText = 'margin:0;width:100%;height:100%;overflow:hidden;background:transparent';
    document.getElementById('root')!.style.cssText = 'width:100%;height:100%;overflow:hidden';
  }, [state]);
  useEffect(() => {
    if (!capture || !ready) return;
    let live = true;
    void (async () => {
      const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
      await Promise.race([document.fonts.ready, pause(1000)]);
      const images = [...(document.querySelector('[data-embedded-widget]')?.shadowRoot?.querySelectorAll('img') ?? [])];
      await Promise.race([Promise.all(images.map(image => image.decode().catch(() => {}))), pause(1000)]);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      if (live) await window.electronAPI.widgetCaptureReady(capture.sequence);
    })();
    return () => { live = false; };
  }, [capture?.sequence, ready]);
  return capture && state && profile?.shell && widget ? <WidgetPreviewContent
    widget={widget} profile={profile} scope={capture.scope} instanceId={state.widget!.instanceId}
    state={state} bridge={bridge} onReady={() => setCardReady(true)} onFailure={widget.onFailure} /> : null;
}
