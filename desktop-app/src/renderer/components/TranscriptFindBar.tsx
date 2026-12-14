import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { timecode } from '../lib/transcript';
import { Icon } from './Icon';
import s from './TranscriptionTool.module.scss';

type Find = { query: string; index: number };

export function TranscriptFindBar({ find, onChange, starts, play }: {
  find: Find; onChange: (value: Find) => void; starts: number[]; play?: (ms: number) => void;
}) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const { query, index } = find;
  const count = starts.length;
  const navigate = (step: number) => {
    if (count) onChange({ query, index: (index + step + count) % count });
  };
  const clear = () => {
    onChange({ query: '', index: 0 });
    input.current?.focus();
  };
  const listen = t('tools.transcription.jump', { time: timecode(starts[index] ?? 0) });

  return <div className={s.find} onKeyDown={event => {
    if (event.nativeEvent.isComposing || event.key !== 'Escape' || !query) return;
    event.preventDefault();
    event.stopPropagation();
    clear();
  }}>
    {play && count > 0
      ? <button className={s.clear} title={listen} aria-label={listen} onClick={() => play(starts[index])}>
        <Icon name="play" size={15}/>
      </button>
      : <Icon name="search" size={16}/>}
    <input ref={input} type="text" role="searchbox" value={query} spellCheck={false}
      aria-label={t('tools.transcription.search')} placeholder={t('tools.transcription.search')}
      onChange={event => onChange({ query: event.target.value, index: 0 })}
      onKeyDown={event => {
        if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
        event.preventDefault();
        navigate(event.shiftKey ? -1 : 1);
      }}/>
    <small aria-live="polite">{query.trim() && (count ? `${index + 1} / ${count}` : t('common.nothingFound'))}</small>
    {count > 0 && <>
      <button className={s.clear} title={t('chat.find.previous')} aria-label={t('chat.find.previous')} onClick={() => navigate(-1)}>
        <Icon className={s.vertical} name="back" size={16}/>
      </button>
      <button className={s.clear} title={t('chat.find.next')} aria-label={t('chat.find.next')} onClick={() => navigate(1)}>
        <Icon className={s.vertical} name="next" size={16}/>
      </button>
    </>}
    {query && <button className={s.clear} title={t('settings.navigation.clear')} aria-label={t('settings.navigation.clear')} onClick={clear}>
      <Icon name="close" size={15}/>
    </button>}
  </div>;
}
