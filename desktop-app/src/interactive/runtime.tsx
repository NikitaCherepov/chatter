import * as React from 'react';
import * as ReactDOM from 'react-dom';
import * as ReactDOMClient from 'react-dom/client';
import * as ReactJSX from 'react/jsx-runtime';
import { createRoot } from 'react-dom/client';
import * as ts from 'typescript';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import * as ChatterUI from './chatter-ui';
import {loadThemeLibraries,themeLibrary} from './theme-libraries';
import {installThemeEffectsRuntime,syncThemeEffectsRuntime} from './effects-sdk';
import {
  compileAppearanceProject,
  resolveAppearanceImport,
} from '../renderer/lib/appearance-project';

// This bundle runs only in the isolated WebContents, never in the chat renderer.
const payload = JSON.parse(document.getElementById('preview-source')!.textContent!);
const root = createRoot(document.getElementById('root')!);
installThemeEffectsRuntime();
class PreviewErrorBoundary extends React.Component<React.PropsWithChildren, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error:unknown,info:React.ErrorInfo) {
    (window as any).chatter?.reportError(error instanceof Error?error.message:typeof error==='string'?error:'Theme render failed',
      [error instanceof Error?error.stack:'',info.componentStack].filter(Boolean).join('\n'));
  }
  render() {
    return this.state.failed ? <p role="alert">{payload.errorLabel}</p> : this.props.children;
  }
}
function Ready({children}:React.PropsWithChildren){
  const state=ChatterUI.useChatterState({select:s=>({widget:s.widget})});
  React.useEffect(()=>{if(!state)return;const timer=setTimeout(()=>(window as any).chatter?.reportReady(),0);return()=>clearTimeout(timer);},[Boolean(state)]);
  React.useEffect(()=>{if(state?.widget?.palette)for(const [key,value] of Object.entries(state.widget.palette))document.documentElement.style.setProperty(key,value);},[state?.widget?.palette]);
  return <>{children}</>;
}
async function start() {
  let packages: Record<string, any> = {};
  const bundledRequire = (name: string) => {
    if (Object.prototype.hasOwnProperty.call(packages, name)) return packages[name];
    if (name === 'react-dom') return ReactDOM;
    if (name === 'react-dom/client') return ReactDOMClient;
    if (name === 'react/jsx-runtime') return ReactJSX;
    if (name === 'react/jsx-dev-runtime') return { ...ReactJSX, jsxDEV: ReactJSX.jsx };
    if (name === 'react') return React;
    if (name === 'react-markdown') return { default: ReactMarkdown, __esModule: true };
    if (name === 'remark-gfm') return { default: remarkGfm, __esModule: true };
    if (name === '@chatter/ui') return ChatterUI;
    const optional=themeLibrary(name);if(optional)return optional;
    throw new Error('Only bundled react, react-markdown, remark-gfm and @chatter/ui modules are available');
  };
  let Component: any;
  if (payload.project) {
    const { project, compiled, diagnostics } = compileAppearanceProject(payload.project, ts);
    if (diagnostics.length) throw new Error(JSON.stringify(diagnostics));
    await loadThemeLibraries([...Object.values(compiled), payload.packages?.code ?? '']);
    if (payload.packages) {
      const module = { exports: {} };
      new Function('require', 'module', 'exports', payload.packages.code)(bundledRequire, module, module.exports);
      packages = module.exports;
      if (payload.packages.css) {
        const style = document.createElement('style'); style.textContent = payload.packages.css; document.head.append(style);
      }
    }
    syncThemeEffectsRuntime();
    const cache = new Map<string, { exports: any }>();
    const load = (file: string): any => {
      if (cache.has(file)) return cache.get(file)!.exports;
      const module = { exports: {} as any };
      cache.set(file, module);
      if (file.endsWith('.css')) {
        const style = document.createElement('style');
        style.textContent = project.files[file];
        document.head.append(style);
      } else if (file.endsWith('.json')) module.exports = JSON.parse(project.files[file]);
      else {
        const require = (request: string) => {
          const resolved = resolveAppearanceImport(project, file, request);
          return Object.prototype.hasOwnProperty.call(project.files, resolved)
            ? load(resolved)
            : bundledRequire(resolved);
        };
        new Function(
          'React',
          'require',
          'exports',
          'module',
          compiled[file] + '\n//# sourceURL=appearance/' + file,
        )(React, require, module.exports, module);
      }
      return module.exports;
    };
    Component = load(project.entry).default;
  } else {
    const compiled = ts.transpileModule(payload.source, {
      fileName: 'Preview.tsx',
      reportDiagnostics: true,
      compilerOptions: {
        target: ts.ScriptTarget.ES2020,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
        esModuleInterop: true,
        isolatedModules: true,
      },
    });
    if (compiled.diagnostics?.some((d) => d.category === ts.DiagnosticCategory.Error))
      throw new Error('Invalid JSX/TSX');
    await loadThemeLibraries([compiled.outputText]);
    syncThemeEffectsRuntime();
    const exports: Record<string, unknown> = {};
    const module = { exports };
    Component = new Function(
      'React',
      'require',
      'exports',
      'module',
      `${compiled.outputText}\nreturn module.exports.default ?? (typeof App === 'function' ? App : null);`,
    )(React, bundledRequire, exports, module);
  }
  if (!Component || (typeof Component !== 'function' && typeof Component !== 'object'))
    throw new Error('Export a default React component');
  root.render(
    <PreviewErrorBoundary>
      {(window as any).chatter?<Ready><Component /></Ready>:<Component />}
    </PreviewErrorBoundary>,
  );
}
void start().catch(error => {
  (window as any).chatter?.reportError(String(error?.message??error),typeof error?.stack==='string'?error.stack:undefined);
  root.render(<p role="alert">{payload.errorLabel}</p>);
});
