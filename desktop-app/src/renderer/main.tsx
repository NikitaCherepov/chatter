import React from 'react';
import { MotionConfig } from 'framer-motion';
import { createRoot } from 'react-dom/client';
import './global.scss';
import { App } from './App';
import { ToolWindowApp } from './ToolWindowApp';
import { initializeI18n } from './i18n';
import { initializeTheme } from './lib/theme';
import { initializeSpeechWarmupSync } from './lib/tts';
import { initializeDictationWarmupSync } from './lib/speechRecognition';
import { QueryProvider } from './lib/QueryProvider';
import { TextContextMenu } from './components/TextContextMenu';

async function bootstrap() {
  initializeTheme();
  await initializeI18n();

  const rootEl = document.getElementById('root');
  if (rootEl) {
    const root = createRoot(rootEl);
    const query = new URLSearchParams(window.location.search);
    if (query.has('widgetCapture')) {
      const { WidgetCaptureApp } = await import('./WidgetCaptureApp');
      root.render(<WidgetCaptureApp />);
      return;
    }
    if (query.has('nativeWidget')) {
      const { NativeWidgetApp } = await import('./NativeWidgetApp');
      root.render(<NativeWidgetApp />);
      return;
    }
    const isToolWindow = query.has('toolWindow');
    if (!isToolWindow) {
      initializeSpeechWarmupSync();
      initializeDictationWarmupSync();
    }
    root.render(
      <QueryProvider>
        <MotionConfig reducedMotion="user">
          {isToolWindow ? <ToolWindowApp /> : <App />}
          <TextContextMenu />
        </MotionConfig>
      </QueryProvider>,
    );
  }
}

void bootstrap();
