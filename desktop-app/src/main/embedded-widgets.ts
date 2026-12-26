import { createHash, randomUUID } from "node:crypto";
import { Script } from "node:vm";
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
  instance?: string;
  unsubscribe?: () => void;
  view?: { key: string; ready?: boolean; disconnect?: () => void };
};

function widgetBuildError(diagnostics: (AppearanceCodeDiagnostic | { file: string; message: string })[]) {
  const details = diagnostics.map(item =>
    ("line" in item ? [item.file, item.line, item.column].join(":") : item.file) + " " + item.message
  ).join("\n");
  return Object.assign(Error("widget_build_failed: " + details), { code: "widget_build_failed", diagnostics });
}

export function buildEmbeddedWidget(project: AppearanceProject, packages?: import('./appearance-packages').AppearancePackageBundle) {
  const result = compileAppearanceProject(project, ts);
  if (result.diagnostics.length) throw widgetBuildError(result.diagnostics);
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
  let code: string;
  if (project.entry.endsWith(".html")) {
    const scripts: string[] = [];
    let html = project.files[project.entry].replace(
      /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi,
      (whole, attrs, body) => {
        if (/type\s*=\s*["']application\/json["']/i.test(attrs)) return whole;
        if (/\bsrc\s*=/i.test(attrs))
          throw Error("widget_html_external_script");
        scripts.push(body);
        return "";
      },
    );
    const handlers: { event: string; code: string }[] = [];
    const decode = (text: string) =>
      text.replace(
        /&(#x[0-9a-f]+|#[0-9]+|quot|apos|amp|lt|gt);/gi,
        (_all, entity: string) => {
          if (entity[0] === "#")
            return String.fromCodePoint(
              parseInt(
                entity.slice(entity[1].toLowerCase() === "x" ? 2 : 1),
                entity[1].toLowerCase() === "x" ? 16 : 10,
              ),
            );
          return (
            { quot: '"', apos: "'", amp: "&", lt: "<", gt: ">" } as Record<
              string,
              string
            >
          )[entity.toLowerCase()];
        },
      );
    html = html.replace(
      /\son([a-z]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
      (_all, event, a, b, c) => {
        const index =
          handlers.push({
            event: event.toLowerCase(),
            code: decode(a ?? b ?? c),
          }) - 1;
        return " data-widget-handler-" + index + '=""';
      },
    );
    code = `export default function(window,document,external){
      const location=window.location,navigator=window.navigator;
      const setTimeout=window.setTimeout,clearTimeout=window.clearTimeout,setInterval=window.setInterval,clearInterval=window.clearInterval;
      const requestAnimationFrame=(fn)=>window.requestAnimationFrame(fn),cancelAnimationFrame=(id)=>window.cancelAnimationFrame(id);
      return {html:${JSON.stringify(html)},run:function(body){
        const handlers=[${handlers.map((item) => "function(event){" + item.code + "\n}").join(",")}];
        ${handlers.map((item, index) => 'for(const node of [...(body.hasAttribute("data-widget-handler-' + index + '")?[body]:[]),...body.querySelectorAll("[data-widget-handler-' + index + ']")])node.addEventListener(' + JSON.stringify(item.event) + ",function(event){if(handlers[" + index + "].call(this,event)===false)event.preventDefault()});").join("\n")}
        ${scripts.join("\n")}\n
      }}
    }`;
  } else {
    code = `export default function(window,document,external){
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
  }
  if (project.entry.endsWith(".html")) {
    // Parse the same inline scripts and event handlers that the browser will load.
    try {
      new Script('"use strict"; (' + code.slice("export default ".length) + ")");
    } catch (error) {
      throw widgetBuildError([{ file: project.entry, message: (error as Error).message }]);
    }
  }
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
  private desktop = new WeakMap<WebContents, { scope: string; ids: Set<string> }>();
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
    const packages = await this.preparePackages?.(project);
    if (owner.isDestroyed()) throw Error('widget_owner_unavailable');
    return this.prepare(owner, project, storageId, identity, storage, packages);
  }
  prepare(owner: WebContents, project: AppearanceProject, storageId?: string, identity?: WidgetBinding, storage = this.storage, packages?: import('./appearance-packages').AppearancePackageBundle) {
    const built = buildEmbeddedWidget(project, packages);
    const { code, imports } = built;
    const token = randomUUID().replace(/-/g, "");
    const hash = createHash("sha256").update(code).digest("hex");
    this.modules.set(hash, code);
    const nativeToken = identity && this.nativeTools ? randomUUID() : undefined;
    // The card may cross the window boundary while its packages are loading.
    const placements = this.desktop.get(owner);
    const instance = identity && 'projectId' in identity && storage === this.storage ? identity.instanceId : undefined;
    if (instance && identity && placements?.scope === identity.scope)
      identity = { ...identity, desktop: placements.ids.has(instance) };
    const entry: Entry = {
      nativeToken, desktop: identity?.desktop, instance,
      owner,
      code,
      hash,
      project: built.project,
      view: identity && 'projectId' in identity && storage === this.storage && project.files[EFFECT_ENTRY]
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
      url: `${EMBEDDED_WIDGET_SCHEME}://modules/${hash}.js`,
      assetBase: `${EMBEDDED_WIDGET_SCHEME}://${token}/`,
      hostVisible: identity?.desktop || (this.visibility.get(owner) ?? true),
      desktop: identity?.desktop,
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
  setDesktop(owner: WebContents, scope: string, ids: Set<string>) {
    this.desktop.set(owner, { scope, ids });
    for (const [token, entry] of this.entries) {
      if (entry.owner !== owner || !entry.instance || !entry.nativeToken) continue;
      const outside = ids.has(entry.instance);
      if (outside === !!entry.desktop) continue;
      entry.desktop = outside;
      const visible = outside || (this.visibility.get(owner) ?? true);
      this.nativeTools?.moveCard(entry.nativeToken, outside, visible);
      if (!(this.visibility.get(owner) ?? true)) owner.send("widgets:visibility", { token, visible });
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
