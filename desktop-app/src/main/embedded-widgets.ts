import { createHash, randomUUID } from "node:crypto";
import * as ts from "typescript";
import type { WebContents } from "electron";
import {
  compileAppearanceProject,
  EFFECT_ENTRY,
  resolveAppearanceImport,
  type AppearanceCodeDiagnostic,
  type AppearanceProject,
} from "./appearance-project";
import { ThemeStorage } from "./theme-storage";
import type { AppearanceProfile } from './appearance-schema';
import type { WidgetProfile } from './widget-effects';
import type { WidgetBinding } from './widget-native-tools-types';
import type { WidgetNativeTools } from './widget-native-tools';
import type { ThemeStorageRequest } from "./theme-storage-types";

export type ConnectWidgetView = (send: (data: unknown) => void) => {
  receive: (data: any) => void;
  close: () => void;
};

export const EMBEDDED_WIDGET_SCHEME = "chatter-widget";
type Entry = {
  owner: WebContents;
  project: AppearanceProject;
  code: string;
  hash: string;
  storageId?: string;
  storage: ThemeStorage;
  nativeToken?: string;
  desktop?: boolean;
  unsubscribe?: () => void;
  view?: { key: string; ready?: boolean; disconnect?: () => void };
};

export function widgetBuildError(diagnostics: (AppearanceCodeDiagnostic | { file: string; message: string })[]) {
  const details = diagnostics.map(item =>
    ("line" in item ? [item.file, item.line, item.column].join(":") : item.file) + " " + item.message
  ).join("\n");
  return Object.assign(Error("widget_build_failed: " + details), { code: "widget_build_failed", diagnostics });
}

// Never evaluate a widget to discover its controller. Keep TypeScript in main,
// and ignore mentions of defineWidget in comments, strings and unrelated modules.
function widgetDefinition({ entry, files }: AppearanceProject): WidgetProfile['definedWidget'] {
  const source = files[entry];
  if (EFFECT_ENTRY in files || entry.endsWith('.html') || !source?.includes('defineWidget')) return;
  const { statements } = ts.createSourceFile(entry, source, ts.ScriptTarget.Latest);
  const exported = statements.find(ts.isExportAssignment);
  if (!exported || exported.isExportEquals || !ts.isCallExpression(exported.expression)) return;
  const callee = exported.expression.expression;
  const imported = statements.some(statement => {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)
      || statement.moduleSpecifier.text !== '@chatter/ui' || statement.importClause?.isTypeOnly) return false;
    const bindings = statement.importClause?.namedBindings;
    if (!bindings) return false;
    if (ts.isNamespaceImport(bindings)) return ts.isPropertyAccessExpression(callee)
      && ts.isIdentifier(callee.expression) && callee.expression.text === bindings.name.text && callee.name.text === 'defineWidget';
    return ts.isIdentifier(callee) && bindings.elements.some(item => !item.isTypeOnly
      && (item.propertyName ?? item.name).text === 'defineWidget' && item.name.text === callee.text);
  });
  if (!imported || exported.expression.arguments.length !== 1) return;
  const config = exported.expression.arguments[0];
  if (!ts.isObjectLiteralExpression(config)) return;
  const method = (name: string) => config.properties.find(item => {
    if (!item.name || !(ts.isIdentifier(item.name) || ts.isStringLiteral(item.name)) || item.name.text !== name) return false;
    if (!ts.isPropertyAssignment(item)) return ts.isMethodDeclaration(item) || ts.isShorthandPropertyAssignment(item);
    const value = item.initializer;
    return ts.isArrowFunction(value) || ts.isFunctionExpression(value) || ts.isIdentifier(value) || ts.isPropertyAccessExpression(value);
  });
  const view = method('view');
  const render = config.properties.find(item => item.name && (ts.isIdentifier(item.name) ||
    ts.isStringLiteral(item.name)) && item.name.text === 'render');
  if (render && (!ts.isPropertyAssignment(render) || !ts.isStringLiteral(render.initializer)
    || render.initializer.text !== 'controller')) return;
  if (view && method('controller')) return { view: [view.pos, view.end], ...(render && { isolated: true }) };
}

export function runtimeWidgetProfile(profile: AppearanceProfile): WidgetProfile {
  const definedWidget = profile.shell && widgetDefinition(profile.shell);
  return definedWidget ? { ...profile, definedWidget } : profile;
}

function cardEntryError(project: AppearanceProject, definition = widgetDefinition(project)) {
  if (EFFECT_ENTRY in project.files)
    return 'defineWidget already provides a controller. Remove effects.tsx and use export default defineWidget({ controller, view }) in the card, or set shell.entry to "effects.tsx" for a standalone effect.';
  if (!definition)
    return 'Use a TSX card (shell.language "tsx", shell.entry "App.tsx"). Import { defineWidget } from "@chatter/ui" and write export default defineWidget({ controller() { return {} }, view() { return null } }). See WIDGETS.md.';
}

/** Report incompatible installed projects without running or rewriting the saved source. */
export function widgetCardError(profile: WidgetProfile): string | undefined {
  if (!profile.shell) return 'widget_shell_required';
  if (profile.shell.entry !== EFFECT_ENTRY) return cardEntryError(profile.shell, profile.definedWidget);
}

export function buildEmbeddedWidget(project: AppearanceProject, packages?: import('./appearance-packages').AppearancePackageBundle) {
  const result = compileAppearanceProject(project, ts);
  const definition = widgetDefinition(result.project);
  const message = cardEntryError(result.project, definition);
  if (message) throw widgetBuildError([{ file: project.entry, message }, ...result.diagnostics]);
  if (result.diagnostics.length) throw widgetBuildError(result.diagnostics);
  if (definition?.isolated) return { code: '', imports: [], project: result.project };
  const resolutions: Record<string, Record<string, string>> = {};
  const imports = new Set<string>();
  for (const [file, code] of Object.entries(result.compiled)) {
    resolutions[file] = {};
    for (const match of code.matchAll(/\brequire\(["']([^"']+)["']\)/g)) {
      const resolved = resolveAppearanceImport(
        result.project,
        file,
        match[1],
      );
      resolutions[file][match[1]] = resolved;
      if (!(resolved in result.project.files)) imports.add(resolved);
    }
  }
  const functions = Object.entries(result.compiled)
    .map(
      ([file, code]) =>
        `${JSON.stringify(file)}:function(require,module,exports){${code}\n}`,
    )
    .join(",\n");
  const code = `export default function(window,document,external){
      const location=window.location,navigator=window.navigator;
      const setTimeout=window.setTimeout,clearTimeout=window.clearTimeout,setInterval=window.setInterval,clearInterval=window.clearInterval;
      const requestAnimationFrame=(fn)=>window.requestAnimationFrame(fn),cancelAnimationFrame=(id)=>window.cancelAnimationFrame(id);
      const React=external.module('react').default??external.module('react');
      const packages={exports:{}};
      ${packages ? `(function(require,module,exports){${packages.code}\n})(name=>external.module(name),packages,packages.exports);external.style(${JSON.stringify(packages.css)});` : ''}
      const modules={${functions}},cache=new Map(),resolutions=${JSON.stringify(resolutions)},files=${JSON.stringify(result.project.files)};
      function load(file){
        if(cache.has(file))return cache.get(file).exports;
        const module={exports:{}};cache.set(file,module);
        if(file.endsWith('.css'))external.style(files[file]);
        else if(file.endsWith('.json'))module.exports=JSON.parse(files[file]);
        else modules[file](request=>{const target=resolutions[file]?.[request];if(!target)throw Error('widget_import_unavailable: '+request);return target in files?load(target):(Object.prototype.hasOwnProperty.call(packages.exports,target)?packages.exports[target]:external.module(target))},module,module.exports);
        return module.exports;
      }
      return {Component:load(${JSON.stringify(result.project.entry)}).default};
    }`;
  if (packages) {
    for (const name of packages.imports) imports.delete(name);
    for (const match of packages.code.matchAll(/\brequire\(["']([^"']+)["']\)/g)) imports.add(match[1]);
  }
  return { code, imports: [...imports], project: result.project };
}

/** Only registered local widget modules are served; no filesystem paths or arbitrary fetch. */
export class EmbeddedWidgets {
  private entries = new Map<string, Entry>();
  private modules = new Map<string, string>();
  private visibility = new WeakMap<WebContents, boolean>();
  private owners = new Map<WebContents, () => void>();
  constructor(
    private storage: ThemeStorage,
    private readAsset: (url: string) => { data: Uint8Array; mimeType: string },
    private nativeTools?: WidgetNativeTools,
    private preparePackages?: (project: AppearanceProject) => Promise<import('./appearance-packages').AppearancePackageBundle | undefined>,
    private watchOwner?: (owner: WebContents) => (() => void) | undefined,
  ) {}
  async prepareAsync(owner: WebContents, project: AppearanceProject, storageId?: string, identity?: WidgetBinding, storage = this.storage) {
    // Installed projects can predate validation. Reject those before requesting dependencies.
    if (this.preparePackages && project.files['package.json']) {
      const message = cardEntryError(project);
      if (message) throw widgetBuildError([{ file: project.entry, message }]);
    }
    const packages = await this.preparePackages?.(project);
    if (owner.isDestroyed()) throw Error('widget_owner_unavailable');
    return this.prepare(owner, project, storageId, identity, storage, packages);
  }
  prepare(owner: WebContents, project: AppearanceProject, storageId?: string, identity?: WidgetBinding, storage = this.storage, packages?: import('./appearance-packages').AppearancePackageBundle) {
    const built = buildEmbeddedWidget(project, packages);
    const isolated = !built.code;
    const { code, imports } = built;
    const token = randomUUID().replace(/-/g, "");
    const hash = createHash("sha256").update(code).digest("hex");
    if (!isolated) this.modules.set(hash, code);
    const nativeToken = identity && this.nativeTools ? randomUUID() : undefined;
    const entry: Entry = {
      nativeToken, desktop: identity?.desktop,
      owner,
      code,
      hash,
      project: built.project,
      view: identity && 'projectId' in identity && storage === this.storage
        ? { key: JSON.stringify([identity.scope, identity.instanceId]) } : undefined,
      storageId,
      storage,
    };
    this.entries.set(token, entry);
    const connection = nativeToken && identity
      ? this.nativeTools?.attach(owner, nativeToken, identity.desktop || (this.visibility.get(owner) ?? true), identity, storage === this.storage)
      : undefined;
    if (storageId)
      entry.unsubscribe = storage.subscribe(storageId, (snapshot) => {
        if (!owner.isDestroyed())
          owner.send("widgets:storage-changed", { token, snapshot });
      });
    if (!this.owners.has(owner)) {
      const close = () => this.releaseOwner(owner);
      const navigate = (
        _event: unknown,
        _url: string,
        inPlace: boolean,
        main: boolean,
      ) => {
        if (main && !inPlace) close();
      };
      owner.on("destroyed", close);
      owner.on("did-start-navigation", navigate);
      const stopWatching = this.watchOwner?.(owner);
      this.owners.set(owner, () => {
        stopWatching?.();
        owner.removeListener("destroyed", close);
        owner.removeListener("did-start-navigation", navigate);
      });
    }
    return {
      token,
      nativeToken, ...connection, viewKey: entry.view?.key,
      isolated, url: isolated ? '' : `${EMBEDDED_WIDGET_SCHEME}://modules/${hash}.js`,
      assetBase: `${EMBEDDED_WIDGET_SCHEME}://${token}/`,
      hostVisible: identity?.desktop || (this.visibility.get(owner) ?? true),
      imports,
      assets: built.project.assets ?? {},
    };
  }
  // Only an installed card's own WebContents can open a remote endpoint.
  openView(owner: WebContents, token: string) {
    const entry = this.entries.get(token);
    if (!entry?.view || entry.owner !== owner || entry.view.ready) throw Error('widget_view_unavailable');
    entry.view.ready = true;
    return entry.view.key;
  }
  syncViews(key: string, connect?: (owner: WebContents, token: string) => () => void) {
    for (const [token, { view, owner }] of this.entries) {
      if (!view?.ready || view.key !== key) continue;
      if (!connect) {
        view.disconnect?.();
        view.disconnect = undefined;
      } else if (!owner.isDestroyed()) view.disconnect ??= connect(owner, token);
    }
  }
  storageRequest(
    owner: WebContents,
    token: string,
    request: ThemeStorageRequest,
  ) {
    const entry = this.entries.get(token);
    if (!entry || entry.owner !== owner || !entry.storageId)
      throw Error("widget_storage_unavailable");
    return entry.storage.request(entry.storageId, request, token);
  }
  release(owner: WebContents, token: string) {
    const entry = this.entries.get(token);
    if (!entry || entry.owner !== owner) return;
    this.entries.delete(token);
    if (entry.nativeToken) this.nativeTools?.release(entry.nativeToken);
    entry.unsubscribe?.();
    entry.view?.disconnect?.();
    if (![...this.entries.values()].some((item) => item.hash === entry.hash))
      this.modules.delete(entry.hash);
    if (![...this.entries.values()].some((item) => item.owner === owner)) {
      this.owners.get(owner)?.();
      this.owners.delete(owner);
    }
  }
  releaseOwner(owner: WebContents) {
    for (const [token, entry] of this.entries)
      if (entry.owner === owner) this.release(owner, token);
  }
  syncDesktop(owner: WebContents, keys: Set<string>) {
    if (owner.isDestroyed()) return;
    for (const [token, entry] of this.entries) {
      if (entry.owner !== owner || !entry.view) continue;
      const desktop = keys.has(entry.view.key);
      if (desktop === !!entry.desktop) continue;
      entry.desktop = desktop;
      const visible = desktop || (this.visibility.get(owner) ?? true);
      if (entry.nativeToken) this.nativeTools?.setPlacement(entry.nativeToken, desktop, visible);
      owner.send('widgets:visibility', { token, visible });
    }
  }
  setVisibility(owner: WebContents, visible: boolean) {
    this.visibility.set(owner, visible);
    this.nativeTools?.updateWindow(owner, visible);
    for (const [token, entry] of this.entries)
      if (entry.owner === owner && !entry.desktop && !owner.isDestroyed())
        owner.send("widgets:visibility", { token, visible });
  }
  response(raw: string): Response {
    const url = new URL(raw),
      entry = this.entries.get(url.hostname);
    if (url.protocol !== EMBEDDED_WIDGET_SCHEME + ":")
      return new Response(null, { status: 404 });
    const headers = {
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    };
    if (url.hostname === "modules") {
      const code = this.modules.get(url.pathname.slice(1).replace(/\.js$/, ""));
      return code === undefined
        ? new Response(null, { status: 404 })
        : new Response(code, {
            headers: { ...headers, "Content-Type": "text/javascript" },
          });
    }
    if (!entry) return new Response(null, { status: 404 });
    let name: string;
    try {
      name = decodeURIComponent(url.pathname.slice("/_asset/".length));
    } catch {
      return new Response(null, { status: 400 });
    }
    if (url.pathname.startsWith("/_asset/") && entry.project.assets?.[name]) {
      try {
        const asset = this.readAsset(entry.project.assets[name]);
        return new Response(Buffer.from(asset.data), {
          headers: { ...headers, "Content-Type": asset.mimeType },
        });
      } catch {
        return new Response(null, { status: 404 });
      }
    }
    return new Response(null, { status: 404 });
  }
}
