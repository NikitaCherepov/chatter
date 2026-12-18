import {
  cloneThemeStorageValue,
  validThemeStorageKey,
  type ThemeStorageSnapshot,
} from './theme-storage-types';
/** Local, disposable sample data. No service dispatch and no persistent storage. */
export class InteractiveSample {
  private snapshot: ThemeStorageSnapshot = { revision: 0, values: {} };
  private tools: Record<string, unknown> = {};
  constructor(manifest?: string) {
    try {
      const preview = JSON.parse(manifest ?? '{}').preview ?? {};
      if (preview.storage && typeof preview.storage === 'object' && !Array.isArray(preview.storage))
        for (const [key, value] of Object.entries(preview.storage))
          if (validThemeStorageKey(key)) this.snapshot.values[key] = cloneThemeStorageValue(value);
      if (preview.tools && typeof preview.tools === 'object' && !Array.isArray(preview.tools))
        this.tools = preview.tools;
    } catch {
      this.snapshot = { revision: 0, values: {} };
    }
  }
  action(state: import('./appearance-shell-types').AppearanceShellState, action: any) {
    if (action?.type === 'openChat' && state.chats.some(chat => chat.id === action.id))
      return { ...state, view: 'conversation' as const, activeChatId: action.id, conversation: { viewId: 'main', chatId: action.id } };
    if (action?.type === 'home') return { ...state, view: 'home' as const, activeChatId: null, conversation: { viewId: 'main', chatId: null } };
    if (action?.type === 'search' && typeof action.query === 'string') return { ...state, query: action.query };
    if (action?.type === 'sendMessage' && typeof action.text === 'string' && action.text.trim()) {
      const last = state.messages.at(-1);
      if (last) return { ...state, messages: [...state.messages, { ...last, id: Math.max(...state.messages.map(item => item.id), 0) + 1,
        role: 'user', content: action.text, createdAt: Date.now(), isOwn: true }] };
    }
    return state;
  }
  handle(channel: string, value: any): { channel: string; value: unknown } | undefined {
    if (channel === 'appearance-shell:request')
      return {
        channel: 'appearance-shell:result',
        value: {
          requestId: value?.requestId,
          ...(value?.method === 'service'
            ? {
                result:
                  value.operation === 'tools.list'
                    ? { tools: [] }
                    : (this.tools[value.operation] ?? null),
              }
            : { error: 'widget_preview_readonly' }),
        },
      };
    if (channel === 'appearance-shell:storage') {
      const { request, requestId } = value ?? {};
      try {
        if (
          !request ||
          !['read', 'set', 'remove'].includes(request.operation) ||
          (request.operation !== 'read' && !validThemeStorageKey(request.key))
        )
          throw Error();
        if (request.operation === 'set') {
          this.snapshot.values[request.key] = cloneThemeStorageValue(request.value);
          this.snapshot.revision++;
        }
        if (request.operation === 'remove') {
          delete this.snapshot.values[request.key];
          this.snapshot.revision++;
        }
        return {
          channel: 'appearance-shell:storage-result',
          value: { requestId, snapshot: structuredClone(this.snapshot) },
        };
      } catch {
        return {
          channel: 'appearance-shell:storage-result',
          value: { requestId, error: 'theme_storage_invalid_request' },
        };
      }
    }
    return undefined;
  }
}
