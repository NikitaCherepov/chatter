import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { build, type BuildFailure } from 'esbuild';
import { APPEARANCE_README_MAX_BYTES } from './appearance-schema';
import { lockdown } from './interactive-document';

export const EFFECT_SCHEME = 'chatter-effect';
let runtime: string | undefined;

// Only the bundled renderer is served here. No theme data, Chatter preload or shell bridge.
export function effectDocument(url: string) {
  if (url !== EFFECT_SCHEME + '://layer/') return new Response(null, { status: 404 });
  runtime ??= readFileSync(join(__dirname, '../theme-libraries/native-effect.js'), 'utf8')
    .replace(/<\/script/gi, '<\\/script');
  const nonce = randomBytes(18).toString('base64');
  return new Response(`<!doctype html><meta charset="utf-8">
    <style>html,body,#root{margin:0;width:100%;height:100%;overflow:hidden;background:transparent}</style>
    <div id="root"></div><script nonce="${nonce}">${lockdown}\n${runtime}</script>`, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': `sandbox allow-scripts; default-src 'none'; script-src 'nonce-${nonce}' blob:; style-src 'unsafe-inline'; img-src data: blob:; worker-src 'none'; base-uri 'none'; form-action 'none'`,
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), display-capture=(), autoplay=()',
    },
  });
}

export async function compileEffect(source: string) {
  if (typeof source !== 'string' || Buffer.byteLength(source) > APPEARANCE_README_MAX_BYTES)
    throw Error('Invalid effects.tsx');
  try {
    const result = await build({
      stdin: { contents: source, sourcefile: 'effects.tsx', loader: 'tsx' },
      write: false, format: 'esm', platform: 'browser', metafile: true, logLevel: 'silent',
      jsx: 'transform', target: 'es2022',
    });
    const output = Object.values(result.metafile.outputs)[0];
    if (output.imports.length) throw Error('effects.tsx: React and hooks are provided globally. Remove imports.');
    const layers = ['Background', 'Foreground'].filter(name =>
      output.exports.includes(name) || (name === 'Foreground' && output.exports.includes('default')));
    if (!layers.length) throw Error('effects.tsx: export default function Effect(), Background or Foreground.');
    return { code: result.outputFiles[0].text, layers };
  } catch (error) {
    const diagnostic = (error as BuildFailure).errors?.[0];
    if (!diagnostic) throw error;
    const loc = diagnostic.location;
    throw Error(`effects.tsx:${loc?.line ?? 1}:${(loc?.column ?? 0) + 1} ${diagnostic.text}`);
  }
}
