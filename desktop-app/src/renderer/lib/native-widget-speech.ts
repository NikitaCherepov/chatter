import { useEffect, useRef } from 'react';
import { appearanceConversation, type AppearanceShellState } from '../../main/appearance-shell-types';
import type { NativeWidgetSpeechContext, NativeWidgetSpeechUpdate } from '../../main/native-widget-windows';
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
