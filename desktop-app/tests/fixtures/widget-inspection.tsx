import React from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import translations from '../../src/renderer/i18n/locales/ru/translation.json';
import '../../src/renderer/global.scss';
import { captureWidgetPreview, openWidgetPreview } from '../../src/renderer/lib/widget-preview';
import { useWidgets } from '../../src/renderer/lib/widgets';
import { initializeTheme } from '../../src/renderer/lib/theme';
import { WidgetCaptureApp } from '../../src/renderer/WidgetCaptureApp';
import { widgetShellState } from '../../src/renderer/lib/widget-shell-state';
import { WidgetsHost } from '../../src/renderer/components/WidgetsHost';
import { WindowChoices } from '../../src/renderer/components/ChatWindowPicker';
import { usePaneWidgets } from '../../src/renderer/components/WidgetPane';
import { themeWidgetCatalog, useThemeWidgetLibrary } from '../../src/renderer/lib/theme-widget-slots';
import { DndContext } from '@dnd-kit/core';
import { NativeWidgetApp } from '../../src/renderer/NativeWidgetApp';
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
  const panes = usePaneWidgets(widgets.data);
  const { library, handle } = useThemeWidgetLibrary(widgets, 'owner-scope');
  React.useLayoutEffect(() => {
    (window as any).widgetCatalog = themeWidgetCatalog(panes.values());
    (window as any).widgetLibrary = library;
    return (window as any).electronAPI.onAppearanceAction(({ action }: any) => {
      if (action.type === 'widgetAction') void handle(action);
    });
  }, [panes, library, handle]);
  return <DndContext><WindowChoices.Provider value={{ widgets: panes, openIds: [] } as any}>
    <WidgetsHost bridge={bridge} />
  </WindowChoices.Provider></DndContext>;
}
createRoot(document.getElementById('root')!).render(location.search.includes('widgetCapture') ? <WidgetCaptureApp /> : location.search.includes('nativeWidget') ? <NativeWidgetApp /> : <QueryClientProvider client={new QueryClient()}><Fixture /></QueryClientProvider>);
