import React from 'react';
import { createRoot } from 'react-dom/client';
import './global.scss';
import { initializeI18n } from './i18n';
import { initializeTheme } from './lib/theme';

async function loadView(query: URLSearchParams) {
  if (query.has('themeInspection')) {
    const { themeInspection } = await import('./ThemeInspection');
    return themeInspection();
  }
  if (query.has('widgetCapture')) {
    const { WidgetCaptureApp } = await import('./WidgetCaptureApp');
    return <WidgetCaptureApp />;
  }
  if (query.has('nativeWidget')) {
    const { NativeWidgetApp } = await import('./NativeWidgetApp');
    return <NativeWidgetApp />;
  }

  const isToolWindow = query.has('toolWindow');
  const [View, { QueryProvider }, { MotionConfig }, { TextContextMenu }] = await Promise.all([
    isToolWindow ? import('./ToolWindowApp').then(m => m.ToolWindowApp) : import('./App').then(m => m.App),
    import('./lib/QueryProvider'),
    import('framer-motion'),
    import('./components/TextContextMenu'),
  ]);
  if (!isToolWindow) {
    const [speech, dictation] = await Promise.all([import('./lib/tts'), import('./lib/speechRecognition')]);
    speech.initializeSpeechWarmupSync();
    dictation.initializeDictationWarmupSync();
  }
  return (
    <QueryProvider>
      <MotionConfig reducedMotion="user">
        <TextContextMenu><View /></TextContextMenu>
      </MotionConfig>
    </QueryProvider>
  );
}

async function bootstrap() {
  initializeTheme();
  const root = document.getElementById('root');
  if (!root) return;
  const query = new URLSearchParams(window.location.search);
  const [view] = await Promise.all([loadView(query), initializeI18n()]);
  createRoot(root).render(view);
}

void bootstrap();
