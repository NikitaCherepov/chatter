/// <reference types="vite/client" />

declare const __TTS_PREVIEW_TEXTS__: Record<string, string | undefined>;

declare module 'virtual:widget-sdk' {
  export function createWidgetSdk(window: any, document: any, React: any, ReactDOM: any, ReactDOMClient: any, ReactJSX: any, ElectronBridge: any, WidgetComponents: object): any;
}
