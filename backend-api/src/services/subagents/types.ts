/**
 * Subagent system types.
 *
 * A subagent is a narrow-scoped AI agent with its own system prompt,
 * a restricted set of tools, and a single task delegated by the main Chatter agent.
 */

import type { ImageView } from '../tools/image-input.js';
import type { MessageUsage, TokenUsageCall } from '../../types.js';
import type { ActionAssessment } from '../action-assessment.js';
import type { AttachmentReadContext } from '../chat-attachments.js';
import type { Tool, ToolContext } from '../tools/types.js';

export type { ToolDefinition } from '../tools/types.js';

/** A tool paired with its handler function. */
export type SubagentTool = Tool<SubagentContext>;

/** Context passed into every subagent run — mirrors the relevant parts of the main agent context. */
export interface SubagentContext extends ToolContext {
  onToolActivity?: (call: { image_views?: ImageView[]; id: string; name: string; arguments: string; running: boolean; result_preview?: string; assessment?: ActionAssessment; output_id?: string }) => Promise<void> | void;
  isDesktop: boolean;
  activeMacros?: Array<{ id: number; title: string; description?: string; commands: string[]; pinned?: boolean; return_output?: boolean }>;
  autoRejectHitl?: boolean;
  attachmentReadContext?: AttachmentReadContext;
  /** Sink for pushing desktop actions (confirmation cards, etc.) out of band. */
  desktopActionSink?: { value: any | null };
  /** Callback the runner calls when a desktop_action is produced by a shared tool. */
  onDesktopAction?: (action: any) => Promise<void> | void;
  /** Deliver legacy actions that a tool leaves in the sink without sending itself. */
  onBufferedDesktopAction?: (action: any) => Promise<void> | void;
  /** Broadcast tool status to the client (SSE / WS), same as onToolStatus in the main agent. */
  onToolStatus?: (text: string) => Promise<void> | void;
  /** User's preferred model (from manual model selection), passed through from the main agent. */
  manualModel?: any;
  /** User's subagent mode preference: 'auto' (inherit from main agent) or 'manual' (use user's preferred_model). */
  subagentMode?: SubagentMode;
  /** User's reasoning level preference for subagent completions. */
  subagentReasoningLevel?: string | null;
  /** Optional provider/model parameters forwarded to every completion. */
  modelSettings?: any;
  /** Optional streaming sink for assistant text. */
  onStreamToken?: (text: string) => Promise<void> | void;
  /** Optional streaming sink for reasoning text. */
  onReasoningStream?: (text: string) => Promise<void> | void;
  /** Extra context data passed from the main agent when invoking the subagent (e.g. server_id, api_token, port). */
  subagentContext?: Record<string, any>;
  /** Optional: called by spawn_subagent handler when the subagent finishes, to capture the full trace for UI display. */
  onSubagentTrace?: (trace: SubagentTraceEntry) => void;
  /** Full runtime tool definitions from the main agent (executionTools), used to resolve shared tools
   *  that aren't in the static toolDefinitions array (e.g. serverOnlyTools, desktopOnlyTools). */
  runtimeToolDefs?: any[];
  /** Require named shared tools to be present in the caller's runtime allowlist. */
  restrictSharedTools?: boolean;
  /** Reports every provider completion so the parent request can charge quota accurately. */
  onUsageCall?: (agentName: string, usage: TokenUsageCall) => void;
  /** Reports auxiliary vision-model calls separately from the subagent model. */
  onVisionUsageCall?: (usage: TokenUsageCall) => void;
  /** Stops paid agent loops gracefully once this request reaches the user's quota. */
  shouldStopForQuota?: (usage: TokenUsageCall) => boolean;
}

/** Одна итерация агентского цикла субагента (аналог ToolIteration основного агента). */
export interface SubagentIteration {
  step: number;
  /** Текст, который модель сгенерила на этой итерации (intermediate content). Может быть "". */
  content: string;
  /** Tool calls на этой итерации. */
  tool_calls: Array<{ id?: string; name: string; arguments: any }>;
  /** Полные результаты для каждого tool_call этой итерации. */
  results: Array<{ id?: string; name: string; content: string; assessment?: ActionAssessment; output_id?: string; browser_id?: string; image_views?: ImageView[] }>;
  /** true у финальной итерации без tool_calls (только текстовый ответ). */
  is_final?: boolean;
}

/** Trace entry for ad-hoc subagent — stored in messages.subagents_json for UI display. */
export interface SubagentTraceEntry {
  subagent_id?: string;
  tool_call_id?: string;
  background_status?: 'running' | 'completed' | 'failed' | 'cancelled';
  current_tools?: Array<{ id: string; name: string; arguments: string; running: boolean; output_id?: string }>;
  task: string;
  system_prompt: string;
  tools: string[];
  tools_used: string[];
  answer: string;
  summary: string;
  aborted?: boolean;
  /** Итерации агентского цикла (аналог ToolIteration основного агента). */
  iterations: SubagentIteration[];
  /** Exact provider usage of every completion made by this subagent. */
  usage?: MessageUsage | null;
}

/** Result returned from a finished subagent run. */
export interface SubagentResult {
  /** The final text answer from the subagent. */
  answer: string;
  /** Short human-readable summary of what the subagent did. */
  summary: string;
  /** Full history of tool calls the subagent performed (flat list, for backwards compat). */
  toolCallsHistory: Array<{ tool: string; args: Record<string, any>; result: string }>;
  /** Iterations of the agent loop (step-by-step with results, for trace/UI). */
  iterations: SubagentIteration[];
  /** Present and `true` when the subagent was aborted mid-run (soft abort). */
  aborted?: boolean;
  /** Exact provider usage of every completion made by this subagent. */
  usage?: MessageUsage | null;
}

/** Mode selection for subagent AI calls. Set by user in settings, not by the model. */
export type SubagentMode = 'auto' | 'manual';

/** Static configuration of a subagent, stored in the registry or built ad-hoc. */
export interface SubagentConfig {
  name: string;
  /** Short description the main agent uses to decide WHEN to delegate. */
  description: string;
  /** Path to the system prompt .md file (relative to prompts/ dir). Used for static registry entries. */
  promptFile?: string;
  /** Direct system prompt text — used for ad-hoc subagents (no file needed). */
  systemPromptText?: string;
  /** Complete tool objects passed directly to this subagent. */
  tools?: SubagentTool[];
  /** Names of shared tools from the main agent's toolDefinitions the subagent may use. */
  sharedTools?: string[];
  /** Maximum agent-loop iterations for this subagent. */
  maxLoops: number;
  /** Maximum output tokens per completion. null omits the limit; undefined defaults to 8192. */
  maxTokens?: number | null;
}
