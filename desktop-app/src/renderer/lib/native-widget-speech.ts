import { useEffect, useRef } from 'react';
import { appearanceConversation, type AppearanceShellState } from '../../main/appearance-shell-types';
import type { NativeWidgetSpeechContext } from '../../main/native-widget-windows';
import { appearanceSpeechLevel, type WidgetSpeechSource } from './appearance-speech';
import { captureDesktopRequestScope } from './api';
import { ttsGetPlaybackLevel, ttsSubscribePlaybackLevel } from './tts';

export function useNativeWidgetSpeechPublisher(scope: string, state: AppearanceShellState, enabled: boolean) {
  const { chatId, viewId } = appearanceConversation(state);
  const { messageId, status } = state.speech;
  const dice = state.dice;
  const current = useRef({ chatId, viewId, messageId, status, dice });
  current.current = { chatId, viewId, messageId, status, dice };
  const publishCurrent = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    const send = window.electronAPI?.publishNativeWidgetSpeech;
    if (!enabled || !send || window.electronAPI.platform !== 'win32') return;
    const ownsScope = captureDesktopRequestScope();
    let last = "";
    function publish() {
      if (!ownsScope()) return;
      const { chatId, viewId, messageId, status, dice } = current.current;
      const value: NativeWidgetSpeechContext | null = chatId === null ? null : {
        chatId, viewId, speech: { messageId, status }, dice,
        level: messageId !== null && status === 'playing' ? ttsGetPlaybackLevel(messageId) : null,
      };
      const key = JSON.stringify(value);
      if (last === key) return;
      last = key;
      void send(scope, value).catch(() => {});
    }
    publishCurrent.current = publish;
    const unsubscribe = ttsSubscribePlaybackLevel(publish);
    return () => {
      unsubscribe();
      publishCurrent.current = undefined;
      if (ownsScope()) void send(scope, null).catch(() => {});
    };
  }, [enabled, scope]);
  useEffect(() => { publishCurrent.current?.(); }, [enabled, scope, chatId, viewId, messageId, status, dice?.enabled, dice?.mode, dice?.value, dice?.status]);
}

/** In-process widgets use the chat player's playback level directly. */
export const localWidgetSpeechSource: WidgetSpeechSource = {
  subscribe: ttsSubscribePlaybackLevel,
  sample: state => appearanceSpeechLevel(state, ttsGetPlaybackLevel),
};
