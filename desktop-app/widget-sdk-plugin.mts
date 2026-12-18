import { build, type Plugin } from "vite";
import path from "node:path";

/** Build the existing SDK/preload into a lexical factory, never eval in production. */
export function widgetSdkPlugin(): Plugin {
  const dependencies = new Set<string>();
  const moduleId = "\0widget-sdk";
  return {
    name: "chatter-widget-sdk",
    resolveId(id) {
      if (id === "virtual:widget-sdk") return moduleId;
    },
    handleHotUpdate({ file, modules, server }) {
      if (!dependencies.has(path.resolve(file))) return;
      const sdk = server.moduleGraph.getModuleById(moduleId);
      if (sdk) return [...new Set([...modules, sdk])];
    },
    async load(id) {
      if (id !== moduleId) return;
      const result: any = await build({
        configFile: false,
        root: import.meta.dirname,
        plugins: [{
          name: 'watch-widget-sdk-sources',
          enforce: 'pre',
          // Pure host components can use the renderer's existing chunks. The SDK's
          // hooks, preload and stores must still be instantiated separately per widget.
          resolveId(source) {
            // Let the renderer import the CJS selector shim. Inlining it here leaves
            // require("react") in the virtual module served by Vite during development.
            if (source === 'use-sync-external-store/with-selector' ||
                source === '../renderer/components/MessageMarkdown' ||
                source === '../renderer/components/Select' ||
                source === '../renderer/components/ChatMessagesScroll' ||
                source === './sortable-host' ||
                source === '../renderer/components/VirtualRows' ||
                source === '../renderer/lib/message-media') {
              return { id: 'widget:components', external: true };
            }
          },
          buildEnd() {
            for (const file of this.getModuleIds()) {
              if (path.isAbsolute(file)) dependencies.add(path.resolve(file));
            }
          },
        }],
        logLevel: "error",
        // The host supplies react/jsx-runtime in both development and packaged builds.
        oxc: { jsx: { development: false } },
        define: { "process.env.NODE_ENV": JSON.stringify("production") },
        build: {
          write: false,
          minify: true,
          lib: {
            entry: path.resolve(
              import.meta.dirname,
              "src/interactive/widget-sdk-entry.ts",
            ),
            name: "WidgetSdk",
            cssFileName: "widget-sdk",
            formats: ["iife"],
          },
          rolldownOptions: {
            external: [
              "react",
              "react-dom",
              "react-dom/client",
              "react/jsx-runtime",
              "electron",
            ],
            output: {
              codeSplitting: false,
              globals: {
                react: "React",
                "react-dom": "ReactDOM",
                "react-dom/client": "ReactDOMClient",
                "react/jsx-runtime": "ReactJSX",
                electron: "ElectronBridge",
                "widget:components": "WidgetComponents",
              },
            },
          },
        },
      });
      for (const file of dependencies) this.addWatchFile(file);
      const output = (Array.isArray(result) ? result[0] : result).output;
      const code = output
        .filter((item: any) => item.type === "chunk")
        .map((item: any) => item.code)
        .join("\n");
      const css = output
        .filter(
          (item: any) =>
            item.type === "asset" && item.fileName.endsWith(".css"),
        )
        .map((item: any) => String(item.source))
        .join("\n");
      return `export function createWidgetSdk(window,document,React,ReactDOM,ReactDOMClient,ReactJSX,ElectronBridge,WidgetComponents){
        const location=window.location,navigator=window.navigator;
        const setTimeout=window.setTimeout,clearTimeout=window.clearTimeout,setInterval=window.setInterval,clearInterval=window.clearInterval;
        const requestAnimationFrame=(fn)=>window.requestAnimationFrame(fn),cancelAnimationFrame=(id)=>window.cancelAnimationFrame(id);
        ${code}
        const style=document.createElement('style');style.textContent=${JSON.stringify(css)};document.head.append(style);
        return WidgetSdk;
      }`;
    },
  };
}
