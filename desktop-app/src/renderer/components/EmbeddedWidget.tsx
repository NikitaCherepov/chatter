import * as React from "react";
import * as ReactDOM from "react-dom";
import * as ReactDOMClient from "react-dom/client";
import * as ReactJSX from "react/jsx-runtime";
import { createWidgetSdk } from "virtual:widget-sdk";
import type { AppearanceProject } from "../lib/appearance-project";
import type { AppearanceShellState } from "../../main/appearance-shell-types";
import { createWidgetWorkspaceBridge, readRuntimeRequest, type WidgetWorkspace } from "../lib/widget-workspace";
import { appearanceSpeechLevel, type WidgetSpeechSource } from '../lib/appearance-speech';
import { ttsSubscribePlaybackLevel } from '../lib/tts';
import { createWidgetMediaSources } from "../lib/widget-media";
import { captureDesktopRequestScope, onRuntimeResourceUpdate, resolveImageUrl } from "../lib/api";
import { useWidgetEffectsBridge } from "../lib/use-theme-effects";
import { createWidgetNativeTools } from "../lib/widget-native-tools";
import { themeNotifications } from "./NotificationHost";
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
class WidgetErrorBoundary extends React.Component<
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
  bridge?: WidgetWorkspace;
  visible: boolean;
  onFailure: (message: string) => void;
  onReady?: () => void;
  fitContent?: boolean;
  fillShape?: boolean;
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
  const [content, setContent] = React.useState<React.ReactPortal | null>(null);
  const [ready, setReady] = React.useState(false);
  React.useEffect(() => { if (ready) current.current.onReady?.(); }, [ready, content]);
  const runtime = React.useRef<{
    emit: (channel: string, value: unknown) => void;
    measure: () => void;
    publishSpeechLevel: () => void;
    refresh: () => void;
  }>(undefined);
  React.useEffect(() => {
    const element = host.current!;
    const shadow = element.shadowRoot ?? element.attachShadow({ mode: "open" });
    setContent(null);
    setReady(false);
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
        contentObserver.observe(body);
      }
      if (!measureFrame) measureFrame = requestAnimationFrame(() => {
        measureFrame = 0;
        if (current.current.fitContent && !current.current.onContentSize)
          current.current.onContentHeight?.(Math.ceil(body.offsetHeight));
      });
    };
    const contentObserver = new ResizeObserver(() => {
      if (!current.current.onContentSize) scheduleMeasure();
    });
    if (current.current.onContentSize) scheduleMeasure();
    else contentObserver.observe(body);
    let disposed = false,
      token: string | undefined;
    let environment: ReturnType<typeof createWidgetEnvironment> | undefined,
      unsubscribe: (() => void) | undefined,
      unsubscribeVisibility: (() => void) | undefined;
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
      const sample = speechSource ? speechSource.sample(state) : appearanceSpeechLevel(state);
      if (sample) emit('appearance-shell:speech-level', sample);
    };
    const unsubscribeSpeech = (speechSource?.subscribe ?? ttsSubscribePlaybackLevel)(publishSpeechLevel);
    const unsubscribeResources = onRuntimeResourceUpdate(event => {
      const { state, visible } = current.current;
      if (hostVisible && visible && state.scopeId) emit('appearance-shell:runtime-resource', { scopeId: state.scopeId, event });
    });
    const media = createWidgetMediaSources({
      getState: () => current.current.state,
      resolveImageUrl,
      resolvePendingImage: id => current.current.bridge?.resolvePendingImage?.(id) ?? null,
      onChange: () => emit('appearance-shell:state', { ...current.current.state }),
    });
    const workspace = createWidgetWorkspaceBridge(() => {
      const { state, bridge, visible } = current.current;
      return {
        state, visible: hostVisible && visible,
        onAction: action => {
          if (action.type === 'notificationAction') themeNotifications.execute(action);
          else if (!current.current.effects.handle(action)) bridge?.onAction(action);
        },
        onRequest: async (request, context) => {
          if (request.method === 'service' && !ownsRuntimeSession()) throw Error('runtime_scope_changed');
          let result;
          if (bridge?.onRequest) result = await bridge.onRequest(request, context);
          else if (request.method === 'ai' || request.method === 'service')
            result = await readRuntimeRequest(request, context, state.activeChatId, 'widget');
          else throw Error('workspace_unavailable');
          if (request.method === 'service' && !ownsRuntimeSession()) throw Error('runtime_scope_changed');
          return result;
        },
        onCancelRequest: bridge?.onCancelRequest,
        onRequestComplete: bridge?.onRequestComplete,
      };
    }, emit);
    const refresh = () => {
      workspace.refresh();
      const visible = hostVisible && current.current.visible;
      current.current.effects.setVisible(visible);
      media.prune();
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
      );
      const bridge = {
        contextBridge: {
          exposeInMainWorld: (name: string, api: unknown) => {
            environment!.window[name] = name === 'chatter' ? { ...api as object, ...media.api } : api;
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
      const sdk = createWidgetSdk(
        environment.window,
        environment.document,
        React,
        ReactDOM,
        ReactDOMClient,
        ReactJSX,
        bridge,
      );
      sdk.installThemeEffectsRuntime();
      const modules = new Map<string, any>([
        ["react", { ...React, default: React, __esModule: true }],
        ["@chatter/ui", sdk],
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
      const result = mount(environment.window, environment.document, {
        module: (name: string) => modules.get(name),
        style: environment.style,
      });
      if (result.Component) {
        setContent(ReactDOM.createPortal(
          <WidgetErrorBoundary fail={fail}>
            <result.Component />
          </WidgetErrorBoundary>,
          body,
          prepared.token,
        ));
      } else {
        const parsed = new DOMParser().parseFromString(
          result.html,
          "text/html",
        );
        parsed.querySelectorAll("style").forEach((node) => {
          environment!.style(node.textContent ?? "");
          node.remove();
        });
        parsed.querySelectorAll("*").forEach((node) => {
          for (const attr of [...node.attributes])
            if (attr.name.startsWith("on")) node.removeAttribute(attr.name);
        });
        for (const attribute of [...parsed.body.attributes])
          body.setAttribute(attribute.name, attribute.value);
        body.classList.add("widget-body");
        body.innerHTML = parsed.body.innerHTML;
        result.run?.call(environment.window, body);
        environment.window.dispatchEvent(new Event("load"));
        shadow.dispatchEvent(new Event("DOMContentLoaded"));
      }
      emit("appearance-shell:state", current.current.state);
      publishSpeechLevel();
      emit(
        "appearance-shell:visibility",
        hostVisible && current.current.visible,
      );
      setReady(true);
    })().catch(fail);
    return () => {
      contentMeasure?.close();
      contentObserver.disconnect();
      cancelAnimationFrame(measureFrame);
      environment?.dispose();
      disposed = true;
      workspace.dispose();
      unsubscribeResources();
      unsubscribeSpeech();
      nativeTools?.dispose();
      media.dispose();
      unsubscribe?.();
      unsubscribeVisibility?.();
      handlers.clear();
      if (token)
        void window.electronAPI.releaseEmbeddedWidget(token).catch(() => {});
      runtime.current = undefined;
    };
  }, [props.scope, props.instanceId, props.project, props.speechSource, props.preview?.version]);
  React.useEffect(() => {
    for (const [key, value] of Object.entries(
      state.widget?.palette ?? {},
    ))
      host.current?.style.setProperty(key, value);
    runtime.current?.refresh();
    runtime.current?.emit("appearance-shell:state", state);
    runtime.current?.publishSpeechLevel();
  }, [state]);
  React.useLayoutEffect(() => { runtime.current?.measure(); }, [props.fitContent, props.visible, !!props.onContentHeight, !!props.onContentSize]);
  React.useEffect(
    () => { runtime.current?.refresh(); runtime.current?.emit("appearance-shell:visibility", props.visible); runtime.current?.publishSpeechLevel(); },
    [props.visible],
  );
  return (
    <>
      <div
        ref={host}
        data-embedded-widget
        data-fit-content={props.fitContent || undefined}
        data-fill-shape={props.fillShape || undefined}
        style={{ width: "100%", height: "100%", minWidth: 0, minHeight: 0 }}
      />
      {content}
    </>
  );
}
