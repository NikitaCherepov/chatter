import { withSubagentTrace } from './chat-message-cache';

export type RoomStreamSnapshot = {
  subagents?: import('./api').SubagentTrace[];
  can_queue_messages?: boolean;
  stream_id: string; sequence: number; content: string; reasoning_content: string; tool_status?: string | null; intermediate_messages?: string[]; work_log?: import('./api').WorkLogStep[];
  intuition?: import('./api').MessageUsage['intuition'];
  is_voice?: boolean; initiator_user_id?: number; view_id?: string; voice_request_id?: string; speech_text?: string; speech_intermediates?: string[]; conversation_worker_result?: boolean;
  agent_id: number | null; prompt_id?: number | null; prompt_name?: string | null;
  prompt_image_url?: string | null; created_at: number; regenerate_message_id?: number | null;
};
type Delta = { stream_id?: string; sequence?: number; type: string; text?: string; speech_delta?: string; speech?: string; content?: string; call?: import('./api').ToolCall; snapshot?: unknown; trace?: import('./api').SubagentTrace };

/** Events newer than an HTTP snapshot are replayed once, in server order. */
export class RoomStreamBuffer {
  private value: RoomStreamSnapshot | null = null;
  private pending = new Map<number, Delta>();
  constructor(readonly streamId: string) {}
  read() { return this.value; }
  restore(snapshot: RoomStreamSnapshot) {
    if (snapshot.stream_id !== this.streamId || (this.value && this.value.sequence > snapshot.sequence)) return;
    this.value = { ...snapshot };
    for (const sequence of this.pending.keys()) if (sequence <= snapshot.sequence) this.pending.delete(sequence);
    this.drain();
  }
  push(event: Delta) {
    if (event.stream_id !== this.streamId || !Number.isSafeInteger(event.sequence) || event.sequence! <= (this.value?.sequence ?? 0)) return;
    this.pending.set(event.sequence!, event);
    this.drain();
  }
  private drain() {
    while (this.value && this.pending.has(this.value.sequence + 1)) {
      const sequence = this.value.sequence + 1, event = this.pending.get(sequence)!;
      this.pending.delete(sequence);
      const next = { ...this.value, sequence }, text = event.text ?? '';
      if (event.type === 'chat_tool_status') {
        next.tool_status = text;
        const steps = next.work_log ?? [];
        if (event.call?.id && event.call.name) {
          const index = steps.findIndex(step => step.type === 'tool' && step.call.id === event.call!.id);
          const entry = {type:'tool' as const,call:event.call};
          next.work_log = index < 0 ? [...steps,entry] : steps.map((step,i)=>i===index?entry:step);
        } else if (text.trim() && !steps.some(step=>step.type==='tool'&&step.call.running)) {
          next.work_log = [...steps, {type:'activity',text}];
        }
      }
      else if (event.type === 'chat_intuition') {
        next.intuition = (event.snapshot ?? null) as RoomStreamSnapshot['intuition'];
      }
      else if (event.type === 'chat_subagent_trace' && event.trace) {
        next.subagents = withSubagentTrace(next.subagents, event.trace);
      }
      else {
        next.tool_status = null;
        if (event.type === 'chat_agent_token') {
          next.content += text;
          if (typeof next.speech_text === 'string') next.speech_text += event.speech_delta ?? text;
        } else if (event.type === 'chat_agent_reasoning') next.reasoning_content += text;
        else if (event.type === 'chat_intermediate') {
          if (typeof next.speech_text === 'string') next.speech_text = '';
          next.content = typeof event.content === 'string' ? event.content
            : next.content ? `${next.content}\n\n${text}` : text;
          if (text.trim()) {
            if (event.speech || next.speech_intermediates) {
              next.speech_intermediates = [...(next.speech_intermediates ?? next.intermediate_messages ?? []), event.speech ?? text.trim()];
            }
            next.intermediate_messages = [...(next.intermediate_messages ?? []), text.trim()];
            next.work_log = [...(next.work_log ?? []), {type:'message',text:text.trim()}];
          }
        }
      }
      this.value = next;
    }
  }
}

/** Keep an interrupted response readable without leaving tools spinning. */
export function interruptedMessage<T extends Pick<import('./api').Message, 'tool_calls' | 'work_log' | 'tool_status'>>(message: T, error: string): T & { stream_error: string } {
  const stop = (call: import('./api').ToolCall): import('./api').ToolCall => ({ ...call, running: false,
    ...(call.agent_tools ? { agent_tools: call.agent_tools.map(stop) } : {}) });
  return { ...message, stream_error: error, tool_status: null,
    tool_calls: message.tool_calls?.map(stop),
    work_log: message.work_log?.map(step => step.type === 'tool' ? { ...step, call: stop(step.call) } : step) };
}
