import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { build, type BuildFailure } from 'esbuild';
import { EFFECT_MODULES, isLocalAppearanceImport, parseEffectProject, resolveAppearanceImport } from './appearance-project';
import { lockdown } from './interactive-document';

export const EFFECT_SCHEME = 'chatter-effect';
let runtime: string | undefined;

// Only the bundled renderer is served here. No theme data, Chatter preload or shell bridge.
export function effectDocument(url: string) {
  const library = /^chatter-effect:\/\/layer\/_library\/(three|motion|gsap)\.js$/.exec(url);
  if (library) {
    try {
      return new Response(readFileSync(join(__dirname, '../theme-libraries', library[1] + '.js'), 'utf8'), {
        headers: { 'Content-Type': 'text/javascript', 'X-Content-Type-Options': 'nosniff' },
      });
    } catch { return new Response(null, { status: 404 }); }
  }
  if (url !== EFFECT_SCHEME + '://layer/') return new Response(null, { status: 404 });
  runtime ??= readFileSync(join(__dirname, '../theme-libraries/native-effect.js'), 'utf8')
    .replace(/<\/script/gi, '<\\/script');
  const nonce = randomBytes(18).toString('base64');
  return new Response(`<!doctype html><meta charset="utf-8">
    <style>html,body,#root{margin:0;width:100%;height:100%;overflow:hidden;background:transparent}</style>
    <div id="root"></div><script nonce="${nonce}">${lockdown}\n${runtime}</script>`, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': `sandbox allow-scripts; default-src 'none'; script-src 'nonce-${nonce}' blob: chatter-effect://layer/_library/; style-src 'unsafe-inline'; img-src data: blob:; worker-src 'none'; base-uri 'none'; form-action 'none'`,
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), display-capture=(), autoplay=()',
    },
  });
}

export async function compileEffect(source: string, files?: Record<string, string>, widget = false) {
  const project = parseEffectProject(source, files);
  try {
    const libraries = new Set<string>();
    const result = await build({
      bundle: true,
      // Never resolve imports against the user's filesystem or npm.
      entryPoints: [project.entry],
      plugins: [{ name: 'effect-project', setup(builder) {
        builder.onResolve({ filter: /.*/ }, ({ path, kind, importer }) => {
          if (kind === 'entry-point') return { path: project.entry, namespace: 'effect' };
          if (kind === 'import-statement' && isLocalAppearanceImport(path)) {
            // A shared widget entry imports styles for its card. The DOM compiler
            // validates and scopes them, and the isolated controller has no UI.
            if (widget && path.endsWith('.css')) return { path, namespace: 'card-style' };
            try { return { path: resolveAppearanceImport(project, importer, path), namespace: 'effect' }; }
            catch (error) { return { errors: [{ text: (error as Error).message }] }; }
          }
          if (kind !== 'import-statement' || !(EFFECT_MODULES as readonly string[]).includes(path))
            return { errors: [{ text: 'Allowed static imports: local modules, ' + EFFECT_MODULES.join(', ') + '.' }] };
          if (path !== '@chatter/ui' && path !== 'react') libraries.add(path);
          return { path, namespace: 'builtin' };
        });
        builder.onLoad({ filter: /.*/, namespace: 'card-style' }, () => ({ contents: '', loader: 'empty' }));
        builder.onLoad({ filter: /.*/, namespace: 'effect' }, ({ path }) => ({
          contents: project.files[path],
          loader: path.split('.').pop() as 'ts' | 'tsx' | 'js' | 'jsx' | 'json',
        }));
        builder.onLoad({ filter: /.*/, namespace: 'builtin' }, ({ path }) => ({
          contents: 'module.exports = ' + (path === '@chatter/ui' ? 'globalThis.__effectSdk'
            : path === 'react' ? 'globalThis.React' : 'globalThis.__effectLibraries[' + JSON.stringify(path) + ']'),
        }));
      } }],
      write: false, format: 'esm', platform: 'browser', metafile: true, logLevel: 'silent',
      jsx: 'transform', target: 'es2022',
    });
    const output = Object.values(result.metafile.outputs)[0];
    if (output.imports.length) throw Error('effects.tsx: Use static imports from project files or bundled modules.');
    const desktop = output.exports.includes('DesktopOverlay');
    if (widget && !output.exports.some(name => ['SharedRuntime', 'Runtime', 'WindowOverlay', 'DesktopOverlay',
      'SettingsOverlay', 'Background', 'ContentOverlay', 'Foreground', 'default'].includes(name)))
      throw Error('effects.tsx: export SharedRuntime or a visual layer.');
    const shared = widget || desktop || output.exports.includes('SharedRuntime');
    const runtime = shared || output.exports.includes('Runtime');
    const layers = ['Background', 'ContentOverlay', 'Foreground', 'WindowOverlay', 'SettingsOverlay', 'DesktopOverlay'].filter(name =>
      output.exports.includes(name) || (name === 'Foreground' && output.exports.includes('default'))
        || (name === 'WindowOverlay' && runtime));
    if (!layers.length) throw Error('effects.tsx: export default function Effect(), Background, ContentOverlay, Foreground, WindowOverlay, SettingsOverlay, DesktopOverlay, Runtime or SharedRuntime.');
    return { code: result.outputFiles[0].text, layers, libraries: [...libraries], runtime, shared, desktop };
  } catch (error) {
    const diagnostic = (error as BuildFailure).errors?.[0];
    if (!diagnostic) throw error;
    const loc = diagnostic.location;
    const file = loc?.file.replace(/^effect:/, '') || project.entry;
    throw Error(`${file}:${loc?.line ?? 1}:${(loc?.column ?? 0) + 1} ${diagnostic.text}`);
  }
}
