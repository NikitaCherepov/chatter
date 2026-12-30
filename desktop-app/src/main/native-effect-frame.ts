import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import type { BuildFailure } from 'esbuild';
import { appearanceEsbuild } from './appearance-esbuild';
import { EFFECT_MODULES, isLocalAppearanceImport, parseEffectProject, resolveAppearanceImport } from './appearance-project';
import { lockdown } from './interactive-document';

export const EFFECT_SCHEME = 'chatter-effect';
let runtime: string | undefined;

// Only the bundled renderer is served here. No theme data, Chatter preload or shell bridge.
const effectUrl = /^chatter-effect:\/\/(fx-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.invalid)\/(?:_library\/(three|motion|gsap|card)\.js)?$/;
export function isEffectUrl(url: string) { return effectUrl.test(url); }

export function effectDocument(url: string) {
  const match = effectUrl.exec(url);
  if (!match) return new Response(null, { status: 404 });
  const [, host, library] = match;
  if (library) {
    try {
      return new Response(readFileSync(join(__dirname, '../theme-libraries', library + '.js'), 'utf8'), {
        headers: { 'Content-Type': 'text/javascript', 'X-Content-Type-Options': 'nosniff' },
      });
    } catch { return new Response(null, { status: 404 }); }
  }
  runtime ??= readFileSync(join(__dirname, '../theme-libraries/native-effect.js'), 'utf8')
    .replace(/<\/script/gi, '<\\/script');
  const nonce = randomBytes(18).toString('base64');
  return new Response(`<!doctype html><meta charset="utf-8">
    <style>html,body,#root{margin:0;width:100%;height:100%;overflow:hidden;background:transparent}</style>
    <div id="root"></div><script nonce="${nonce}">${lockdown}\n${runtime}</script>`, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      // Local blob workers inherit this opaque frame's CSP, including default-src 'none' for connections.
      'Content-Security-Policy': `sandbox allow-scripts; default-src 'none'; script-src 'nonce-${nonce}' blob: chatter-effect://${host}/_library/; style-src 'unsafe-inline'; img-src data: blob:; worker-src blob:; base-uri 'none'; form-action 'none'`,
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), display-capture=(), autoplay=()',
    },
  });
}

export async function compileEffect(source: string, files?: Record<string, string>, widget = false) {
  const project = parseEffectProject(source, files, widget);
  try {
    const libraries = new Set<string>();
    const result = await appearanceEsbuild().build({
      bundle: true,
      // Never resolve imports against the user's filesystem or npm.
      entryPoints: [project.entry], outfile: 'effects.js',
      plugins: [{ name: 'effect-project', setup(builder) {
        builder.onResolve({ filter: /.*/ }, ({ path, kind, importer }) => {
          if (kind === 'entry-point') return { path: project.entry, namespace: 'effect' };
          if (kind === 'import-rule') return { errors: [{ text: 'Import CSS from a script instead of using @import.' }] };
          if (kind === 'url-token') {
            if (/^(?:#|data:)/i.test(path)) return { path, external: true };
            return { errors: [{ text: 'Effect CSS only supports fragment and data URLs. Use asset() in a component for project images.' }] };
          }
          if (kind === 'import-statement' && isLocalAppearanceImport(path)) {
            try { return { path: resolveAppearanceImport(project, importer, path), namespace: 'effect' }; }
            catch (error) { return { errors: [{ text: (error as Error).message }] }; }
          }
          if (kind !== 'import-statement' || !(EFFECT_MODULES as readonly string[]).includes(path))
            return { errors: [{ text: 'Allowed static imports: local modules, ' + EFFECT_MODULES.join(', ') + '.' }] };
          if (path !== '@chatter/ui' && path !== 'react') libraries.add(path);
          return { path, namespace: 'builtin' };
        });
        builder.onLoad({ filter: /.*/, namespace: 'effect' }, ({ path }) => ({
          contents: project.files[path],
          loader: path.split('.').pop() as 'ts' | 'tsx' | 'js' | 'jsx' | 'json' | 'css',
        }));
        builder.onLoad({ filter: /.*/, namespace: 'builtin' }, ({ path }) => ({
          contents: 'module.exports = ' + (path === '@chatter/ui' ? 'globalThis.__effectSdk'
            : path === 'react' ? 'globalThis.React' : 'globalThis.__effectLibraries[' + JSON.stringify(path) + ']'),
        }));
      } }],
      write: false, format: 'esm', platform: 'browser', metafile: true, logLevel: 'silent',
      jsx: 'transform', target: 'es2022',
    });
    const output = result.metafile.outputs['effects.js'];
    if (output.imports.length) throw Error('effects.tsx: Use static imports from project files or bundled modules.');
    const desktop = output.exports.includes('DesktopOverlay') || output.exports.includes('DesktopWallpaper');
    if (widget && !output.exports.some(name => ['SharedRuntime', 'Runtime', 'WindowOverlay', 'DesktopOverlay', 'DesktopWallpaper',
      'SettingsOverlay', 'Background', 'ContentOverlay', 'Foreground', 'default'].includes(name)))
      throw Error('effects.tsx: export SharedRuntime or a visual layer.');
    const shared = widget || desktop || output.exports.includes('SharedRuntime');
    const runtime = shared || output.exports.includes('Runtime');
    const layers = ['Background', 'ContentOverlay', 'Foreground', 'WindowOverlay', 'SettingsOverlay', 'DesktopOverlay', 'DesktopWallpaper'].filter(name =>
      output.exports.includes(name) || (name === 'Foreground' && output.exports.includes('default'))
        || (name === 'WindowOverlay' && runtime));
    if (!layers.length) throw Error('effects.tsx: export default function Effect(), Background, ContentOverlay, Foreground, WindowOverlay, SettingsOverlay, DesktopOverlay, DesktopWallpaper, Runtime or SharedRuntime.');
    const code = result.outputFiles.find(file => file.path.endsWith('.js'))!.text;
    const css = result.outputFiles.find(file => file.path.endsWith('.css'))?.text;
    // A standalone wallpaper never mounts the theme's UI exports. Avoid
    // evaluating its entire bundle in an empty, hidden controller frame.
    const wallpaper = output.exports.includes('DesktopWallpaper') ? {
      controller: output.exports.includes('SharedRuntime') || output.exports.includes('Runtime'),
      only: !widget && !output.exports.includes('WindowOverlay') &&
        layers.every(layer => layer === 'WindowOverlay' || layer === 'DesktopWallpaper'),
    } : undefined;
    return { code, css, layers, libraries: [...libraries], runtime, shared, desktop, wallpaper };
  } catch (error) {
    const diagnostic = (error as BuildFailure).errors?.[0];
    if (!diagnostic) throw error;
    const loc = diagnostic.location;
    const file = loc?.file.replace(/^effect:/, '') || project.entry;
    throw Error(`${file}:${loc?.line ?? 1}:${(loc?.column ?? 0) + 1} ${diagnostic.text}`);
  }
}
