import { appearanceConversation, type AppearanceShellState, type AppearanceSpeechLevel } from '../../main/appearance-shell-types';
import type { NativeWidgetSpeechUpdate } from '../../main/native-widget-windows';

export type WidgetSpeechSource = {
  subscribe(listener: () => void): () => void;
  sample(state: AppearanceShellState): AppearanceSpeechLevel | null;
};

export function appearanceSpeechLevel(state: AppearanceShellState | undefined, read: (messageId: number) => number | null): AppearanceSpeechLevel | null {
  if (!state?.scopeId || state.speech?.status !== 'playing' || state.speech.messageId === null) return null;
  const { chatId, viewId } = appearanceConversation(state);
  if (chatId === null) return null;
  const level = read(state.speech.messageId);
  return level === null ? null : { scopeId: state.scopeId, chatId, viewId, messageId: state.speech.messageId, level };
}

export function createNativeWidgetSpeechFeed() {
  const listeners = new Set<() => void>();
  let latest: NativeWidgetSpeechUpdate | undefined;
  return {
    receive(update: NativeWidgetSpeechUpdate) {
      if (latest && update.revision <= latest.revision) return false;
      latest = update;
      listeners.forEach(listener => listener());
      return true;
    },
    source(scope: string): WidgetSpeechSource {
      return {
        subscribe(listener) {
          listeners.add(listener);
          return () => { listeners.delete(listener); };
        },
        sample(state) {
          const current = latest?.scope === scope ? latest.value : null;
          const { chatId, viewId } = appearanceConversation(state);
          if (current?.chatId !== chatId || current.viewId !== viewId || current.speech.status !== state.speech.status
            || current.speech.messageId !== state.speech.messageId) return null;
          return appearanceSpeechLevel(state, () => current.level);
        },
      };
    },
  };
}
