import * as React from "react";
import * as ReactDOM from "react-dom";
import * as ReactDOMClient from "react-dom/client";
import * as ReactJSX from "react/jsx-runtime";
import { useSyncExternalStoreWithSelector } from "use-sync-external-store/with-selector";
import type { AppearanceProject } from "../lib/appearance-project";
import type { AppearanceShellState } from "../../main/appearance-shell-types";
import { createWidgetWorkspaceBridge, type WidgetWorkspace } from "../lib/widget-workspace";
import type { WidgetSpeechSource } from '../lib/appearance-speech';
import { createWidgetMediaSources } from "../lib/widget-media";
import { captureDesktopRequestScope, resolveImageUrl } from "../lib/api";
import { useWidgetEffectsBridge } from "../lib/use-theme-effects";
import { createWidgetNativeTools } from "../lib/widget-native-tools";
import type { ThemeNotificationAction } from '../../main/theme-notifications-types';
import { widgetRuntimeView } from '../lib/widget-runtime-view';
import { mountWidgetScene } from '../lib/widget-scene';
import { createWidgetEnvironment, observeWidgetContentSize } from "../lib/widget-dom-environment";

const libraries: Record<string, () => Promise<any>> = {
  "react-markdown": () => import("react-markdown"),
  "remark-gfm": () => import("remark-gfm"),
  three: () => import("three"),
  "@react-three/fiber": () => import("@react-three/fiber"),
  "@react-three/drei": () => import("@react-three/drei"),
  "framer-motion": () => import("framer-motion"),
  gsap: () => import("gsap"),
  "@dnd-kit/core": () => import("@dnd-kit/core"),
  "@dnd-kit/sortable": () => import("@dnd-kit/sortable"),
  "@dnd-kit/modifiers": () => import("@dnd-kit/modifiers"),
  "@dnd-kit/utilities": () => import("@dnd-kit/utilities"),
};
// Resolve expensive UI dependencies on first render, including for namespace
// imports and widgets that reveal a control only after a user action.
async function loadListComponents() {
  const [scroll, rows] = await Promise.all([import("./ChatMessagesScroll"), import("./VirtualRows")]);
  return { ...scroll, ...rows };
}
const optionalComponents = {
  SortableList: () => import("../../interactive/SortableRows"),
  VirtualList: loadListComponents,
  MessageList: loadListComponents,
  Markdown: () => import("./MessageMarkdown"),
  MessageImages: () => import("../lib/message-media"),
  Select: () => import("./Select"),
};

function WidgetRuntimeReady({ ready }: { ready: () => void }) {
  React.useLayoutEffect(ready, [ready]);
  return null;
}

function WidgetReady({ onReady }: { onReady: () => void }) {
  React.useEffect(onReady, [onReady]);
  return null;
}

export class WidgetErrorBoundary extends React.Component<
  React.PropsWithChildren<{ fail: (error: unknown) => void }>,
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    this.props.fail(error);
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export function EmbeddedWidget(props: {
  scope?: string;
  instanceId?: string;
  preview?: { projectId: string; version: string; session: string };
  project: AppearanceProject;
  state: AppearanceShellState;
  speechSource?: WidgetSpeechSource;
  onNotificationAction?: (action: ThemeNotificationAction) => void;
  bridge?: WidgetWorkspace;
  visible: boolean;
  onFailure: (message: string) => void;
  projections?: (view: React.ReactNode) => React.ReactNode;
  onReady?: () => void;
  onPreviewToken?: (token: string | undefined) => void;
  fitContent?: boolean;
  fillShape?: boolean;
  hostSize?: { width: number; height: number };
  onContentHeight?: (height: number) => void;
  onContentSize?: (size: { width: number; height: number }) => void;
}) {
  const host = React.useRef<HTMLDivElement>(null);
  const [assets, setAssets] = React.useState<{ base: string; files: Record<string, string> }>();
  const speech = props.state.speech?.status;
  const effects = useWidgetEffectsBridge(props.state.scopeId, assets?.base, assets?.files, speech === 'playing' || speech === 'loading');
  const state = React.useMemo(() => ({
    ...props.state, themeEffects: effects.preferences, themeAudio: effects.audio,
  }), [props.state, effects.preferences, effects.audio]);
  const current = React.useRef({ ...props, state, effects });
  current.current = { ...props, state, effects };
  const [content, setContent] = React.useState<{ primary: React.ReactPortal; view: React.ReactNode } | null>(null);
  const runtime = React.useRef<{
    emit: (channel: string, value: unknown) => void;
    measure: () => void;
    resize: (size: { width: number; height: number }) => void;
    publishSpeechLevel: () => void;
    refresh: () => void;
  }>(undefined);
  React.useEffect(() => {
    const element = host.current!;
    const shadow = element.shadowRoot ?? element.attachShadow({ mode: "open" });
    setContent(null);
    shadow.replaceChildren();
    const body = document.createElement("div");
    body.className = "widget-body";
    shadow.append(body);
    let contentMeasure: ReturnType<typeof observeWidgetContentSize> | undefined;
    let measureFrame = 0;
    const scheduleMeasure = () => {
      if (current.current.onContentSize) {
        contentObserver.disconnect();
        contentMeasure ??= observeWidgetContentSize(element, shadow, body, () => ({
          enabled: !!current.current.fitContent && current.current.visible,
          onContentHeight: current.current.onContentHeight,
          onContentSize: current.current.onContentSize,
        }));
        contentMeasure.schedule();
        return;
      }
      if (contentMeasure) {
        contentMeasure.close();
        contentMeasure = undefined;
      }
      // Fixed-size widgets follow their host and can move to another document.
      // Only a host that requests content height needs to observe the inner body.
      if (!current.current.fitContent || !current.current.onContentHeight) {
        contentObserver.disconnect();
        return;
      }
      contentObserver.observe(body);
      if (!measureFrame) measureFrame = requestAnimationFrame(() => {
        measureFrame = 0;
        if (current.current.fitContent && !current.current.onContentSize)
          current.current.onContentHeight?.(Math.ceil(body.offsetHeight));
      });
    };
    const contentObserver = new ResizeObserver(() => {
      if (!current.current.onContentSize) scheduleMeasure();
    });
    scheduleMeasure();
    let disposed = false,
      token: string | undefined;
    let environment: ReturnType<typeof createWidgetEnvironment> | undefined,
      unsubscribe: (() => void) | undefined,
      unsubscribeVisibility: (() => void) | undefined;
    let view: ReturnType<typeof widgetRuntimeView> | undefined;
    let widgetScene: ReturnType<typeof mountWidgetScene> | undefined;
    let nativeTools: ReturnType<typeof createWidgetNativeTools> | undefined;
    let hostVisible = true;
    const handlers = new Map<string, Set<(...args: any[]) => void>>();
    const fail = (error: unknown) => {
      if (!disposed)
        current.current.onFailure(
          error instanceof Error ? error.message : String(error),
        );
    };
    const emit = (channel: string, value: unknown) => {
      if (disposed) return;
      const subscribers = handlers.get(channel);
      if (!subscribers?.size) return;
      // The DOM transport must give widget code its own snapshot, just as Electron IPC does.
      const payload = structuredClone(value);
      for (const listener of subscribers) listener({}, payload);
    };
    const ownsRuntimeSession = captureDesktopRequestScope();
    const speechSource = props.speechSource;
    const publishSpeechLevel = () => {
      const { state, visible } = current.current;
      if (!hostVisible || !visible || !ownsRuntimeSession()) return;
      const sample = speechSource?.sample(state);
      if (sample) emit('appearance-shell:speech-level', sample);
    };
    const unsubscribeSpeech = speechSource?.subscribe(publishSpeechLevel);
    let media: ReturnType<typeof createWidgetMediaSources> | undefined;
    const workspace = createWidgetWorkspaceBridge(() => {
      const { state, bridge, visible } = current.current;
      return {
        state, visible: hostVisible && visible,
        onAction: action => {
          if (action.type === 'notificationAction') current.current.onNotificationAction?.(action);
          else if (!current.current.effects.handle(action)) bridge?.onAction(action);
        },
        onRequest: async (request, context) => {
          // A projection may disappear mid-call. Only the controller owns jobs.
          if (request.method === 'service' || request.method === 'ai') throw Error('widget_controller_required');
          if (!bridge?.onRequest) throw Error('workspace_unavailable');
          return bridge.onRequest(request, context);
        },
        onCancelRequest: bridge?.onCancelRequest,
        onRequestComplete: bridge?.onRequestComplete,
      };
    }, emit);
    const refresh = () => {
      workspace.refresh();
      const visible = hostVisible && current.current.visible;
      current.current.effects.setVisible(visible);
      view?.setVisible(visible);
      media?.prune();
      nativeTools?.update(current.current.state, visible);
    };
    const send = (channel: string, value: any) => {
      if (disposed) return;
      if (workspace.send(channel, value) || nativeTools?.send(channel, value)) return;
      if (channel === "appearance-shell:storage" && token)
        void window.electronAPI
          .embeddedWidgetStorage(token, value.request)
          .then((snapshot) =>
            emit("appearance-shell:storage-result", {
              requestId: value.requestId,
              snapshot,
            }),
          )
          .catch((error) =>
            emit("appearance-shell:storage-result", {
              requestId: value.requestId,
              error: String(error.message),
            }),
          );
      if (channel === "appearance-shell:failed") fail(value?.message ?? value);
    };
    runtime.current = {
      measure: scheduleMeasure,
      resize: size => environment?.resize(size),
      publishSpeechLevel,
      refresh,
      emit: (channel, value) =>
        emit(
          channel,
          channel === "appearance-shell:visibility"
            ? hostVisible && value === true
            : value,
        ),
    };
    void (async () => {
      const prepared = await window.electronAPI.prepareEmbeddedWidget({
        scope: props.scope,
        instanceId: props.instanceId,
        preview: props.preview,
      });
      token = prepared.token;
      hostVisible = prepared.hostVisible;
      if (disposed) {
        void window.electronAPI.releaseEmbeddedWidget(token);
        return;
      }
      if (prepared.channelPeer) {
        if (prepared.widget) widgetScene = mountWidgetScene(element, prepared.widget, prepared.nativeToken
          ? (field, json) => void window.electronAPI.sendWidgetNativeCommand(prepared.nativeToken!,
            { channel: 'widget-scene', value: { field, json } }).catch(() => {}) : undefined);
        element.dataset.effectPeer = prepared.channelPeer;
        element.ownerDocument.dispatchEvent(new Event('chatter-widget-layout'));
      }
      setAssets({ base: prepared.assetBase, files: prepared.assets });
      nativeTools = createWidgetNativeTools(prepared.nativeToken, emit, id => {
        workspace.send('appearance-shell:action', { type: 'toolAction', action: 'focus', id });
      });
      refresh();
      unsubscribe = window.electronAPI.onEmbeddedWidgetStorage((event) => {
        if (event.token === token)
          emit("appearance-shell:storage-changed", event.snapshot);
      });
      unsubscribeVisibility = window.electronAPI.onEmbeddedWidgetVisibility?.(
        (event) => {
          if (event.token === token) {
            hostVisible = event.visible;
            refresh();
            emit(
              "appearance-shell:visibility",
              hostVisible && current.current.visible,
            );
            publishSpeechLevel();
          }
        },
      );
      environment = createWidgetEnvironment(
        element,
        shadow,
        body,
        prepared.assetBase,
        prepared.assets,
        fail,
        !!current.current.onContentSize,
        current.current.hostSize,
      );
      // Native widgets have no chat history. Only workspace widgets need
      // Markdown reference checks for access to message images.
      const [{ createWidgetSdk }, permissions] = await Promise.all([
        import("virtual:widget-sdk"),
        props.bridge && import("../lib/appearance-media"),
      ]);
      if (disposed) return;
      media = createWidgetMediaSources({
        isAllowed: permissions?.appearanceImageRequestAllowed ?? (() => false),
        getState: () => current.current.state,
        resolveImageUrl,
        resolvePendingImage: id => current.current.bridge?.resolvePendingImage?.(id) ?? null,
        onChange: () => emit('appearance-shell:state', { ...current.current.state }),
      });
      const { api: mediaApi } = media;
      const bridge = {
        contextBridge: {
          exposeInMainWorld: (name: string, api: unknown) => {
            environment!.window[name] = name === 'chatter' ? { ...api as object, ...mediaApi,
              publishWidgetField: widgetScene?.publish } : api;
          },
        },
        ipcRenderer: {
          on: (name: string, listener: (...args: any[]) => void) => {
            if (!handlers.has(name)) handlers.set(name, new Set());
            handlers.get(name)!.add(listener);
          },
          send,
        },
      };
      const components = { useSyncExternalStoreWithSelector };
      const { WidgetReplica, ...sdk } = createWidgetSdk(
        environment.window,
        environment.document,
        React,
        ReactDOM,
        ReactDOMClient,
        ReactJSX,
        bridge,
        components,
      );
      sdk.installThemeEffectsRuntime();
      current.current.onPreviewToken?.(prepared.token);
      view = widgetRuntimeView(prepared.viewKey, prepared.token, fail);
      view.setVisible(hostVisible && current.current.visible);
      const ui = { ...sdk, ...view.api };
      for (const [name, load] of Object.entries(optionalComponents)) {
        const Control = React.lazy(async () => {
          Object.assign(components, await load());
          return { default: sdk[name] };
        });
        // A preview capture must wait for the entire tree. In live widgets only
        // the new control should suspend, leaving the rest visible and focused.
        ui[name] = props.onReady ? Control : (controlProps: object) => (
          <React.Suspense fallback={null}><Control {...controlProps} /></React.Suspense>
        );
      }
      const loadView = async () => {
        if (prepared.isolated) {
          for (const [file, css] of Object.entries(props.project.files)) if (file.endsWith('.css')) environment!.style(css);
          return view!.projection.component(ui, sdk.useWidget);
        }
        const modules = new Map<string, any>([
          ["react", { ...React, default: React, __esModule: true }],
          ["@chatter/ui", ui],
          ["react-dom", ReactDOM], ["react-dom/client", ReactDOMClient],
          ["react/jsx-runtime", ReactJSX], ["react/jsx-dev-runtime", { ...ReactJSX, jsxDEV: ReactJSX.jsx }],
        ]);
        await Promise.all(
          prepared.imports.map(async (name: string) => {
            if (modules.has(name)) return;
            if (!libraries[name])
              throw Error("widget_import_unavailable: " + name);
            const value = await libraries[name]();
            modules.set(name, {
              ...value,
              default: "default" in value ? value.default : value,
              __esModule: true,
            });
          }),
        );
        const { default: mount } = await import(/* @vite-ignore */ prepared.url);
        if (disposed) return;
        const result = mount(environment!.window, environment!.document, {
          module: (name: string) => modules.get(name),
          style: environment!.style,
        });
        return result.Component;
      };
      const Component = await loadView();
      if (disposed || !Component) return;
      const Content = prepared.isolated ? view.projection.Content : view.Content;
      const viewNode = <WidgetErrorBoundary fail={fail}>
        <WidgetReplica.Provider value={true}>
          <React.Suspense fallback={null}><Content><Component /></Content></React.Suspense>
        </WidgetReplica.Provider>
      </WidgetErrorBoundary>;
      setContent({ view: viewNode, primary: ReactDOM.createPortal(
        <WidgetErrorBoundary fail={fail}>
          <React.Suspense fallback={null}>
            <Content>
              <Component />
              <WidgetRuntimeReady ready={() => {
                if (disposed || element.hasAttribute("data-widget-ready")) return;
                view?.ready();
                element.dataset.widgetReady = "";
              }} />
              {props.onReady && <WidgetReady onReady={() => current.current.onReady?.()} />}
            </Content>
          </React.Suspense>
        </WidgetErrorBoundary>,
        body,
        prepared.token,
      ) });
      emit("appearance-shell:state", current.current.state);
      publishSpeechLevel();
      emit(
        "appearance-shell:visibility",
        hostVisible && current.current.visible,
      );
    })().catch(fail);
    return () => {
      contentMeasure?.close();
      contentObserver.disconnect();
      cancelAnimationFrame(measureFrame);
      environment?.dispose();
      disposed = true;
      workspace.dispose();
      unsubscribeSpeech?.();
      nativeTools?.dispose();
      current.current.onPreviewToken?.(undefined);
      view?.dispose();
      delete element.dataset.widgetReady;
      widgetScene?.dispose();
      if (element.dataset.effectPeer) {
        delete element.dataset.effectPeer;
        element.ownerDocument.dispatchEvent(new Event('chatter-widget-layout'));
      }
      media?.dispose();
      unsubscribe?.();
      unsubscribeVisibility?.();
      handlers.clear();
      if (token)
        void window.electronAPI.releaseEmbeddedWidget(token).catch(() => {});
      runtime.current = undefined;
    };
  }, [props.scope, props.instanceId, props.project, props.speechSource, props.preview?.version, !!props.bridge]);
  React.useEffect(() => {
    for (const [key, value] of Object.entries(
      state.widget?.palette ?? {},
    ))
      host.current?.style.setProperty(key, value);
    runtime.current?.refresh();
    runtime.current?.emit("appearance-shell:state", state);
    runtime.current?.publishSpeechLevel();
  }, [state]);
  React.useLayoutEffect(() => {
    if (props.hostSize) runtime.current?.resize(props.hostSize);
  }, [props.hostSize]);
  React.useLayoutEffect(() => {
    if (host.current?.dataset.effectPeer) host.current.ownerDocument.dispatchEvent(new Event('chatter-widget-layout'));
  }, [props.visible]);
  React.useLayoutEffect(() => { runtime.current?.measure(); }, [props.fitContent, props.visible, !!props.onContentHeight, !!props.onContentSize]);
  React.useEffect(
    () => { runtime.current?.refresh(); runtime.current?.emit("appearance-shell:visibility", props.visible); runtime.current?.publishSpeechLevel(); },
    [props.visible],
  );
  return (
    <>
      <div
        ref={host}
        data-appearance-part={props.visible && !props.preview ? "widget" : undefined}
        data-embedded-widget
        data-fit-content={props.fitContent || undefined}
        data-fill-shape={props.fillShape || undefined}
        style={{ width: "100%", height: "100%", minWidth: 0, minHeight: 0 }}
      />
      {content?.primary}
      {content && props.projections?.(<Projection source={host}>{content.view}</Projection>)}
    </>
  );
}

// Only the clipped view is repeated on a neighbouring display. Its module,
// SDK, subscription, channel identity and action handlers belong to the primary.
function Projection({ source, children }: React.PropsWithChildren<{source: React.RefObject<HTMLDivElement | null>}>) {
  const host = React.useRef<HTMLDivElement>(null);
  const [body, setBody] = React.useState<HTMLElement>();
  React.useLayoutEffect(() => {
    const origin = source.current?.shadowRoot;
    const element = host.current!;
    if (!origin) return;
    const shadow = element.shadowRoot ?? element.attachShadow({ mode: 'open' });
    const target = element.ownerDocument.createElement('div');
    target.className = 'widget-body';
    const refresh = () => {
      element.style.cssText = source.current?.style.cssText ?? '';
      for (const style of Array.from(shadow.children)) if (style.tagName === 'STYLE') style.remove();
      for (const style of Array.from(origin.children)) if (style.tagName === 'STYLE') shadow.appendChild(style.cloneNode(true));
    };
    refresh();
    shadow.appendChild(target);
    setBody(target);
    const observer = new MutationObserver(refresh);
    observer.observe(origin, { childList: true });
    observer.observe(source.current!, { attributes: true, attributeFilter: ['style'] });
    return () => { observer.disconnect(); shadow.replaceChildren(); };
  }, [source]);
  return <div ref={host} data-embedded-widget data-fill-shape>{body && ReactDOM.createPortal(children, body)}</div>;
}
