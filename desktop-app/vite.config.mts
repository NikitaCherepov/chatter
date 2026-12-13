import { widgetSdkPlugin } from './widget-sdk-plugin.mts';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import * as path from 'path';

export default defineConfig({
  plugins: [react(), widgetSdkPlugin()],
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
    host: '127.0.0.1',
  },
});
