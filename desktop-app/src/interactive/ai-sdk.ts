import { useCallback, useEffect, useRef, useState } from 'react';
import { useChatterState } from './chatter-state';
import type { SettingsResult } from './settings-store';
import type {
  ThemeDecisionOptions,
  ThemeDecisionResult,
  ThemeAgentOptions,
  ThemeImageOptions,
  ThemeAgentResult,
  ThemeGeneratedImage,
  ThemeAiEvent,
} from '../main/theme-ai-types';
export type {
  ThemeDecisionOptions,
  ThemeDecisionResult,
  ThemeAgentOptions,
  ThemeImageOptions,
  ThemeAgentResult,
  ThemeGeneratedImage,
  ThemeAiEvent,
} from '../main/theme-ai-types';

type Snapshot<T> = {
  running: boolean;
  text: string;
  reasoning: string;
  status: string;
  result: T | null;
  error: string | null;
};
const empty = <T>(): Snapshot<T> => ({
  running: false,
  text: '',
  reasoning: '',
  status: 'idle',
  result: null,
  error: null,
});
let sequence = 0;
function useAiOperation<P, T>(method: 'runAgent' | 'generateImage' | 'runDecision') {
  const scope = useChatterState()?.scopeId;
  const [state, setState] = useState<Snapshot<T>>(empty);
  const latest = useRef(state),
    active = useRef<{
      key: string;
      scope: string;
      resolve: (value: SettingsResult<T>) => void;
    } | null>(null);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const mounted = useRef(true),
    timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const publish = useCallback((value: Snapshot<T>, immediate = false) => {
    latest.current = value;
    if (immediate) {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      if (mounted.current) setState(value);
    } else if (!timer.current)
      timer.current = setTimeout(() => {
        timer.current = null;
        if (mounted.current) setState(latest.current);
      }, 32);
  }, []);
  const stop = useCallback(() => {
    const job = active.current;
    if (!job) return;
    active.current = null;
    (window as any).chatter?.cancelAiRequest(job.key);
    job.resolve({ ok: false, error: 'ai_canceled' });
    publish({ ...latest.current, running: false, status: 'canceled', error: 'ai_canceled' }, true);
  }, [publish]);
  useEffect(() => {
    mounted.current = true;
    publish(empty<T>(), true);
    return () => {
      mounted.current = false;
      stop();
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
    };
  }, [scope, stop, publish]);
  const run = useCallback(
    (params: P): Promise<SettingsResult<T>> => {
      const bridge = (window as any).chatter;
      if (!scope || !bridge?.[method])
        return Promise.resolve({ ok: false, error: 'ai_unavailable' });
      if (active.current) return Promise.resolve({ ok: false, error: 'ai_busy' });
      const key = 'ai-sdk-' + ++sequence;
      publish({ ...empty<T>(), running: true, status: 'running' }, true);
      return new Promise((resolve) => {
        const job = { key, scope, resolve };
        active.current = job;
        const current = () =>
          mounted.current && active.current === job && currentScope.current === scope;
        const progress = (event: ThemeAiEvent) => {
          if (!current()) return;
          const next = { ...latest.current };
          if (event.type === 'text') next.text += event.text;
          else if (event.type === 'reasoning') next.reasoning += event.text;
          else next.status = event.text;
          publish(next);
        };
        void Promise.resolve()
          .then(() => {
            if (!current()) throw new Error('ai_canceled');
            return bridge[method](params, progress, key) as Promise<T>;
          })
          .then((result) => {
            if (!current()) return;
            active.current = null;
            publish(
              {
                ...latest.current,
                result,
                running: false,
                status: 'done',
                text:
                  method === 'runAgent' ? (result as ThemeAgentResult).text : latest.current.text,
              },
              true,
            );
            resolve({ ok: true, value: result });
          })
          .catch((reason) => {
            if (!current()) return;
            active.current = null;
            const error = String(reason?.message ?? 'ai_failed');
            publish({ ...latest.current, running: false, status: 'error', error }, true);
            resolve({ ok: false, error });
          });
      });
    },
    [scope, method, publish],
  );
  const clear = useCallback(() => {
    stop();
    publish(empty<T>(), true);
  }, [stop, publish]);
  return { ...state, ready: !!scope, run, stop, clear };
}

/** Independent text/reasoning generation. Starts only when run() is called. */
export function useAgent() {
  return useAiOperation<ThemeAgentOptions, ThemeAgentResult>('runAgent');
}
/** Generate an owned image asset; the theme chooses where and how to use it. */
export function useImageGenerator() {
  const { run, result, ...state } = useAiOperation<ThemeImageOptions, ThemeGeneratedImage>(
    'generateImage',
  );
  return { ...state, image: result, generate: run };
}

/** Explicit predicate inference; probabilities are independent, not a normalized choice. */
export function useDecision(){
 const decision=useAiOperation<ThemeDecisionOptions,ThemeDecisionResult>('runDecision');
 return {...decision,probabilities:Object.fromEntries(decision.result?.answers.map(answer=>[answer.id,answer.probability])??[])};
}
