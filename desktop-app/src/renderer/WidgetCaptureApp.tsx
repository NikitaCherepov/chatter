import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { EmbeddedWidget } from './components/EmbeddedWidget';
import type { WidgetCaptureState } from '../main/widget-capture';
import type { ThemeRequestContext } from '../main/theme-ai-types';
import type { WidgetWorkspace } from './lib/widget-workspace';

/** The installed DOM renderer and SDK, filling a private window's whole viewport. */
export function WidgetCaptureApp() {
  const [capture, setCapture] = useState<WidgetCaptureState>();
  const [ready, setReady] = useState(false);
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
    layout: { placement: 'floating' as const, width: capture.preset.width, height: capture.preset.height, shape: capture.preset.shape, sizing: 'fixed' as const },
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
  const project = useMemo(() => capture?.project, [capture?.version]);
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
  return capture && state && project ? <EmbeddedWidget scope={capture.scope} instanceId={state.widget!.instanceId}
    project={project} state={state} bridge={bridge} visible fillShape onReady={() => setReady(true)}
    onFailure={error => { void window.electronAPI.widgetCaptureReady(capture.sequence, error); }} /> : null;
}
