// Canonical virtual appearance project. Synced by scripts/sync-appearance.mjs.
import type * as TypeScript from 'typescript';
import { invalid as invalidField, MAX_DIAGNOSTICS } from './appearance-fields.js';

export type AppearanceProject = { entry: string; files: Record<string, string>; assets?: Record<string,string> };
export const APPEARANCE_ASSET_LIMITS = { files:128, fileBytes:32*1024*1024, totalBytes:64*1024*1024, archiveBytes:96*1024*1024 } as const;
export const VIDEO_WALLPAPER_BYTES = 1024 ** 3;
export const THEME_ARCHIVE_BYTES = 256 * 1024 ** 2;
export function isWallpaperVideoPath(name: string) {
  return /^assets\/(?:[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\/)*[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.(mp4|webm)$/.test(name);
}
export const APPEARANCE_ASSET_MIME: Record<string,string> = {
  png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',gif:'image/gif',
  mp3:'audio/mpeg',wav:'audio/wav',ogg:'audio/ogg',m4a:'audio/mp4',flac:'audio/flac',
  glb:'model/gltf-binary',hdr:'application/octet-stream',ttf:'font/ttf',woff:'font/woff',woff2:'font/woff2',
};
export function isAppearanceAssetPath(value:unknown):boolean {
  return typeof value==='string' && value.length<=180 && value.startsWith('assets/')
    && value.split('/').every(part=>/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(part))
    && Object.prototype.hasOwnProperty.call(APPEARANCE_ASSET_MIME,value.split('.').at(-1)!);
}
export function isAppearanceAssetURL(value:unknown):value is string {
  return typeof value==='string' && /^chatter-theme:\/\/[a-f0-9]{24}\/[a-f0-9]{64}\.[a-z0-9]+$/.test(value)
    && Object.prototype.hasOwnProperty.call(APPEARANCE_ASSET_MIME,value.split('.').at(-1)!);
}
export type AppearanceCodeDiagnostic = {
  file: string;
  line: number;
  column: number;
  message: string;
};
export const APPEARANCE_PROJECT_LIMITS = { files: 256, sourceLength: 1_500_000 } as const;
export const APPEARANCE_PROJECT_MODULES = ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-markdown', 'remark-gfm', '@chatter/ui',
  'three','@react-three/fiber','@react-three/drei','framer-motion','gsap',
  '@dnd-kit/core','@dnd-kit/sortable','@dnd-kit/modifiers','@dnd-kit/utilities'] as const;
const own = (object: object, key: string) => Object.prototype.hasOwnProperty.call(object, key);

export function isAppearanceFilePath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 180 &&
    value.split('/').every((part) => /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(part)) &&
    /\.(tsx?|jsx?|css|json|html)$/.test(value)
  );
}

export function parseAppearanceProject(value: unknown, entryPath = 'entry'): AppearanceProject {
  const project = value as Partial<AppearanceProject> | null;
  const invalid = (message = 'Invalid theme project entry or source files.', code = 'appearance_invalid') => {
    throw Object.assign(new Error(code), { diagnostics: [{ file: typeof project?.entry === 'string' ? project.entry : 'theme.json', line: 1, column: 1, message }] });
  };
  if (!project || !isAppearanceFilePath(project.entry) || !/\.(?:[jt]sx?|html)$/.test(project.entry) || /\.d\.ts$/.test(project.entry))
    return invalidField(entryPath, project?.entry, 'a relative .js, .jsx, .ts, .tsx or .html entry file');
  if (
    !project.files ||
    typeof project.files !== 'object' ||
    Array.isArray(project.files)
  )
    return invalid();
  const files = Object.entries(project.files);
  if (!files.length) return invalid('The theme project has no runtime source files.');
  if (files.length > APPEARANCE_PROJECT_LIMITS.files)
    return invalid(`Theme project has ${files.length} runtime files; the limit is ${APPEARANCE_PROJECT_LIMITS.files}.`, 'appearance_project_limit');
  if (!own(project.files, project.entry)) return invalidField(entryPath, project.entry, 'an existing entry file in the project');
  let length = 0;
  for (const [file, source] of files) {
    if (!isAppearanceFilePath(file) || typeof source !== 'string') return invalid(`Invalid theme source file: ${file}.`);
    length += source.length;
  }
  if (length > APPEARANCE_PROJECT_LIMITS.sourceLength)
    return invalid(`Theme project contains ${length} source characters across ${files.length} files; the total limit is ${APPEARANCE_PROJECT_LIMITS.sourceLength}. This counts every runtime file together; splitting files does not reduce the total.`, 'appearance_project_limit');
  if (!project.files[project.entry].trim()) return invalidField(entryPath, project.entry, 'a non-empty entry file');
  if(project.assets!==undefined && (!project.assets || typeof project.assets!=='object' || Array.isArray(project.assets)
    || Object.keys(project.assets).length>APPEARANCE_ASSET_LIMITS.files
    || Object.entries(project.assets).some(([name,url])=>!isAppearanceAssetPath(name)||!isAppearanceAssetURL(url))))
    return invalid('Invalid theme asset registry.');
  return { entry: project.entry, files: Object.fromEntries(files), ...(project.assets?{assets:{...project.assets}}:{}) };
}

export const EFFECT_ENTRY = 'effects.tsx';
export const EFFECT_MODULES = ['react', '@chatter/ui', 'three', 'gsap', 'framer-motion'] as const;

export function isEffectModule(file: string, allowCss = false) {
  return isAppearanceFilePath(file) && (/\.(?:[jt]sx?|json)$/.test(file) || (allowCss && file.endsWith('.css')))
    && !file.endsWith('.d.ts')
    && !/^(?:theme|package|package-lock|tsconfig|widget)\.json$/i.test(file)
    && file.split('/').length <= 8 && !file.split('/').some(part =>
      ['node_modules', '__proto__', 'prototype', 'constructor'].includes(part));
}

// Keep the original entry field for single-file profiles. All modules share its budget.
export function parseEffectProject(source: unknown, modules: unknown = {}, allowCss = false): AppearanceProject {
  if (typeof source !== 'string' || !source.trim())
    return invalidField('effectSource', typeof source, 'a non-empty effects.tsx file');
  if (!modules || typeof modules !== 'object' || Array.isArray(modules))
    return invalidField('effectFiles', typeof modules, 'a map of local effect modules');
  const paths = new Set([EFFECT_ENTRY]);
  for (const file of Object.keys(modules)) {
    if (!isEffectModule(file, allowCss) || paths.has(file.toLowerCase()))
      return invalidField('effectFiles', file, `a distinct local JS, JSX, TS, TSX${allowCss ? ', CSS' : ''} or JSON module`);
    paths.add(file.toLowerCase());
  }
  return parseAppearanceProject({ entry: EFFECT_ENTRY, files: { [EFFECT_ENTRY]: source, ...modules } });
}

/** npm packages are declared in the ordinary project manifest, never executable install commands. */
export function appearanceDependencies(project: AppearanceProject): Record<string, string> {
  const source = project.files['package.json'];
  if (!source) return {};
  let manifest: any;
  try { manifest = JSON.parse(source); } catch { throw Error('Invalid package.json'); }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw Error('Invalid package.json');
  const dependencies = manifest.dependencies ?? {};
  if (!dependencies || typeof dependencies !== 'object' || Array.isArray(dependencies) || Object.keys(dependencies).length > 24)
    throw Error('Declare at most 24 browser libraries in package.json dependencies.');
  for (const [name, version] of Object.entries(dependencies)) {
    if (!/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(name)
      || ['__proto__', 'constructor', 'prototype'].includes(name)
      || name === 'react-dom' || (APPEARANCE_PROJECT_MODULES as readonly string[]).includes(name)
      || name.startsWith('@chatter/') || name === 'react')
      throw Error('Invalid package or bundled module override: ' + name);
    if (typeof version !== 'string' || !/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/.test(version))
      throw Error('Use an exact registry version in package.json: ' + name);
  }
  return Object.fromEntries(Object.entries(dependencies).sort(([a], [b]) => a.localeCompare(b))) as Record<string, string>;
}
export function isAppearancePackageImport(project: AppearanceProject, request: string): boolean {
  const name = request.startsWith('@') ? request.split('/').slice(0, 2).join('/') : request.split('/')[0];
  return Object.prototype.hasOwnProperty.call(appearanceDependencies(project), name)
    && request.split('/').every(part => /^[a-zA-Z0-9_@.-]+$/.test(part) && part !== '.' && part !== '..');
}

export function isLocalAppearanceImport(request: string) {
  return request.startsWith('@/') || request.startsWith('./') || request.startsWith('../');
}

/** Resolve only files supplied in the profile. Never consult disk or the network. */
export function resolveAppearanceImport(
  project: AppearanceProject,
  from: string,
  request: string,
): string {
  const rooted = request.startsWith('@/');
  if (!isLocalAppearanceImport(request)) {
    if ((APPEARANCE_PROJECT_MODULES as readonly string[]).includes(request) || isAppearancePackageImport(project, request)) return request;
    throw new Error(`Unsupported module: ${request}`);
  }
  const segments = rooted ? [] : from.split('/').slice(0, -1);
  for (const part of (rooted ? request.slice(2) : request).split('/')) {
    if (part === '.' || part === '') continue;
    if (part === '..') {
      if (!segments.length) throw new Error(`Import escapes the project: ${request}`);
      segments.pop();
    } else segments.push(part);
  }
  const path = segments.join('/');
  const found = [
    path,
    ...(/\.jsx?$/.test(path)
      ? [path.replace(/\.js$/, '.ts'), path.replace(/\.jsx?$/, '.tsx')]
      : []),
    ...[
      '.tsx',
      '.ts',
      '.jsx',
      '.js',
      '.css',
      '.json',
      '/index.tsx',
      '/index.ts',
      '/index.jsx',
      '/index.js',
    ].map((ext) => path + ext),
  ].find((candidate) => own(project.files, candidate));
  if (!found) throw new Error(`File not found: ${request}`);
  if (found.endsWith('.d.ts')) throw new Error(`Use import type for declarations: ${request}`);
  return found;
}

/** Syntax and imports only. Model code is never executed during validation. */
export function compileAppearanceProject(value: AppearanceProject, ts: typeof TypeScript) {
  const project = parseAppearanceProject(value);
  appearanceDependencies(project);
  return compileSources(project, ts);
}

/** Only for diagnostics after a rejected manifest. The disk loader already bounded and
 * checked the file tree. No entry point, package installation or evaluation is required. */
export function rejectedShellDiagnostics(files: Record<string, string>, entry: unknown, ts: typeof TypeScript) {
  const project = { files, entry: isAppearanceFilePath(entry) ? entry : '' };
  try {
    appearanceDependencies(project);
  } catch (error) {
    return [{ file: 'package.json', line: 1, column: 1, message: (error as Error).message }];
  }
  return compileSources(project, ts).diagnostics;
}

function compileSources(project: AppearanceProject, ts: typeof TypeScript) {
  const diagnostics: AppearanceCodeDiagnostic[] = [];
  const compiled: Record<string, string> = {};
  for (const [file, source] of Object.entries(project.files)) {
    if (diagnostics.length >= MAX_DIAGNOSTICS) break;
    if (file.endsWith('.d.ts') || file.endsWith('.html')) continue;
    const report = (message: string, offset = 0) => {
      if (diagnostics.length >= MAX_DIAGNOSTICS) return;
      const before = source.slice(0, offset).split('\n');
      diagnostics.push({
        file,
        line: before.length,
        column: before[before.length - 1].length + 1,
        message,
      });
    };
    if (file.endsWith('.css')) {
      if (/@import\b/i.test(source)) report('Import CSS from a script instead of using @import.');
      continue;
    }
    if (file.endsWith('.json')) {
      try {
        JSON.parse(source);
      } catch {
        report('Invalid JSON');
      }
      continue;
    }
    const tree = ts.createSourceFile(
      file,
      source,
      ts.ScriptTarget.ES2020,
      true,
      file.endsWith('.tsx')
        ? ts.ScriptKind.TSX
        : file.endsWith('.jsx')
          ? ts.ScriptKind.JSX
          : file.endsWith('.js')
            ? ts.ScriptKind.JS
            : ts.ScriptKind.TS,
    );
    const checkImport = (node: TypeScript.Node, request: string) => {
      try {
        resolveAppearanceImport(project, file, request);
      } catch (error) {
        report((error as Error).message, node.getStart(tree));
      }
    };
    const visit = (node: TypeScript.Node) => {
      if (
        (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
        node.moduleSpecifier &&
        ts.isStringLiteral(node.moduleSpecifier)
      ) {
        const typeOnly = ts.isImportDeclaration(node)
          ? node.importClause?.isTypeOnly
          : node.isTypeOnly;
        if (!typeOnly) checkImport(node, node.moduleSpecifier.text);
      }
      if (
        ts.isImportEqualsDeclaration(node) &&
        ts.isExternalModuleReference(node.moduleReference) &&
        node.moduleReference.expression &&
        ts.isStringLiteral(node.moduleReference.expression)
      )
        checkImport(node, node.moduleReference.expression.text);
      if (
        ts.isCallExpression(node) &&
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
      ) {
        const argument = node.arguments[0];
        if (node.arguments.length !== 1 || !argument || !ts.isStringLiteral(argument))
          report('Imports must use a literal module path.', node.getStart(tree));
        else checkImport(node, argument.text);
      }
      ts.forEachChild(node, visit);
    };
    visit(tree);
    const result = ts.transpileModule(source, {
      fileName: file,
      reportDiagnostics: true,
      compilerOptions: {
        target: ts.ScriptTarget.ES2020,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
        esModuleInterop: true,
        isolatedModules: true,
      },
    });
    for (const diagnostic of result.diagnostics ?? []) {
      if (diagnostic.category === ts.DiagnosticCategory.Error)
        report(
          ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
          diagnostic.start ?? 0,
        );
    }
    compiled[file] = result.outputText;
    if (
      file === project.entry &&
      !tree.statements.some(
        (statement) =>
          (ts.isExportAssignment(statement) && !statement.isExportEquals) ||
          (ts.canHaveModifiers(statement) &&
            ts
              .getModifiers(statement)
              ?.some((modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword)) ||
          (ts.isExportDeclaration(statement) &&
            statement.exportClause &&
            ts.isNamedExports(statement.exportClause) &&
            statement.exportClause.elements.some((element) => element.name.text === 'default')),
      )
    )
      report('The entry file must export a default React component.');
  }
  return { project, compiled, diagnostics };
}
