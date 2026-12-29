import * as React from 'react';
import { useChatterState } from './chatter-state';
import { WidgetReplica } from './widget-definition';
import { useThemeEffects } from './effects-sdk';
import { matchesRuntimeResource, type RuntimeOperation, type RuntimeResourceEvent, type RuntimeServiceContext } from '../main/runtime-services-types';
export type { RuntimeOperation } from '../main/runtime-services-types';
let sequence = 0;

export type RuntimeToolOptions = { scope?: RuntimeServiceContext };
export type RuntimeToolResourceOptions = RuntimeToolOptions & { intervalMs?: number; enabled?: boolean; live?: boolean };
/** Any live Chatter tool, using its original JSON arguments and existing tool approval settings. */
function useRuntimeCall<T = unknown>(operation: RuntimeOperation, identity: string, requestedScope?: RuntimeServiceContext) {
  const appearance = useChatterState({ select: s => ({
    scopeId: s.scopeId, widget: !!s.widget,
    conversation: (requestedScope ?? (s.widget ? 'account' : 'chat')) === 'chat' ? s.conversation : undefined,
    activeChatId: !s.conversation ? s.activeChatId : null,
  }) });
  const scope = appearance?.scopeId;
  const conversation = appearance?.conversation;
  const widget = Boolean(appearance?.widget);
  const context = requestedScope ?? (widget ? 'account' : 'chat');
  const viewId = context === 'account' ? null : conversation?.viewId ?? 'main';
  const chatId = context === 'account' ? null : conversation ? conversation.chatId : appearance?.activeChatId ?? null;
  const token = React.useMemo(() => Symbol(), [scope, viewId, chatId, widget, operation, identity, context, requestedScope]);
  const owner = React.useRef(token);
  owner.current = token;
  const mounted = React.useRef(true);
  const active = React.useRef<{ id: string; token: symbol; detachSignal: () => void } | null>(null);
  const [state, setState] = React.useState({
    token,
    running: false,
    data: undefined as T | undefined,
    error: null as string | null,
  });

  const stop = React.useCallback(() => {
    const current = active.current;
    if (current?.token !== token) return;
    active.current = null;
    current.detachSignal();
    (window as any).chatter.cancelServiceRequest(current.id);
    if (mounted.current && owner.current === token) {
      setState(previous => previous.token === token ? { ...previous, running: false, error: null } : previous);
    }
  }, [token]);

  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stop();
    };
  }, [stop]);

  const run = React.useCallback(
    async (params: Record<string, unknown> = {}, signal?: AbortSignal) => {
      if (signal?.aborted || !mounted.current || owner.current !== token) return { ok: false as const, error: 'runtime_canceled' };
      if (!scope) return { ok: false as const, error: 'runtime_unavailable' };
      const previous = active.current;
      if (previous?.token === token) return { ok: false as const, error: 'runtime_busy' };
      if (previous) {
        previous.detachSignal();
        (window as any).chatter.cancelServiceRequest(previous.id);
      }

      const id = 'runtime-sdk-' + ++sequence;
      const onAbort = () => { if (active.current === request) stop(); };
      const request = { id, token, detachSignal: () => signal?.removeEventListener('abort', onAbort) };
      active.current = request;
      signal?.addEventListener('abort', onAbort, { once: true });
      setState(current => ({
        token,
        running: true,
        data: current.token === token ? current.data : undefined,
        error: null,
      }));
      const ownsRequest = () => active.current === request && owner.current === token && mounted.current;
      try {
        const data = (await (window as any).chatter.callService(operation, params, id, widget ? context : requestedScope)) as T;
        if (!ownsRequest()) return { ok: false as const, error: 'runtime_canceled' };
        setState({ token, running: false, data, error: null });
        return { ok: true as const, value: data };
      } catch (reason: any) {
        if (!ownsRequest()) return { ok: false as const, error: 'runtime_canceled' };
        const error = String(reason?.message ?? 'runtime_service_failed');
        setState(current => ({ ...current, running: false, error }));
        return { ok: false as const, error };
      } finally {
        request.detachSignal();
        if (active.current === request) active.current = null;
      }
    },
    [operation, scope, token, widget, context, requestedScope, stop],
  );

  const current = state.token === token;
  return { data: current ? state.data : undefined, error: current ? state.error : null, running: current && state.running, run, stop };
}
export function useRuntimeAction<T = unknown>(operation: RuntimeOperation, options: RuntimeToolOptions = {}) {
  return useRuntimeCall<T>(operation, '', options.scope);
}
export function useRuntimeResource<T = unknown>(
  operation: RuntimeOperation,
  params: Record<string, unknown> = {},
  options: RuntimeToolResourceOptions = {},
) {
  const key = JSON.stringify(params),
    action = useRuntimeCall<T>(operation, key, options.scope),
    visible = useThemeEffects().visible;
  const [paused, setPaused] = React.useState(false);
  const refreshCurrent = React.useRef<(() => void) | null>(null);
  const [revision, retry] = React.useReducer((n) => n + 1, 0);
  React.useEffect(() => {
    if (paused || options.enabled === false || !visible) return;
    const query = JSON.parse(key) as Record<string, unknown>;
    let disposed = false;
    let reading = false;
    let readAgain = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function clearTimer() {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    }
    function schedule(delay: number) {
      clearTimer();
      timer = setTimeout(refresh, delay);
    }
    function refresh() {
      if (disposed) return;
      clearTimer();
      if (reading) {
        readAgain = true;
        return;
      }
      reading = true;
      void action.run(query).finally(() => {
        reading = false;
        if (disposed) return;
        if (readAgain) {
          readAgain = false;
          schedule(0);
        } else if (options.intervalMs !== undefined && Number.isFinite(options.intervalMs) && options.intervalMs > 0) {
          schedule(options.intervalMs);
        }
      });
    }

    const unsubscribe = options.live ? (window as any).chatter?.subscribeRuntimeResources?.((event: RuntimeResourceEvent) => {
      if (disposed || !matchesRuntimeResource(event, operation, query)) return;
      if (reading) readAgain = true;
      else schedule(0);
    }) : undefined;
    refreshCurrent.current = refresh;
    refresh();
    return () => {
      disposed = true;
      refreshCurrent.current = null;
      unsubscribe?.();
      clearTimer();
      action.stop();
    };
  }, [
    paused, operation, key, options.enabled, options.intervalMs, options.live,
    visible, revision, action.run, action.stop,
  ]);
  return {
    ...action,
    stop: () => {
      setPaused(true);
      action.stop();
    },
    refresh: () => {
      setPaused(false);
      if (refreshCurrent.current) refreshCurrent.current();
      else retry();
    },
    loading: action.running && action.data === undefined,
  };
}
/** Local time requires no network/model and stops its timer on unmount. */
export function useClock(intervalMs = 1000) {
  const [now, setNow] = React.useState(() => new Date());
  const visible = useThemeEffects().visible;
  React.useEffect(() => {
    if (!visible) return;
    setNow(new Date());
    const timer = setInterval(
      () => setNow(new Date()),
      Number.isFinite(intervalMs) && intervalMs > 0 ? Math.max(1, intervalMs) : 1000,
    );
    return () => clearInterval(timer);
  }, [intervalMs, visible]);
  return now;
}

/** Geometry is owned by Chatter; content can choose a compact layout. */
export function useWidget() {
  return useChatterState({ select: s => s.widget });
}

export type WidgetProperties = Record<string, unknown>;
export type WidgetRegion = {
  id: string;
  rect: { x: number; y: number; width: number; height: number };
  properties?: WidgetProperties;
};

// One publisher per field in the widget root. Stable JSON skips unchanged React renders.
function useWidgetField(field: 'properties' | 'regions', value: WidgetProperties | WidgetRegion[]) {
  const publish = React.useContext(WidgetReplica) ? undefined : (window as any).chatter?.publishWidgetField;
  const json = publish && JSON.stringify(value);
  React.useLayoutEffect(() => {
    publish?.(field, json);
  }, [publish, field, json]);
  React.useLayoutEffect(() => () => publish?.(field, null), [publish, field]);
}

/** Public JSON for the visible widget. Keep private data out of this object. */
export function useProperties(properties: WidgetProperties) {
  useWidgetField('properties', properties);
}

/** Rectangles use widget-local CSS pixels. Keep id stable across updates. */
export function useRegions(regions: WidgetRegion[]) {
  useWidgetField('regions', regions);
}

/** The live catalog includes original descriptions and argument schemas. */
export function useToolCatalog(options: RuntimeToolOptions = {}) {
  return useRuntimeResource<{
    tools: import('../main/runtime-services-types').RuntimeToolDefinition[];
  }>('tools.list', {}, options);
}
export const useTool = useRuntimeAction;
export const useToolResource = useRuntimeResource;
