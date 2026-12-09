import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import * as ts from 'typescript';
import { nodeRuntime } from './local-mcp-runtime';
import { appearanceDependencies, compileAppearanceProject, isAppearancePackageImport, parseAppearanceProject, APPEARANCE_PROJECT_MODULES, type AppearanceProject } from './appearance-project';

const exec = promisify(execFile);
const FORMAT = 1;
const MAX_BUNDLE = 16 * 1024 * 1024;
const digest = (text: string) => createHash('sha256').update(text).digest('hex');
export type AppearancePackageBundle = { code: string; css: string; imports: string[]; lock: string };

/** Host-owned preparation. Authored code and package lifecycle scripts are never run here. */
export class AppearancePackages {
  private pending = new Map<string, Promise<AppearancePackageBundle>>();
  constructor(private directory: string, private runtimeDirectory: string,
    private runtime = nodeRuntime) {}

  async settings(): Promise<{ downloadsAllowed: boolean; builtins: readonly string[] }> {
    let downloadsAllowed = false;
    try { downloadsAllowed = JSON.parse(await fs.readFile(path.join(this.directory, 'settings.json'), 'utf8')).downloadsAllowed === true; } catch {}
    return { downloadsAllowed, builtins: APPEARANCE_PROJECT_MODULES };
  }
  async setDownloadsAllowed(value: unknown) {
    if (typeof value !== 'boolean') throw Error('appearance_invalid');
    await fs.mkdir(this.directory, { recursive: true });
    const temporary = path.join(this.directory, randomUUID() + '.tmp');
    await fs.writeFile(temporary, JSON.stringify({ downloadsAllowed: value }));
    await fs.rename(temporary, path.join(this.directory, 'settings.json'));
    return this.settings();
  }
  private key(dependencies: Record<string, string>, imports: string[], lock = '') {
    return digest(JSON.stringify([FORMAT, dependencies, imports, lock]));
  }
  private async cached(key: string) {
    try {
      const { bundle, hash } = JSON.parse(await fs.readFile(path.join(this.directory, key + '.json'), 'utf8'));
      if (hash === digest(JSON.stringify(bundle)) && typeof bundle.code === 'string'
        && typeof bundle.css === 'string' && typeof bundle.lock === 'string' && Array.isArray(bundle.imports))
        return bundle as AppearancePackageBundle;
    } catch {}
  }
  private checked(project: AppearanceProject, bundle: AppearancePackageBundle) {
    parseAppearanceProject({ ...project, files: { ...project.files, 'package-lock.json': bundle.lock } });
    return bundle;
  }
  async prepare(project: AppearanceProject): Promise<AppearancePackageBundle | undefined> {
    project = parseAppearanceProject(project);
    const dependencies = appearanceDependencies(project);
    if (!Object.keys(dependencies).length) return;
    if (project.entry.endsWith('.html')) throw Error('Additional packages require a React/TSX entry.');
    const result = compileAppearanceProject(project, ts);
    if (result.diagnostics.length) throw Object.assign(Error('appearance_build_failed'), { diagnostics: result.diagnostics });
    const imports = [...new Set(Object.values(result.compiled).flatMap(code =>
      [...code.matchAll(/\brequire\(["']([^"']+)["']\)/g)].map(match => match[1])
        .filter(name => isAppearancePackageImport(project, name))))].sort();
    if (!imports.length) return;
    const lock = project.files['package-lock.json'] ?? '';
    if (lock) this.validateLock(lock, dependencies);
    const key = this.key(dependencies, imports, lock);
    const cached = await this.cached(key);
    if (cached) return this.checked(project, cached);
    if (!(await this.settings()).downloadsAllowed)
      throw Error('Additional library downloads are disabled. Enable them in Settings > Themes, or use bundled libraries.');
    if (!this.pending.has(key)) {
      const job = this.build(dependencies, imports, lock).then(async bundle => {
        const content = JSON.stringify({ bundle, hash: digest(JSON.stringify(bundle)) });
        // Both the first preparation and subsequent locked snapshots address the same result.
        for (const target of new Set([key, this.key(dependencies, imports, bundle.lock)])) {
          const temporary = path.join(this.directory, randomUUID() + '.tmp');
          await fs.writeFile(temporary, content);
          await fs.rename(temporary, path.join(this.directory, target + '.json'));
        }
        return bundle;
      }).finally(() => this.pending.delete(key));
      this.pending.set(key, job);
    }
    return this.checked(project, await this.pending.get(key)!);
  }
  private validateLock(source: string, dependencies: Record<string, string>) {
    if (source.length > 400_000) throw Error('Library lock file exceeds 400 KB.');
    const lock = JSON.parse(source);
    const actual = lock.packages?.['']?.dependencies;
    if (![2, 3].includes(lock.lockfileVersion) || !actual
      || JSON.stringify(Object.entries(actual).sort()) !== JSON.stringify(Object.entries(dependencies).sort()))
      throw Error('package-lock.json does not match dependencies. Remove the stale lock and prepare again.');
    for (const [name, entry] of Object.entries(lock.packages) as [string, any][]) {
      if (!name) continue;
      if (!name.startsWith('node_modules/') || name.includes('\\') || name.split('/').some(part => part === '..' || part === '.')
        || entry.link || !/^https:\/\/registry\.npmjs\.org\//.test(entry.resolved ?? '')
        || !/^sha(512|1)-[A-Za-z0-9+/=]+$/.test(entry.integrity ?? ''))
        throw Error('Only integrity-checked npm registry packages are supported.');
    }
  }
  private async build(dependencies: Record<string, string>, imports: string[], lock: string): Promise<AppearancePackageBundle> {
    await fs.mkdir(this.directory, { recursive: true });
    const work = await fs.mkdtemp(path.join(this.directory, 'build-'));
    try {
      // Reuse Chatter's managed Node/npm; users do not need a global Node installation.
      const runtime = await this.runtime(this.runtimeDirectory);
      if (!(await this.settings()).downloadsAllowed) throw Error('Additional library downloads were disabled.');
      await fs.writeFile(path.join(work, 'package.json'), JSON.stringify({ name: 'chatter-appearance', version: '1.0.0', private: true, dependencies }));
      await fs.writeFile(path.join(work, 'user.npmrc'), '');
      await fs.writeFile(path.join(work, 'global.npmrc'), '');
      const args = ['--ignore-scripts', '--no-audit', '--no-fund', '--legacy-peer-deps', '--registry=https://registry.npmjs.org',
        '--userconfig=' + path.join(work, 'user.npmrc'), '--globalconfig=' + path.join(work, 'global.npmrc'),
        '--cache=' + path.join(this.directory, 'npm-cache'), '--git=chatter-disabled-git', '--fetch-retries=1', '--fetch-timeout=30000'];
      const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(npm_|node_options$|node_path$|electron_run_as_node$)/i.test(name)));
      const run = async (command: string, more: string[] = []) => {
        if (!(await this.settings()).downloadsAllowed) throw Error('Additional library downloads were disabled.');
        try { await exec(runtime.node, [runtime.npm, command, ...args, ...more], { cwd: work, env, windowsHide: true, timeout: 180_000, maxBuffer: 2 * 1024 * 1024 }); }
        catch (error: any) { throw Error('Library preparation failed: ' + String(error.stderr || error.message).slice(-2000)); }
      };
      if (!lock) {
        await run('install', ['--package-lock-only']);
        lock = await fs.readFile(path.join(work, 'package-lock.json'), 'utf8');
      }
      this.validateLock(lock, dependencies);
      await fs.writeFile(path.join(work, 'package-lock.json'), lock);
      await run('ci', ['--omit=dev', '--omit=optional']);
      // esbuild spawns its binary. Electron cannot spawn an executable inside app.asar;
      // the package and platform binary are shipped together in asarUnpack.
      const runtimeRequire = createRequire(__filename);
      const esbuildPath = runtimeRequire.resolve('esbuild').replace(/\.asar([\\/])/, '.asar.unpacked$1');
      const { build }: typeof import('esbuild') = runtimeRequire(esbuildPath);
      const output = await build({
        stdin: { contents: imports.map(name => `exports[${JSON.stringify(name)}]=require(${JSON.stringify(name)});`).join('\n'), resolveDir: work, sourcefile: 'chatter-packages.js' },
        outfile: path.join(work, 'bundle.js'), bundle: true, write: false, platform: 'browser', format: 'cjs',
        target: 'es2020', minify: true, define: { 'process.env.NODE_ENV': '"production"' },
        external: [...APPEARANCE_PROJECT_MODULES], logLevel: 'silent',
        plugins: [{ name: 'confined-browser-libraries', setup(builder) {
          builder.onResolve({ filter: /.*/ }, args => {
            if (args.kind === 'dynamic-import' && APPEARANCE_PROJECT_MODULES.some(name => args.path === name || args.path.startsWith(name + '/')))
              throw Error('A browser library must use static imports for host modules: ' + args.path);
            return undefined;
          });
          builder.onLoad({ filter: /.*/ }, async args => {
            const real = await fs.realpath(args.path);
            const relative = path.relative(path.join(work, 'node_modules'), real);
            if (relative.startsWith('..') || path.isAbsolute(relative)) throw Error('Library import escapes node_modules.');
            return undefined;
          });
        } }],
        // Browser code only. Assets must belong to the authored project asset registry.
        loader: { '.css': 'css' },
      });
      const bytes = output.outputFiles?.reduce((sum, file) => sum + file.contents.length, 0) ?? 0;
      if (!bytes || bytes > MAX_BUNDLE) throw Error('Prepared libraries exceed the 16 MB bundle limit.');
      const code = output.outputFiles!.find(file => file.path.endsWith('.js'))!.text;
      for (const match of code.matchAll(/\brequire\(["']([^"']+)["']\)/g))
        if (!(APPEARANCE_PROJECT_MODULES as readonly string[]).includes(match[1]))
          throw Error('Unsupported runtime import in browser library: ' + match[1]);
      const css = output.outputFiles!.find(file => file.path.endsWith('.css'))?.text ?? '';
      if (/@import\b|url\(/i.test(css)) throw Error('Library CSS must not load external assets.');
      return { code, css, imports, lock };
    } finally { await fs.rm(work, { recursive: true, force: true }); }
  }
}
