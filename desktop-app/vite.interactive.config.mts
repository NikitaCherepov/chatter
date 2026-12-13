import { defineConfig } from 'vite';
import * as path from 'node:path';

// Compiler and React ship locally. Extra packages are prepared by main before rendering.
export default defineConfig({
  build: {
    outDir: 'dist/interactive', emptyOutDir: true, minify: true,
    lib: { entry: path.resolve(import.meta.dirname, 'src/interactive/runtime.tsx'), name: 'ChatterInteractive', formats: ['iife'], fileName: () => 'runtime.js' },
    rolldownOptions: { output: { codeSplitting: false } },
  },
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
});
