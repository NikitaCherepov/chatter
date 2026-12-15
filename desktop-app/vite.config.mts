import { widgetSdkPlugin } from './widget-sdk-plugin.mts';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import * as path from 'path';
import { existsSync, readdirSync, readFileSync } from 'node:fs';

// A voice can use a different language from the UI. Bundle only its sample phrase.
const locales = path.join(import.meta.dirname, 'src/renderer/i18n/locales');
const previewTexts = Object.fromEntries(readdirSync(locales).map(language => {
  const file = path.join(locales, language, 'translation.json');
  return [language, existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).tts?.previewText : undefined];
}));

export default defineConfig({
  plugins: [react(), widgetSdkPlugin()],
  define: { __TTS_PREVIEW_TEXTS__: JSON.stringify(previewTexts) },
  root: 'src/renderer',
  envDir: '.',
  base: './',
  build: {
    outDir: '../../dist/renderer',
    emptyOutDir: true,
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src/renderer'),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    host: '127.0.0.1',
  },
});
