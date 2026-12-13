/// <reference types="vite/client" />

declare module 'virtual:widget-sdk' {
  export function createWidgetSdk(window: any, document: any, React: any, ReactDOM: any, ReactDOMClient: any, ReactJSX: any, ElectronBridge: any, WidgetComponents: object): any;
}
