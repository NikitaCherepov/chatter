import { useMemo, useCallback, useEffect, useRef, useState } from 'react';
import { useChatterState } from './chatter-state';
import type { SettingsResult } from './settings-store';
import type {
  ThemeDecisionOptions,
  ThemeDecisionResult,
  ThemeAgentOptions,
  ThemeAgentHistory,
  ThemeSessionOperation,
  ThemeImageOptions,
  ThemeAgentResult,
  ThemeGeneratedImage,
  ThemeAiEvent,
} from '../main/theme-ai-types';
export type {
  ThemeAgentSession,
  ThemeAgentTurn,
  ThemeAgentHistory,
  ThemeDecisionOptions,
  ThemeDecisionResult,
  ThemeAgentOptions,
  ThemeTextAgentOptions,
  ThemeImageOptions,
  ThemeAgentResult,
  ThemeGeneratedImage,
  ThemeAiEvent,
} from '../main/theme-ai-types';

type Snapshot<T> = {
  conversation?: string;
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

type ToolAgentResult = {
  result?: unknown;
  status?: string;
  message?: string;
  answer?: unknown;
  aborted?: boolean;
  subagentTrace?: { usage?: unknown };
  tools_granted?: unknown;
  tools_rejected?: unknown;
};

async function runToolAgent(
  params: ThemeAgentOptions,
  call: (operation: string, args: Record<string, unknown>, id: string, scope: 'account' | 'chat') => Promise<unknown>,
  id: string,
  scope: 'account' | 'chat',
): Promise<ThemeAgentResult> {
  for (const option of ['name', 'modelId', 'reasoningLevel', 'maxTokens', 'sessionId', 'requestId'] as const) {
    if (params[option] !== undefined) throw Error('ai_tool_option_unavailable:' + option);
  }
  const { input, systemPrompt, tools, maxLoops } = params;
  if (
    typeof input !== 'string' || !input.trim() ||
    (systemPrompt !== undefined && (typeof systemPrompt !== 'string' || systemPrompt.length > 16384)) ||
    !tools?.every(name => typeof name === 'string' && /^[a-zA-Z0-9_.-]{1,128}$/.test(name)) ||
    (maxLoops !== undefined && (!Number.isInteger(maxLoops) || maxLoops < 1 || maxLoops > 50))
  ) throw Error('ai_invalid_request');
  if (tools.includes('spawn_subagent') || tools.includes('invoke_subagent')) {
    throw Error('ai_recursive_agent_unavailable');
  }
  const output = await call('spawn_subagent', {
    task: input,
    system_prompt: systemPrompt,
    tools: [...new Set(tools)],
    max_loops: maxLoops,
  }, id, scope) as ToolAgentResult | null;
  const reply = (output?.result ?? output) as ToolAgentResult | null;
  if (reply?.status === 'error') throw Error(
    typeof reply.message === 'string' ? reply.message : 'ai_tools_failed',
  );
  if (reply?.status !== 'success' || typeof reply.answer !== 'string') {
    throw Error('ai_invalid_response');
  }
  const names = (value: unknown) =>
    Array.isArray(value) ? value.filter((name): name is string => typeof name === 'string') : [];
  return {
    text: reply.answer,
    aborted: reply.aborted === true,
    usage: reply.subagentTrace?.usage ?? null,
    toolsGranted: names(reply.tools_granted),
    toolsRejected: names(reply.tools_rejected),
  };
}

let sequence = 0;
function useAiOperation<P, T>(method: 'runAgent' | 'generateImage' | 'runDecision') {
  const appearance = useChatterState({ select: s => ({
    scopeId: s.scopeId, widget: !!s.widget, conversation: s.conversation, activeChatId: s.activeChatId,
  }) });
  const scope = appearance?.scopeId;
  const widget = !!appearance?.widget;
  const conversation = JSON.stringify([
    appearance?.conversation?.viewId ?? 'main',
    appearance?.conversation ? appearance.conversation.chatId : appearance?.activeChatId ?? null,
  ]);
  const [state, setState] = useState<Snapshot<T>>(empty);
  const latest = useRef(state),
    active = useRef<{
      conversation?: string;
      cancel: () => void;
      detach: () => void;
      resolve: (value: SettingsResult<T>) => void;
    } | null>(null);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const currentConversation = useRef(conversation);
  currentConversation.current = conversation;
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
    job.detach();
    job.cancel();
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
  useEffect(() => {
    if (active.current?.conversation !== undefined && active.current.conversation !== conversation) stop();
    if (latest.current.conversation !== undefined && latest.current.conversation !== conversation) {
      publish(empty<T>(), true);
    }
  }, [conversation, stop, publish]);
  const run = useCallback(
    (params: P, signal?: AbortSignal): Promise<SettingsResult<T>> => {
      const bridge = (window as any).chatter;
      if (signal?.aborted || !mounted.current || currentScope.current !== scope) {
        return Promise.resolve({ ok: false, error: 'ai_canceled' });
      }
      const options = method === 'runAgent' ? params as ThemeAgentOptions | null : null;
      const usesTools = Array.isArray(options?.tools) && options.tools.length > 0;
      const toolScope = options?.scope ?? (widget ? 'account' : 'chat');
      if (!scope || typeof (usesTools ? bridge?.callService : bridge?.[method]) !== 'function') {
        return Promise.resolve({ ok: false, error: 'ai_unavailable' });
      }
      if (active.current) return Promise.resolve({ ok: false, error: 'ai_busy' });
      const key = 'ai-sdk-' + ++sequence;
      const ownsConversation = usesTools && toolScope === 'chat' ? currentConversation.current : undefined;
      publish({ ...empty<T>(), conversation: ownsConversation, running: true, status: 'running' }, true);
      return new Promise((resolve) => {
        const abort = () => { if (active.current === job) stop(); };
        const job = {
          conversation: ownsConversation,
          cancel: () => usesTools ? bridge.cancelServiceRequest(key) : bridge.cancelAiRequest(key),
          detach: () => signal?.removeEventListener('abort', abort),
          resolve,
        };
        active.current = job;
        signal?.addEventListener('abort', abort, { once: true });
        if (signal?.aborted) { abort(); return; }
        const current = () =>
          mounted.current && active.current === job && currentScope.current === scope &&
          (job.conversation === undefined || job.conversation === currentConversation.current);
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
            if (usesTools && options) {
              if (toolScope !== 'chat' && toolScope !== 'account') throw Error('ai_invalid_request');
              if (toolScope === 'account' && !widget) throw Error('runtime_account_scope_unavailable');
              return runToolAgent(options, (operation, args, requestId, context) =>
                bridge.callService(operation, args, requestId, context), key, toolScope) as Promise<T>;
            }
            return bridge[method](params, progress, key) as Promise<T>;
          })
          .then((result) => {
            if (!current()) return;
            active.current = null;
            job.detach();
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
            if (usesTools && reason?.message === 'runtime_canceled') {
              stop();
              return;
            }
            active.current = null;
            job.detach();
            const error = String(reason?.message ?? 'ai_failed');
            publish({ ...latest.current, running: false, status: 'error', error }, true);
            resolve({ ok: false, error });
          });
      });
    },
    [scope, widget, method, publish, stop],
  );
  const clear = useCallback(() => {
    stop();
    publish(empty<T>(), true);
  }, [stop, publish]);
  const { running, text, reasoning, status, result, error } =
    state.conversation === undefined || state.conversation === conversation ? state : empty<T>();
  return { running, text, reasoning, status, result, error, ready: !!scope, run, stop, clear };
}

/** Independent generation. Pass tool names to run an authorized ad-hoc subagent. */
export function useAgentSessions() {
  const scope = useChatterState({ select: s => s.scopeId });
  const current = useRef(scope);
  current.current = scope;
  return useMemo(() => {
    async function request<T>(params: ThemeSessionOperation): Promise<T> {
      const bridge = (window as any).chatter;
      if (!scope || scope !== current.current || typeof bridge?.agentSession !== 'function')
        throw Error('ai_session_unavailable');
      const result = await bridge.agentSession(params);
      if (scope !== current.current) throw Error('ai_scope_changed');
      return result;
    }
    return {
      get: (sessionId: string, before?: number) => request<ThemeAgentHistory>({ action: 'get', sessionId, before }),
      clear: (sessionId: string) => request<{ ok: true }>({ action: 'clear', sessionId }),
      remove: (sessionId: string) => request<{ ok: true }>({ action: 'remove', sessionId }),
    };
  }, [scope]);
}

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
