import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from './Icon';
import toggle from './MemoryPopover.module.scss';
import s from './TranscriptionTool.module.scss';

const volumeKey = 'chatter:transcription-volume';

export function TranscriptPlaybackControls({ audio, follow, onFollow }: {
  audio: RefObject<HTMLAudioElement | null>; follow?: boolean; onFollow: (value: boolean) => void;
}) {
  const { t } = useTranslation();
  const [volume, setVolume] = useState(() => {
    const saved = Number(localStorage.getItem(volumeKey) ?? 100);
    return saved >= 0 && saved <= 100 ? saved : 100;
  });
  const previous = useRef(100);
  useLayoutEffect(() => {
    if (audio.current) audio.current.volume = volume / 100;
    if (volume) previous.current = volume;
  }, [audio, volume]);

  const change = (level: number) => {
    setVolume(level);
    localStorage.setItem(volumeKey, String(level));
  };
  const action = t(volume ? 'tools.transcription.mute' : 'tools.transcription.unmute');

  return <div className={s.playback}>
    <div className={s.volume}>
      <button type="button" className={s.clear} title={action} aria-label={action}
        onClick={() => change(volume ? 0 : previous.current)}>
        <Icon name={volume ? 'volume' : 'volumeOff'} size={17}/>
      </button>
      <input type="range" min="0" max="100" step="1" value={volume} aria-label={t('tools.transcription.volume')}
        aria-valuetext={volume + '%'} onChange={event => change(event.currentTarget.valueAsNumber)}/>
      <span>{volume}%</span>
    </div>
    {follow !== undefined && <button type="button" className={s.follow} role="switch" aria-checked={follow}
      aria-label={t('tools.transcription.follow')} onClick={() => onFollow(!follow)}>
      {t('tools.transcription.follow')}
      <span aria-hidden="true" className={toggle.toggle + (follow ? ' ' + toggle.toggleActive : '')}><span/></span>
    </button>}
  </div>;
}
