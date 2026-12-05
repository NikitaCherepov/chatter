import * as React from 'react';
import { useChatterState } from './chatter-state';
import { useThemeEffects } from './effects-sdk';
import { type RuntimeOperation } from '../main/runtime-services-types';
export type { RuntimeOperation } from '../main/runtime-services-types';
let sequence = 0;
/** Any live Chatter tool, using its original JSON arguments and existing tool approval settings. */
function useRuntimeCall<T = unknown>(operation: RuntimeOperation, identity: string) {
  const scope = useChatterState()?.scopeId,
    token = JSON.stringify([scope, operation, identity]),
    owner = React.useRef(token);
  owner.current = token;
  const [state, setState] = React.useState({
    running: false,
    data: undefined as T | undefined,
    error: null as string | null,
  });
  const active = React.useRef<string | null>(null),
    mounted = React.useRef(true);
  const stop = React.useCallback(() => {
    const id = active.current;
    active.current = null;
    if (id) {
      (window as any).chatter.cancelServiceRequest(id);
      if (mounted.current) setState((s) => ({ ...s, running: false, error: null }));
    }
  }, []);
  React.useEffect(() => {
    mounted.current = true;
    setState({ running: false, data: undefined, error: null });
    return () => {
      mounted.current = false;
      stop();
    };
  }, [token, stop]);
  const run = React.useCallback(
    async (params: Record<string, unknown> = {}) => {
      if (active.current) return { ok: false as const, error: 'runtime_busy' };
      if (!scope) return { ok: false as const, error: 'runtime_unavailable' };
      const id = 'runtime-sdk-' + ++sequence;
      active.current = id;
      setState((s) => ({ ...s, running: true, error: null }));
      try {
        const data = (await (window as any).chatter.callService(operation, params, id)) as T;
        if (active.current !== id || owner.current !== token || !mounted.current)
          return { ok: false as const, error: 'runtime_canceled' };
        setState({ running: false, data, error: null });
        return { ok: true as const, value: data };
      } catch (reason: any) {
        const error = String(reason?.message ?? 'runtime_service_failed');
        if (active.current === id && mounted.current && owner.current === token)
          setState((s) => ({ ...s, running: false, error }));
        return { ok: false as const, error };
      } finally {
        if (active.current === id) active.current = null;
      }
    },
    [operation, scope, token],
  );
  return { ...state, run, stop };
}
export function useRuntimeAction<T = unknown>(operation: RuntimeOperation) {
  return useRuntimeCall<T>(operation, '');
}
export function useRuntimeResource<T = unknown>(
  operation: RuntimeOperation,
  params: Record<string, unknown> = {},
  options: { intervalMs?: number; enabled?: boolean } = {},
) {
  const key = JSON.stringify(params),
    action = useRuntimeCall<T>(operation, key),
    visible = useThemeEffects().visible;
  const [paused, setPaused] = React.useState(false),
    [revision, reload] = React.useReducer((n) => n + 1, 0);
  React.useEffect(() => {
    if (paused || options.enabled === false || !visible) return;
    let disposed = false,
      timer: ReturnType<typeof setTimeout> | undefined;
    const update = async () => {
      await action.run(JSON.parse(key));
      if (!disposed && Number.isFinite(options.intervalMs) && Number(options.intervalMs) > 0)
        timer = setTimeout(update, Number(options.intervalMs));
    };
    void update();
    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      action.stop();
    };
  }, [
    paused,
    operation,
    key,
    options.enabled,
    options.intervalMs,
    visible,
    revision,
    action.run,
    action.stop,
  ]);
  return {
    ...action,
    error: action.error,
    stop: () => {
      setPaused(true);
      action.stop();
    },
    refresh: () => {
      setPaused(false);
      reload();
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
  return useChatterState()?.widget;
}

/** The live catalog includes original descriptions and argument schemas. */
export function useToolCatalog() {
  return useRuntimeResource<{
    tools: import('../main/runtime-services-types').RuntimeToolDefinition[];
  }>('tools.list');
}
export const useTool = useRuntimeAction;
export const useToolResource = useRuntimeResource;
