import { createRequire } from 'node:module';

// Electron cannot spawn esbuild's binary inside app.asar. Both packages ship in asarUnpack.
export function appearanceEsbuild(): typeof import('esbuild') {
  const runtimeRequire = createRequire(__filename);
  const entry = runtimeRequire.resolve('esbuild').replace(/\.asar([\\/])/, '.asar.unpacked$1');
  return runtimeRequire(entry);
}
