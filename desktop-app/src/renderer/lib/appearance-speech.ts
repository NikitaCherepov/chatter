import { appearanceConversation, type AppearanceShellState, type AppearanceSpeechLevel } from '../../main/appearance-shell-types';
import { ttsGetPlaybackLevel } from './tts';

export type WidgetSpeechSource = {
  subscribe(listener: () => void): () => void;
  sample(state: AppearanceShellState): AppearanceSpeechLevel | null;
};

export function appearanceSpeechLevel(state: AppearanceShellState | undefined, read = ttsGetPlaybackLevel): AppearanceSpeechLevel | null {
  if (!state?.scopeId || state.speech?.status !== 'playing' || state.speech.messageId === null) return null;
  const { chatId, viewId } = appearanceConversation(state);
  if (chatId === null) return null;
  const level = read(state.speech.messageId);
  return level === null ? null : { scopeId: state.scopeId, chatId, viewId, messageId: state.speech.messageId, level };
}
