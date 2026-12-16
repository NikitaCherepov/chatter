import type { Message, RoomEvent, SubagentTrace, ToolCall } from './api';
import { withSubagentTrace } from './chat-message-cache';
import { interruptedMessage, type RoomStreamSnapshot } from './room-stream-buffer';
import { describeToolCall, isInternalTool } from './tool-activity';
import { workLogSteps, workLogSubagents } from './work-log-content';

export type Work = Pick<Message, 'work_log' | 'tool_calls' | 'subagents' | 'tool_status' | 'intermediate_messages'> & {
  streamId?: string;
  messageId?: number;
  variant?: number;
  live?: boolean;
  interrupted?: boolean;
};

export function savedWork(message?: Message): Work | undefined {
  if (!message) return;
  const { id, work_log, tool_calls, subagents, intermediate_messages, stream_error } = message;
  return { messageId: id, variant: message.variant_index ?? 0, work_log, tool_calls, subagents, intermediate_messages, interrupted: !!stream_error };
}

export function latestWork(messages?: Message[]) {
  return messages?.findLast(m => m.role === 'assistant' &&
    (m.work_log?.length || m.tool_calls?.length || m.subagents?.length || m.intermediate_messages?.length));
}

export function nextWork(last?: Work, snapshot?: RoomStreamSnapshot | null, event?: RoomEvent): Work | undefined {
  if (event?.type === 'chat_subagent_trace' && event.message_id !== undefined) {
    if (last?.messageId !== event.message_id || (last.variant ?? 0) !== (event.variant_index ?? 0)) return last;
    return { ...last, subagents: withSubagentTrace(last.subagents, event.trace) };
  }
  if (snapshot) {
    const { stream_id, work_log, tool_status, subagents, intermediate_messages } = snapshot;
    return { streamId: stream_id, live: true, work_log, tool_status, subagents, intermediate_messages };
  }
  if (event?.type === 'chat_agent_done' && event.result) {
    const result = event.result;
    const fallback = last?.live ? interruptedMessage(last, '') : undefined;
    return {
      messageId: result.message_id, variant: result.variant_index ?? 0, streamId: fallback?.streamId,
      interrupted: !!(result.aborted || result.connection_error),
      work_log: result.work_log ?? (result.tool_calls?.length ? undefined : fallback?.work_log),
      intermediate_messages: result.intermediate_messages ?? fallback?.intermediate_messages,
      tool_calls: result.tool_calls, subagents: result.subagents ?? fallback?.subagents,
    };
  }
  if (!last?.live) return last;
  return { ...interruptedMessage(last, ''), live: false, interrupted: true };
}

export type Action = {
  key: string;
  call?: ToolCall;
  trace?: SubagentTrace;
  agentName?: string;
  task?: string;
  text?: string;
};

// Model call IDs can repeat in another reply, including a regenerated variant.
export function sameReply(a?: Work, b?: Work) {
  if (a?.streamId && b?.streamId) return a.streamId === b.streamId;
  return !!a?.messageId && a.messageId === b?.messageId && a.variant === b.variant;
}

export function actionsFor(work?: Work): Action[] {
  if (!work) return [];
  const steps = workLogSteps(work.intermediate_messages ?? [], work.work_log, work.tool_calls);
  const { rows, unmatched } = workLogSubagents(steps, work.subagents ?? []);
  const actions: Action[] = [];
  for (const [index, { step, trace, task, agentName }] of rows.entries()) {
    if (step.type === 'tool') {
      const call = step.call;
      if (isInternalTool(call.name) && describeToolCall(call).status !== 'error') continue;
      actions.push({ key: call.id || call.output_id || 'tool-' + index, call, trace, task, agentName });
    } else if (step.text.trim()) actions.push({ key: 'text-' + index, text: step.text });
  }
  for (const trace of unmatched) actions.push({ key: trace.tool_call_id || 'trace-' + actions.length, trace });
  return actions;
}

// A provider can reuse call ids. Nested commands also leave current_tools
// when their subagent finishes, so resolve by their stable output id.
export function findAction(actions: Action[], pinned: Action) {
  const id = pinned.call?.output_id;
  if (!id) return actions.find(item => item.key === pinned.key || (pinned.trace && item.trace === pinned.trace));
  for (const action of actions) {
    if (action.call?.output_id === id) return action;
    const live = (action.trace?.current_tools ?? action.call?.agent_tools)?.find(tool => tool.output_id === id);
    if (live) return { key: id, call: live };
    for (const step of action.trace?.iterations ?? []) {
      const index = step.results?.findIndex(result => result.output_id === id) ?? -1;
      const result = step.results?.[index];
      if (!result) continue;
      const call = (result.id && step.tool_calls.find(tool => tool.id === result.id)) || step.tool_calls[index];
      if (call) return { key: id, call: { ...call, output_id: id, result_preview: result.content, assessment: result.assessment } };
    }
  }
}

export const running = (item: Action) => item.call?.running || item.trace?.background_status === 'running';
export const currentAction = (actions: Action[]) =>
  actions.findLast(running) ?? actions.findLast(item => item.call || item.trace) ?? actions.at(-1);

export const previewSource = (name: string) => ({
  web_search: 'web_search', search_web: 'web_search', read_webpage: 'web_reader',
  web_reader: 'web_reader', google_ai: 'google_ai', browser_control: 'browser',
} as Record<string, string>)[name];
