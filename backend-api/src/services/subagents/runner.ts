/**
 * Subagent runner — executes a subagent's agent loop.
 *
 * This is a self-contained agent loop that:
 * 1. Loads the subagent's system prompt and tools
 * 2. Sends the task to the AI model
 * 3. Processes tool calls in a loop until the model returns a final answer
 * 4. Returns the result to the calling main agent
 *
 * Reuses the main agent's `runCompletion` for AI calls and `runTool` for shared tools.
 * Broadcasts tool status via onToolStatus (same SSE channel as the main agent).
 * Respects user's preferred model (manual model selection).
 */

import { SubagentContext, SubagentResult, SubagentIteration } from './types.js';
import { setMaxListeners } from 'events';
import { randomUUID } from 'node:crypto';
import { sendToDesktop } from '../../ws-clients.js';
import { separateCommandAssessment, toolContentForModel } from '../command-assessment-result.js';
import { commandOutputId } from '../command-output.js';
import type { ActionAssessment } from '../action-assessment.js';
import { buildToolImageMessage, type DirectToolImage, type ImageView } from '../tools/image-input.js';
import { imageToolSchema } from '../tools/images/tool-schema.js';
import { getSubagent, RegisteredSubagent } from './registry.js';
import { hasBackendTranslation, translateForLanguage } from '../../i18n/index.js';
import type { MessageUsage, NormalizedTokenUsage, TokenUsageCall } from '../../types.js';

// These will be set by initSubagentRunner() at startup to avoid circular imports.
let _runCompletion: typeof import('../ai.js').runCompletion;
let _runTool: typeof import('../ai.js').runTool;
let _throwIfAborted: typeof import('../ai.js').throwIfAborted;
let _withAbort: typeof import('../ai.js').withAbort;
let _toolDefinitions: typeof import('../ai.js').toolDefinitions;
let _modelSupportsVision: typeof import('../ai.js').modelSupportsVision;
let _normalizeTokenUsage: (rawUsage: any) => NormalizedTokenUsage;

type RunCompletionFn = (
  mode: 'pro' | 'lite' | 'vision-pro',
  requestPayload: Record<string, unknown>,
  manualModel?: any,
  signal?: AbortSignal,
  reasoningLevel?: any,
  modelSettings?: any,
  streamCallbacks?: {
    onToken?: (text: string) => void;
    onReasoningToken?: (text: string) => void;
  },
) => Promise<any>;
type SubagentExtra = {
  chatId?: number;
  originMessageCursor?: number;
  manualModel?: any;
  subagentMode?: 'auto' | 'manual';
  subagentReasoningLevel?: any;
  onToolStatus?: (text: string) => Promise<void> | void;
  onDesktopAction?: (action: any) => Promise<void> | void;
  availableToolDefs?: any[];
  currentModelSupportsVision?: boolean;
  onImageViews?: SubagentContext['onImageViews'];
  directImageSink?: { items: DirectToolImage[] };
  attachmentReadContext?: SubagentContext['attachmentReadContext'];
};

type RunToolFn = (
  user: any,
  timezoneOffset: number,
  toolName: string,
  argsRaw: string,
  aiCall: (payload: Record<string, unknown>) => Promise<any>,
  generatedImages?: any[],
  displayStateSink?: any,
  desktopActionSink?: any,
  mapUpdateSink?: any,
  activeMacros?: any[],
  signal?: AbortSignal,
  subagentExtra?: SubagentExtra,
  autoRejectHitl?: boolean,
  userImages?: Array<{ base64: string; mimeType: string }>,
  billingUserId?: number,
) => Promise<string>;

/**
 * Initialise the runner with references to the main ai.ts internals.
 * Called once at server startup to break the circular dependency.
 */
export function initSubagentRunner(deps: {
  runCompletion: RunCompletionFn;
  runTool: RunToolFn;
  throwIfAborted: (signal?: AbortSignal) => void;
  withAbort: <T>(promise: Promise<T>, signal?: AbortSignal) => Promise<T>;
  toolDefinitions: readonly any[];
  modelSupportsVision: typeof import('../ai.js').modelSupportsVision;
  normalizeTokenUsage: (rawUsage: any) => NormalizedTokenUsage;
}): void {
  _runCompletion = deps.runCompletion as any;
  _runTool = deps.runTool as any;
  _throwIfAborted = deps.throwIfAborted;
  _withAbort = deps.withAbort;
  _toolDefinitions = deps.toolDefinitions as any;
  _modelSupportsVision = deps.modelSupportsVision;
  _normalizeTokenUsage = deps.normalizeTokenUsage;
}

// ---------------------------------------------------------------------------
// Localized tool status broadcasting
// ---------------------------------------------------------------------------

function getToolStatusMessage(language: unknown, agentName: string, toolName: string): string {
  const key = `subagents.toolStatus.${toolName}`;
  return translateForLanguage(
    language,
    hasBackendTranslation(key) ? key : 'subagents.toolStatus.runningTool',
    { agent: agentName, tool: toolName },
  );
}

/** Local abort-error check (avoids circular import with ai.ts). */
function _isAbortError(err: any): boolean {
  return err?.name === 'AbortError' || err?.code === 'ABORT_ERR' || `${err?.message || ''}` === 'AbortError';
}

/** Лимит на сохраняемый полный результат инструмента в trace (аналог TOOL_RESULT_FULL_MAX в ai.ts). */
const SUBAGENT_TOOL_RESULT_MAX = 80_000;

/** Verbose-логи цикла субагентов (итерации, тексты модели, тулколлы и результаты).
 *  В проде выключены — включать локально для отладки. */

function truncateToolResult(content: string): string {
  if (content.length > SUBAGENT_TOOL_RESULT_MAX) {
    return content.slice(0, SUBAGENT_TOOL_RESULT_MAX) + `\n\n[...результат обрезан, всего ${content.length} символов]`;
  }
  return content;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export interface RunSubagentParams {
  /** Subagent name from the registry. Mutually exclusive with `agent`. */
  agentName?: string;
  /** Ready-to-run subagent (e.g. ad-hoc). Mutually exclusive with `agentName`. */
  agent?: RegisteredSubagent;
  /** The task description from the main agent. */
  task: string;
  conversation?: { role: string; content: string }[];
  /** Extra context / data from the main agent. */
  context?: Record<string, any>;
  /** Execution context (userId, desktop, etc.). */
  ctx: SubagentContext;
  /** Drain follow-up instructions queued while a background subagent is running. */
  takeClarifications?: () => string[];
}

/**
 * Resolve effective mode from user settings.
 * 'auto' = inherit from main agent (always 'pro' for the API call;
 *   actual model selection happens via manualModel fallback chain).
 * 'manual' = use user's preferred_model (ctx.manualModel), still 'pro' API mode.
 */
function resolveMode(ctx: SubagentContext): 'pro' {
  // Оба режима используют 'pro' API — разница только в том,
  // передаётся ли manualModel в runCompletion.
  // manualModel уже прокинут через ctx и применяется автоматически ниже.
  return 'pro';
}

/**
 * Run a subagent to completion and return its result.
 *
 * This function is called from the main agent's `runTool` handler for `invoke_subagent`.
 */
export async function runSubagent(params: RunSubagentParams): Promise<SubagentResult> {
  const { agentName, agent: directAgent, task, context, ctx, takeClarifications } = params;
  const deliverBufferedAction = ctx.onBufferedDesktopAction ?? ctx.onDesktopAction;

  if (!_runCompletion || !_runTool) {
    throw new Error('Subagent runner not initialised. Call initSubagentRunner() first.');
  }

  _throwIfAborted(ctx.signal);

  // The subagent loop can accumulate many abort listeners on the shared signal
  // (each withAbort + runCompletion + runTool adds one). Raise the limit to avoid
  // the MaxListenersExceededWarning — these are not leaks, they clean up after each call.
  if (ctx.signal) {
    try { setMaxListeners(100, ctx.signal); } catch {}
  }

  // Resolve user's preferred model (manual model selection)
  const manualModel = ctx.subagentMode === 'manual' ? (ctx.manualModel || undefined) : undefined;
  const mode = resolveMode(ctx);
  let supportsVision = _modelSupportsVision(manualModel, mode);
  let supportsTools = manualModel?.supportsTools !== false;
  const reasoningLevel = (ctx.subagentReasoningLevel === 'auto' ? null : (ctx.subagentReasoningLevel ?? null)) as import('../ai.js').ReasoningLevel | null;

  // 1. Resolve agent config — either from registry or direct (ad-hoc)
  const agent: RegisteredSubagent = directAgent || getSubagent(agentName!);
  const resolvedAgentName = agent.name;
  let browserKey: string | undefined;

  const usageCalls: TokenUsageCall[] = [];
  const recordUsage = (completion: any) => {
    const normalized = _normalizeTokenUsage(completion?.response?.usage);
    if (normalized.total_tokens <= 0) return;
    const call: TokenUsageCall = {
      ...normalized,
      model: completion?.usedModel || 'unknown',
      provider: completion?.usedProvider || 'unknown',
      uniqueId: completion?.usedUniqueId ?? null,
      upstreamProviderSlug: completion?.upstreamProviderSlug ?? null,
      actualCostUsd: completion?.actualCostUsd ?? null,
    };
    usageCalls.push(call);
    ctx.onUsageCall?.(resolvedAgentName, call);
  };
  const trackedCompletion = async (payload: Record<string, unknown>) => {
    const completion = await _runCompletion(
      mode,
      payload,
      manualModel,
      ctx.signal,
      reasoningLevel,
      ctx.modelSettings,
      (ctx.onStreamToken || ctx.onReasoningStream) ? {
        onToken: ctx.onStreamToken
          ? (text) => { void ctx.onStreamToken?.(text); }
          : undefined,
        onReasoningToken: ctx.onReasoningStream
          ? (text) => { void ctx.onReasoningStream?.(text); }
          : undefined,
      } : undefined,
      model => {
        supportsVision = model.supportsVision;
        supportsTools = model.supportsTools;
        return {};
      },
    );
    recordUsage(completion);
    return completion;
  };
  const buildUsage = (): MessageUsage | null => {
    if (usageCalls.length === 0) return null;
    const aggregate = usageCalls.reduce<NormalizedTokenUsage>((sum, call) => ({
      prompt_tokens: sum.prompt_tokens + call.prompt_tokens,
      completion_tokens: sum.completion_tokens + call.completion_tokens,
      total_tokens: sum.total_tokens + call.total_tokens,
      cache_hit_tokens: sum.cache_hit_tokens + call.cache_hit_tokens,
      cache_miss_tokens: sum.cache_miss_tokens + call.cache_miss_tokens,
      reasoning_tokens: sum.reasoning_tokens + call.reasoning_tokens,
    }), {
      prompt_tokens: 0,
      completion_tokens: 0,
      total_tokens: 0,
      cache_hit_tokens: 0,
      cache_miss_tokens: 0,
      reasoning_tokens: 0,
    });
    const latest = usageCalls[usageCalls.length - 1];
    return {
      latest: {
        prompt_tokens: latest.prompt_tokens,
        completion_tokens: latest.completion_tokens,
        total_tokens: latest.total_tokens,
        cache_hit_tokens: latest.cache_hit_tokens,
        cache_miss_tokens: latest.cache_miss_tokens,
        reasoning_tokens: latest.reasoning_tokens,
      },
      aggregate,
      calls: usageCalls,
    };
  };

  // 2. Build tool list: direct tool objects + legacy shared-tool names
  const directTools = agent.tools || [];
  const directToolDefs = directTools.map(t => t.definition);
  const sharedToolNames = agent.sharedTools || [];
  // Resolve shared tool definitions: prefer runtime defs (includes serverOnlyTools, desktopOnlyTools, etc.),
  // fall back to the static _toolDefinitions if runtime defs weren't provided.
  const sharedToolSource = (ctx.restrictSharedTools || ctx.runtimeToolDefs?.length)
    ? ctx.runtimeToolDefs ?? []
    : (_toolDefinitions as unknown as any[]);
  const sharedToolDefs = sharedToolSource.filter(
    (t: any) => sharedToolNames.includes(t?.function?.name || '')
  );
  const permittedSharedToolNames = new Set(sharedToolDefs.map(tool => tool.function.name));

  const allToolDefs = [...directToolDefs, ...sharedToolDefs].map(definition => imageToolSchema(definition, supportsVision));

  const directToolsMap = new Map(directTools.map(t => [t.definition.function.name, t]));

  // 3. Build messages
  const userMessageParts = [`Задача: ${task}`];
  if (context) {
    userMessageParts.push(`Контекст: ${JSON.stringify(context)}`);
  }

  const messages: any[] = params.conversation ? [...params.conversation] : [
    { role: 'system', content: agent.systemPrompt },
    { role: 'user', content: userMessageParts.join('\n\n') },
  ];
  const appendClarifications = () => {
    const clarifications = takeClarifications?.() ?? [];
    for (const clarification of clarifications) {
      messages.push({ role: 'user', content: clarification });
    }
    return clarifications.length > 0;
  };

  // 4. Agent loop
  const toolCallsHistory: SubagentResult['toolCallsHistory'] = [];
  const iterations: SubagentIteration[] = [];
  const maxLoops = agent.maxLoops;
  let quotaFinalizationIssued = false;

  try {
  for (let loop = 0; loop < maxLoops; loop++) {
    _throwIfAborted(ctx.signal);
    appendClarifications();

    const latestUsage = usageCalls[usageCalls.length - 1];
    const finalizeForQuota = !quotaFinalizationIssued
      && !!latestUsage
      && !!ctx.shouldStopForQuota?.(latestUsage);
    if (finalizeForQuota) {
      quotaFinalizationIssued = true;
      messages.push({
        role: 'system',
        content: 'The token quota has been exhausted. Do not call any more tools. Return the best partial result using only the information collected so far.',
      });
    }

    // Inject "wrap up" nudge near the limit
    if (!finalizeForQuota && loop === maxLoops - 2) {
      messages.push({
        role: 'system',
        content: 'У тебя осталось 2 итерации. Заверши задачу и верни итоговый результат.',
      });
    }


    // Call AI — use user's preferred model if set, otherwise agent's configured mode
    const requestPayload: Record<string, unknown> = {
        messages,
        ...(agent.maxTokens === null ? {} : { max_tokens: Math.max(256, Math.floor(agent.maxTokens || 8192)) }),
      };
      if (!finalizeForQuota && allToolDefs.length > 0) {
        requestPayload.tools = allToolDefs;
        requestPayload.tool_choice = 'auto';
      }

    const completion = await _withAbort(
      trackedCompletion(requestPayload),
      ctx.signal,
    );
    _throwIfAborted(ctx.signal);

    // Let the model reconsider any proposed tools or final answer after a clarification.
    if (appendClarifications()) {
      if (finalizeForQuota) quotaFinalizationIssued = false;
      continue;
    }

    const response = completion?.response;
    const message = response?.choices?.[0]?.message;
    if (!message) {
      console.warn('[subagent] empty response from model');
      return {
        answer: 'Субагент не получил ответ от модели.',
        summary: 'Пустой ответ модели.',
        toolCallsHistory,
        iterations,
        usage: buildUsage(),
      };
    }

    // Push assistant message to history
    messages.push(message);

    // Start a new iteration trace entry
    const currentIteration: SubagentIteration = {
      step: loop + 1,
      content: typeof message.content === 'string' ? message.content : '',
      tool_calls: [],
      results: [],
    };

    // If no tool calls — we have the final answer
    const toolCalls = finalizeForQuota || !supportsTools ? undefined : message.tool_calls;
    if (!toolCalls || toolCalls.length === 0) {
      const previousContent = messages
        .slice(0, -1)
        .filter(m => m.role === 'assistant' && typeof m.content === 'string' && m.content.trim())
        .map(m => m.content)
        .pop() as string | undefined;
      const content = message.content || previousContent || 'Token quota exhausted before the subagent could produce a final answer.';

      currentIteration.is_final = true;
      iterations.push(currentIteration);
      return {
        answer: content,
        summary: content.slice(0, 500),
        toolCallsHistory,
        iterations,
        usage: buildUsage(),
      };
    }

    // A model may emit several independent subagent delegations in one turn.
    // Run that batch concurrently, while preserving tool-result order. Other
    // tools remain sequential because they may be stateful or dependent.
    const reportActivity = async (index: number, name: string, args: string,
      { outputId, result, assessment, imageViews }: { imageViews?: ImageView[]; outputId?: string; result?: string; assessment?: ActionAssessment } = {}) => {
      await ctx.onToolActivity?.({
        output_id: outputId, image_views: imageViews,
        id: name === 'browser_control' ? `${browserKey}:${currentIteration.step}:${index}` : `${currentIteration.step}:${index}`,
        name, arguments: args, running: result === undefined,
        result_preview: result === undefined ? undefined : truncateToolResult(result),
        assessment,
      });
    };
    const parallelSubagentBatch = toolCalls.length > 1 && toolCalls.every((toolCall: any) => {
      const toolName = toolCall.function?.name || '';
      return toolName === 'invoke_subagent' && directToolsMap.has(toolName);
    });
    if (parallelSubagentBatch) {
      const batchResults = await Promise.all(toolCalls.map(async (toolCall: any, index: number) => {
        _throwIfAborted(ctx.signal);
        const toolName = toolCall.function?.name || '';
        const argsRaw = toolCall.function?.arguments || '{}';

        await reportActivity(index, toolName, argsRaw);
        const statusMsg = getToolStatusMessage(ctx.user?.language, resolvedAgentName, toolName);
        if (ctx.onToolStatus) {
          try { await ctx.onToolStatus(statusMsg); } catch {}
        }
        _throwIfAborted(ctx.signal);

        let toolContent: string;
        try {
          const parsedArgs = JSON.parse(argsRaw);
          const ctxForTool = { ...ctx, subagentContext: context };
          toolContent = await _withAbort(
            directToolsMap.get(toolName)!.handler(parsedArgs, ctxForTool),
            ctx.signal,
          );
        } catch (err: any) {
          if (_isAbortError(err)) throw err;
          console.warn('[subagent] tool execution failed');
          toolContent = JSON.stringify({ status: 'error', message: err?.message || String(err) });
        }

        let parsedArgs: any;
        try { parsedArgs = JSON.parse(argsRaw); } catch { parsedArgs = { _raw: argsRaw }; }
        await reportActivity(index, toolName, argsRaw, { result: toolContent });
        return { toolCall, toolName, parsedArgs, toolContent };
      }));

      for (const { toolCall, toolName, parsedArgs, toolContent } of batchResults) {
        toolCallsHistory.push({ tool: toolName, args: parsedArgs, result: toolContent });
        currentIteration.tool_calls.push({ id: toolCall.id, name: toolName, arguments: parsedArgs });
        currentIteration.results.push({ id: toolCall.id, name: toolName, content: truncateToolResult(toolContentForModel(toolName, toolContent)) });
        messages.push({ role: 'tool', tool_call_id: toolCall.id, content: toolContentForModel(toolName, toolContent) });
      }
      iterations.push(currentIteration);
      continue;
    }

    // Process stateful or dependent tool calls sequentially.
    const directImageSink: { items: DirectToolImage[] } = { items: [] };
    for (const toolCall of toolCalls) {
      _throwIfAborted(ctx.signal);

      const toolName = toolCall.function?.name || '';
      const argsRaw = toolCall.function?.arguments || '{}';
      let toolContent: string;



      const activityIndex = currentIteration.tool_calls.length;
      let imageViews: ImageView[] | undefined;
      const onImageViews = async (views: ImageView[]) => {
        imageViews = views;
        await reportActivity(activityIndex, toolName, argsRaw, { imageViews });
      };
      const outputId = ctx.onToolActivity ? commandOutputId(toolName) : undefined;
      if (toolName === 'browser_control') browserKey ??= randomUUID();
      await reportActivity(activityIndex, toolName, argsRaw, { outputId });

      // Broadcast tool status to client
      const statusMsg = getToolStatusMessage(ctx.user?.language, resolvedAgentName, toolName);
      if (ctx.onToolStatus) {
        try { await ctx.onToolStatus(statusMsg); } catch {}
      }
      _throwIfAborted(ctx.signal);

      const directTool = directToolsMap.get(toolName);
      if (directTool) {
        // Execute a directly imported tool handler.
        try {
          const parsedArgs = JSON.parse(argsRaw);
          // Inject subagent context and the executing model’s image capabilities.
          const ctxForTool = { ...ctx, subagentContext: context, currentModelSupportsVision: supportsVision, directImageSink, onImageViews };
          toolContent = await _withAbort(
            directTool.handler(parsedArgs, ctxForTool),
            ctx.signal,
          );
        } catch (err: any) {
          if (_isAbortError(err)) throw err;
          console.warn('[subagent] tool execution failed');
          toolContent = JSON.stringify({ status: 'error', message: err?.message || String(err) });
        }
      } else if (ctx.restrictSharedTools ? permittedSharedToolNames.has(toolName) : sharedToolNames.includes(toolName)) {
        // Shared tool — delegate to the main agent's runTool
        // This ensures auto-approve policies, HitL confirmations, sudo passwords, etc.
        // Pass the full canonical account record for plan checks and feature flags.
        const userRecord = ctx.user || { id: ctx.userId } as any;

        // Snapshot desktopActionSink value BEFORE the call, so we can detect
        // tools that still write their action into the sink (legacy branch
        // without subagentExtra.onDesktopAction).
        const sinkBefore = ctx.desktopActionSink?.value ?? null;

        try {
          toolContent = await _withAbort(
            _runTool(
              userRecord,
              ctx.timezoneOffset,
              toolName,
              argsRaw,
              // aiCall — used by some tools like update_core_memory for sub-AI calls
              (payload) => trackedCompletion(payload),
              [],       // generatedImages
              undefined, // displayStateSink
              ctx.desktopActionSink, // desktopActionSink — for tools that still write to it
              undefined, // mapUpdateSink
              ctx.activeMacros,
              ctx.signal,
              // subagentExtra — forwards the internal context into runTool.
              // This routes the HitL confirmation card to the channel that
              // launched the subagent (e.g. Telegram) via onDesktopAction, in
              // addition to Desktop. Without it the card only goes through
              // sendToDesktop(), so non-Desktop clients may never receive it.
              {
                chatId: ctx.chatId,
                browserAgent: (toolName === 'browser_control' || toolName === 'desktop_action') && browserKey ? { key: browserKey, name: resolvedAgentName,
                  chatId: ctx.chatId, callId: `${browserKey}:${currentIteration.step}:${activityIndex}` } : undefined,
                outputId,
                originMessageCursor: ctx.originMessageCursor,
                manualModel: ctx.manualModel,
                subagentMode: ctx.subagentMode,
                subagentReasoningLevel: reasoningLevel,
                onToolStatus: ctx.onToolStatus,
                onDesktopAction: ctx.onDesktopAction,
                onVisionUsageCall: ctx.onVisionUsageCall,
                availableToolDefs: ctx.runtimeToolDefs,
                currentModelSupportsVision: supportsVision,
                directImageSink, onImageViews,
                attachmentReadContext: ctx.attachmentReadContext && {
                  ...ctx.attachmentReadContext,
                  getLatestPromptTokens: () => usageCalls.at(-1)?.prompt_tokens,
                },
              },
              ctx.autoRejectHitl,
              ctx.userImages,
              ctx.billingUser?.id,
            ),
            ctx.signal,
          );
        } catch (err: any) {
          if (_isAbortError(err)) throw err;
          console.warn('[subagent] tool execution failed');
          toolContent = JSON.stringify({ status: 'error', message: err?.message || String(err) });
        }

        // Dispatch the desktop action ONLY if the tool itself wrote it into the
        // sink (legacy branch without subagentExtra.onDesktopAction). If the value
        // is unchanged, the card has already been sent from inside _runTool via
        // subagentExtra.onDesktopAction — re-sending would duplicate it in chat.
        if (ctx.desktopActionSink?.value && ctx.desktopActionSink.value !== sinkBefore && deliverBufferedAction) {
          await deliverBufferedAction(ctx.desktopActionSink.value);
          ctx.desktopActionSink.value = null;
        }
      } else {
        toolContent = JSON.stringify({
          status: 'error',
          message: `Инструмент "${toolName}" недоступен для этого субагента.`,
        });
      }

      const separated = separateCommandAssessment(toolName, toolContent);
      toolContent = separated.content;
      const assessment = separated.assessment;



      await reportActivity(activityIndex, toolName, argsRaw, { outputId, result: toolContent, assessment, imageViews });

      // Record flat history
      let parsedArgs: any;
      try { parsedArgs = JSON.parse(argsRaw); } catch { parsedArgs = { _raw: argsRaw }; }
      toolCallsHistory.push({ tool: toolName, args: parsedArgs, result: toolContent });

      // Record in iteration trace (with full result, truncated)
      try {
        currentIteration.tool_calls.push({ id: toolCall.id, name: toolName, arguments: parsedArgs });
      } catch {
        currentIteration.tool_calls.push({ id: toolCall.id, name: toolName, arguments: { _raw: argsRaw } });
      }
      currentIteration.results.push({ id: toolCall.id, name: toolName, content: truncateToolResult(toolContentForModel(toolName, toolContent)),
        assessment, output_id: outputId, image_views: imageViews,
        browser_id: toolName === 'browser_control' ? `${browserKey}:${currentIteration.step}:${activityIndex}` : undefined });

      // Push tool result to messages
      messages.push({
        role: 'tool',
        tool_call_id: toolCall.id,
        content: toolContentForModel(toolName, toolContent),
      });

      // Dispatch desktop action if shared tool produced one
      if (ctx.desktopActionSink?.value && deliverBufferedAction) {
        await deliverBufferedAction(ctx.desktopActionSink.value);
        ctx.desktopActionSink.value = null;
      }
    }

    if (directImageSink.items.length > 0) {
      messages.push(buildToolImageMessage(directImageSink.items));
    }

    // Save completed iteration
    iterations.push(currentIteration);
  }

  // If we exhausted all loops without a final answer
  return {
    answer: 'Субагент превысил лимит итераций. Задача может быть выполнена частично.',
    summary: 'Превышен лимит итераций.',
    toolCallsHistory,
    iterations,
    usage: buildUsage(),
  };
  } catch (err: any) {
    // Soft abort: возвращаем partial-результат вместо throw,
    // чтобы основной агент получил tool_result и мог продолжить.
    if (_isAbortError(err)) {

      const partialAnswer = messages
        .filter(m => m.role === 'assistant' && typeof m.content === 'string' && m.content.trim())
        .map(m => m.content)
        .pop() as string | undefined;
      return {
        answer: partialAnswer || 'Прервано пользователем',
        summary: 'Прервано пользователем (partial).',
        toolCallsHistory,
        iterations,
        aborted: true,
        usage: buildUsage(),
      };
    }
    throw err;
  } finally {
    if (browserKey) sendToDesktop(ctx.user?.id ?? ctx.userId, { type: 'browser_release', key: browserKey });
  }
}
