import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { getTtsSettings, isServerSpeechModel, ttsGetPlaybackLevel, ttsSpeak, ttsSubscribePlaybackLevel } from '../lib/tts';
import type { Message, MessageAudio } from '../lib/api';
import { messageSpeechText } from '../lib/work-log-content';
import s from './MessageSpeechActions.module.scss';

const subscribeSettings = (listener: () => void) => {
  window.addEventListener('chatter-voice-settings-changed', listener);
  return () => window.removeEventListener('chatter-voice-settings-changed', listener);
};
const inactive = () => () => {};
const selectedModel = () => getTtsSettings().modelId;
const icon = { width: 12, height: 12, viewBox: '0 0 24 24', 'aria-hidden': true } as const;

/** Ordinary playback reuses the saved take; regeneration explicitly replaces it on success. */
export function MessageSpeechActions({ message, playing, disabled, className, playingClassName, onGenerated }: {
  message: Message; playing: boolean; disabled?: boolean; className: string; playingClassName: string;
  onGenerated: (id: number, audio: MessageAudio) => void;
}) {
  const { t } = useTranslation();
  const model = useSyncExternalStore(subscribeSettings, selectedModel);
  const level = useSyncExternalStore(playing ? ttsSubscribePlaybackLevel : inactive,
    () => playing ? ttsGetPlaybackLevel(message.id) : null);
  const run = (regenerate = false) => {
    const text = messageSpeechText(message);
    ttsSpeak(message.id, text, text !== message.content && !message.audio?.source_text ? null : message.audio,
      onGenerated, { regenerate, messageContent: message.content, onError: () => toast.error(t('chat.message.speechFailed')) });
  };
  const label = playing ? t('chat.message.stopSpeaking') : message.audio?.url ? t('chat.message.playSpeech') : t('chat.message.speak');
  return <>
    <button type="button" className={`${className} ${s.button} ${playing ? playingClassName : ''}`} title={label} aria-label={label}
      disabled={disabled} onClick={event => { event.stopPropagation(); run(); }}>
      {playing ? <svg {...icon} fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>
        : <svg {...icon} fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"/></svg>}
      {level !== null && <span className={s.meter} aria-hidden="true"
        style={{ transform: "scaleX(" + (.15 + Math.sqrt(level) * .85) + ")" }} />}
    </button>
    {message.audio?.url && isServerSpeechModel(model) && <button type="button" className={className}
      title={t('chat.message.regenerateSpeech')} aria-label={t('chat.message.regenerateSpeech')}
      disabled={disabled || playing} onClick={event => { event.stopPropagation(); run(true); }}>
      <svg {...icon} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 9a9 9 0 0 1 15-5l3 3M21 3v4h-4M21 15A9 9 0 0 1 6 20l-3-3M3 21v-4h4"/>
      </svg>
    </button>}
  </>;
}
