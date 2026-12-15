import type { QueryClient } from '@tanstack/react-query';
import type { Message, SubagentTrace } from './api';

export function withSubagentTrace(traces: SubagentTrace[] | null | undefined, trace: SubagentTrace): SubagentTrace[] {
  if (!trace.tool_call_id) return traces ?? [];
  const index = traces?.findIndex(item => item.tool_call_id === trace.tool_call_id) ?? -1;
  if (!traces || index < 0) return [...(traces ?? []), trace];
  if (trace.background_status === 'running' && traces[index].background_status !== 'running') return traces;
  return traces.map((item, position) => position === index ? trace : item);
}

type GetMessages = typeof import('./api').getMessages;
type Snapshot = { messages: Message[]; hasMore: boolean; renderBudget?: number };
type Selection = { chatId: number; previous: Message; next: Message };

/** RAM-only, scoped to the backend and signed-in account. Stream buffers stay separate. */
export class ChatMessageCache {
  private pending = new Map<number, Selection>();
  private revisions = new Map<number, number>();
  constructor(private client: QueryClient, private scope: readonly unknown[]) {}
  private key(chatId: number) { return ['chat-messages', ...this.scope, chatId] as const; }
  private variantsKey(chatId: number, messageId: number) { return ['chat-message-variants', ...this.scope, chatId, messageId] as const; }
  read(chatId: number) { return this.client.getQueryData<Snapshot>(this.key(chatId)); }
  subscribe(chatId: number, notify: () => void) {
    const key = this.key(chatId);
    return this.client.getQueryCache().subscribe(event => {
      if (event.type !== 'updated') return;
      const changed = event.query.queryKey;
      if (key.length === changed.length && key.every((part, i) => changed[i] === part)) notify();
    });
  }
  // A hover may only warm the first page. It must never replace a longer history or a live update.
  private firstPageQuery(chatId: number, limit: number, getMessages: GetMessages) {
    return {
      queryKey: [...this.key(chatId), 'first-page', limit, this.revision(chatId)],
      queryFn: () => getMessages(chatId, limit, 0),
      staleTime: 5000,
      gcTime: 5000,
      retry: false,
      networkMode: 'always' as const,
    };
  }
  prefetch(chatId: number, limit: number, getMessages: GetMessages) {
    if (!this.read(chatId)) return this.client.prefetchQuery(this.firstPageQuery(chatId, limit, getMessages));
  }
  loadFirstPage(chatId: number, limit: number, getMessages: GetMessages, current: () => boolean) {
    const query = this.firstPageQuery(chatId, limit, getMessages);
    const hover = this.client.getQueryState(query.queryKey);
    if (!hover) return query.queryFn();
    return this.client.fetchQuery(query).catch(error => {
      // Only a failed speculative request joined by a real click gets a second chance.
      if (hover.fetchStatus !== 'fetching' || !current() || [401, 403, 404, 429].includes(error?.status)
        || error?.message === 'api_scope_changed') throw error;
      return query.queryFn();
    });
  }
  revision(chatId: number) { return this.revisions.get(chatId) ?? 0; }
  changed(chatId: number) { this.revisions.set(chatId, this.revision(chatId) + 1); }
  remember(chatId: number, messages: Message[], hasMore = this.read(chatId)?.hasMore ?? false, renderBudget = this.read(chatId)?.renderBudget) {
    this.client.setQueryDefaults(this.key(chatId), { gcTime: 10 * 60_000 });
    this.client.setQueryData(this.key(chatId), { messages: messages.filter(message => message.id > 0), hasMore, renderBudget });
    for (const message of messages) if (message.id > 0 && message.role === 'assistant') this.rememberVariant(chatId, message);
  }
  private rememberVariant(chatId: number, message: Message) {
    const key = this.variantsKey(chatId, message.id);
    this.client.setQueryDefaults(key, { gcTime: 10 * 60_000 });
    this.client.setQueryData<Message[]>(key, previous => [
      ...(previous ?? []).filter(item => item.variant_index !== message.variant_index), message,
    ]);
  }
  receiveVariants(chatId: number, variants: Message[]) {
    for (const message of variants) this.rememberVariant(chatId, message);
  }
  updateSubagentTrace(chatId: number, id: number, variant: number, trace: SubagentTrace) {
    const patch = (message: Message) => message.id === id && (message.variant_index ?? 0) === variant
      ? { ...message, subagents: withSubagentTrace(message.subagents, trace) } : message;
    this.changed(chatId);
    this.client.setQueryData<Message[]>(this.variantsKey(chatId, id), items => items?.map(patch));
    this.client.setQueryData<Snapshot>(this.key(chatId), snapshot =>
      snapshot ? { ...snapshot, messages: snapshot.messages.map(patch) } : snapshot);
    const selection = this.pending.get(chatId);
    if (selection) {
      selection.previous = patch(selection.previous);
      selection.next = patch(selection.next);
    }
  }
  project(chatId: number, messages: Message[]) {
    const selection = this.pending.get(chatId);
    return selection ? messages.map(message => message.id === selection.next.id ? selection.next : message) : messages;
  }
  begin(chatId: number, previous: Message, index: number): Selection | null {
    if (this.pending.has(chatId)) return null;
    const variant = this.client.getQueryData<Message[]>(this.variantsKey(chatId, previous.id))?.find(message => message.variant_index === index);
    if (!variant) return null;
    const selection = { chatId, previous, next: { ...variant, variant_count: previous.variant_count, audio: null } };
    this.pending.set(chatId, selection);
    this.changed(chatId);
    this.replace(chatId, selection.next);
    return selection;
  }
  finish(selection: Selection, success: boolean, serverMessage?: Message): Message | undefined {
    if (this.pending.get(selection.chatId) !== selection) return;
    this.pending.delete(selection.chatId);
    this.changed(selection.chatId);
    let message = success ? serverMessage ?? selection.next : selection.previous;
    if (success && serverMessage && selection.next.subagents?.length) {
      const traces = selection.next.subagents.filter(trace => trace.tool_call_id);
      message = { ...serverMessage, subagents: traces.reduce((current, trace) => withSubagentTrace(current, trace), serverMessage.subagents ?? []) };
    }
    this.replace(selection.chatId, message);
    return message;
  }
  accept(chatId: number, message: Message) {
    this.pending.delete(chatId);
    this.changed(chatId);
    this.replace(chatId, message);
  }
  private replace(chatId: number, message: Message) {
    this.rememberVariant(chatId, message);
    const snapshot = this.read(chatId);
    if (snapshot) this.remember(chatId, snapshot.messages.some(item => item.id === message.id)
      ? snapshot.messages.map(item => item.id === message.id ? message : item)
      : [...snapshot.messages, message], snapshot.hasMore);
  }
}
