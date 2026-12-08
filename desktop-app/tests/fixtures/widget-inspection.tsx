import React from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import translations from '../../src/renderer/i18n/locales/ru/translation.json';
import '../../src/renderer/global.scss';
import { WidgetPreviewController } from '../../src/renderer/components/WidgetPreview';
import { captureWidgetPreview, openWidgetPreview } from '../../src/renderer/lib/widget-preview';
import { useWidgets } from '../../src/renderer/lib/widgets';
import { initializeTheme } from '../../src/renderer/lib/theme';
import { WidgetCaptureApp } from '../../src/renderer/WidgetCaptureApp';
import { WidgetCaptureController } from '../../src/renderer/components/WidgetCaptureController';
import { WidgetWorkspaceContext } from '../../src/renderer/lib/widget-workspace-context';
import { widgetShellState } from '../../src/renderer/lib/widget-shell-state';
initializeTheme();
await i18next.use(initReactI18next).init({ lng: 'ru', resources: { ru: { translation: translations } } });
function Fixture() {
  const widgets = useWidgets(false);
  const bridge = React.useMemo(() => ({
    state: widgetShellState(widgets.scope, { id: 'owner', projectId: 'clock', placement: 'floating' }, { width: 320, height: 240 }, {}),
    onAction: () => {}, onRequest: async (request: any) => { (window as any).qa.calls.push(request); return { sample: 42 }; },
  }), [widgets.scope]);
  React.useEffect(() => {
    (window as any).qa = { scope: widgets.scope, calls: [],
      capture: (preset = 'all', signal?: AbortSignal) => captureWidgetPreview({ projectId: 'clock', scope: widgets.scope }, preset, 0, () => true, signal),
      open: () => openWidgetPreview({ projectId: 'clock', scope: widgets.scope }),
      close: () => openWidgetPreview(null),
    };
  }, [widgets.scope]);
  return <WidgetWorkspaceContext.Provider value={bridge}><WidgetPreviewController /><WidgetCaptureController /></WidgetWorkspaceContext.Provider>;
}
createRoot(document.getElementById('root')!).render(location.search.includes('widgetCapture') ? <WidgetCaptureApp /> : <QueryClientProvider client={new QueryClient()}><Fixture /></QueryClientProvider>);
