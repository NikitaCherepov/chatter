import { appearanceConversation, type AppearanceShellState } from '../../main/appearance-shell-types';
import type { ToolKind } from '../../main/tool-surfaces-types';
import type { WidgetNativeCommand, WidgetNativeEvent } from '../../main/widget-native-tools-types';

export function createWidgetNativeTools(
  token: string | undefined,
  emit: (channel: string, value: any) => void,
  onFocus?: (id: ToolKind) => void,
) {
  const api = window.electronAPI;
  let previous = '';
  let disposed = false;
  const forward = (command: WidgetNativeCommand) => {
    if (!disposed && token) void api.sendWidgetNativeCommand?.(token, command).catch(() => {});
  };
  const unsubscribe = token ? api.onWidgetNativeEvent?.((event: WidgetNativeEvent) => {
    if (disposed || event.token !== token) return;
    if (event.channel === 'tool-focus') onFocus?.(event.value);
    else emit(event.channel, event.value);
  }) : undefined;

  return {
    update(state: AppearanceShellState, visible: boolean) {
      const { chatId, viewId } = appearanceConversation(state);
      const value = state.scopeId ? { chatId, viewId, visible, scopeId: state.scopeId, tools: state.tools } : null;
      const key = JSON.stringify(value);
      if (key !== previous) {
        previous = key;
        forward({ channel: 'context', value });
      }
    },
    send(channel: string, value: unknown) {
      if (channel !== 'appearance-shell:channel' && channel !== 'appearance-shell:custom-tools' && channel !== 'appearance-shell:custom-tool-result'
        && channel !== 'appearance-shell:tool-place') return false;
      forward({ channel, value });
      return true;
    },
    dispose() {
      disposed = true;
      unsubscribe?.();
    },
  };
}

