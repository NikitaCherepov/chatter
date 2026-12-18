import type { SubagentTrace, ToolCall, WorkLogStep } from './api';

/** Old records have no interleaving metadata; retain every available item. */
export function workLogSteps(messages: string[], entries?: WorkLogStep[], calls?: ToolCall[] | null): WorkLogStep[] {
  return entries?.length ? entries
    : [...messages.map(text => ({ type: 'message' as const, text })), ...(calls ?? []).map(call => ({ type: 'tool' as const, call }))];
}

export function workLogSubagents(steps: WorkLogStep[], traces: SubagentTrace[]) {
  const unmatched = new Set(traces);
  const rows = steps.map((step): { step: WorkLogStep; trace?: SubagentTrace; task?: string; agentName?: string } => {
    if (step.type !== 'tool' || !['invoke_subagent', 'spawn_subagent'].includes(step.call.name)) return { step };
    let args = step.call.arguments;
    if (typeof args === 'string') {
      try { args = JSON.parse(args); } catch { args = undefined; }
    }
    const trace = step.call.id ? [...unmatched].find(item => item.tool_call_id === step.call.id) : undefined;
    if (trace) unmatched.delete(trace);
    return { step, trace, task: typeof args?.task === 'string' ? args.task : '',
      agentName: typeof args?.agent === 'string' ? args.agent : undefined };
  });
  // Old rows saved before tool call IDs can still match if both sides are unique.
  for (const trace of unmatched) {
    if (trace.tool_call_id || !trace.task.trim()) continue;
    const task = trace.task.trim();
    const candidates = rows.filter(row => !row.trace && row.task?.trim() === task);
    const equivalents = [...unmatched].filter(item => !item.tool_call_id && item.task.trim() === task);
    if (candidates.length === 1 && equivalents.length === 1) {
      candidates[0].trace = trace;
      unmatched.delete(trace);
    }
  }
  return { rows, unmatched };
}

/** Hide only the exact committed prefix; edited or legacy text must stay intact. */
export function splitWorkContent(content: string, intermediate: string[] | null | undefined) {
  const messages = (intermediate ?? []).filter(text => typeof text === 'string' && text.trim());
  if (!messages.length) return { answer: content, messages: [] as string[] };
  const prefix = messages.join('\n\n');
  if (content === prefix) return { answer: '', messages };
  if (content.startsWith(prefix + '\n\n')) return { answer: content.slice(prefix.length + 2), messages };
  // Partial next-token separators can arrive as their own chunk.
  if (content.startsWith(prefix) && /^\s*$/.test(content.slice(prefix.length))) return { answer: '', messages };
  return { answer: content, messages: [] as string[] };
}

export function messageSpeechText(message: {role:string;content:string;intermediate_messages?:string[]}) {
  return message.role === 'assistant'
    ? splitWorkContent(message.content, message.intermediate_messages).answer
    : message.content;
}
