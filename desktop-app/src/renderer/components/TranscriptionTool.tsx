import { Loader } from './Loader';
import { Fragment, memo, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useReducedMotion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useFileTranscription } from '../lib/file-transcription';
import { registerToolNav } from '../lib/tools';
import { findTranscript, formatTranscript, timecode, transcriptFile, transcriptFormats, type TranscriptCue, type TranscriptFormat, type TranscriptHighlight } from '../lib/transcript';
import { TranscriptFindBar } from './TranscriptFindBar';
import { TranscriptPlaybackControls } from './TranscriptPlaybackControls';
import { TranscriptTranslation } from './TranscriptTranslation';
import { TranscriptElapsed } from './TranscriptElapsed';
import { SegmentedControl } from './SegmentedControl';
import { DeleteTranscript, TranscriptHistory } from './TranscriptHistory';
import { getDictationLanguageOptions, getLanguageOptions, getSpeechRecognitionLanguage, type SpeechRecognitionSource } from '../lib/speechRecognition';
import { useDictationEngines } from './useDictationEngines';
import { Icon } from './Icon';
import { Select } from './Select';
import toggle from './MemoryPopover.module.scss';
import s from './TranscriptionTool.module.scss';

// Audio time updates several times a second. Only refresh the text on cue changes.
const Transcript = memo(function Transcript({ cues, stamped, active, play, highlights, current }: {
  cues: TranscriptCue[]; stamped: boolean; active?: number; play?: (ms: number) => void;
  highlights: Map<number, TranscriptHighlight[]>; current: number;
}) {
  const { t } = useTranslation();
  if (!cues.length) return <small role="status">{t('tools.transcription.wait')}</small>;
  const text = cues.map((cue, i) => {
    const parts = highlights.get(i);
    if (!parts) return cue.text;
    return <Fragment key={cue.start}>{parts.map(({ from, to, index }, j) =>
      <Fragment key={from}>
        {cue.text.slice(parts[j - 1]?.to ?? 0, from)}
        <mark aria-current={index === current}>{cue.text.slice(from, to)}</mark>
      </Fragment>
    )}{cue.text.slice(parts[parts.length - 1].to)}</Fragment>;
  });
  if (!stamped) return <p>{cues.map((cue, i) => <Fragment key={cue.start}>
    {i > 0 && ' '}<span aria-current={active === cue.start ? 'time' : undefined}>{text[i]}</span>
  </Fragment>)}</p>;
  return cues.map((cue, i) => <div className={s.cue} key={cue.start} aria-current={active === cue.start ? 'time' : undefined}>
    <button disabled={!play} title={play ? t('tools.transcription.jump', { time: timecode(cue.start) }) : undefined} onClick={() => play?.(cue.start)}>
      {timecode(cue.start)}
    </button>
    <span>{text[i]}</span>
  </div>);
});

export function TranscriptionTool() {
  const { t, i18n } = useTranslation();
  const label = (name: string) => t('tools.transcription.' + name);
  const session = useFileTranscription();
  const { state, update, select, start, stop, save, restore, scope } = session;
  const { saved, saving, engine, language, format, timestamps, status, processed, translating, version } = state;
  const translation = state.translations[version];
  const versions = useMemo(() => {
    const codes = Object.keys(state.translations).filter(code => state.translations[code].length === state.cues.length);
    if (!codes.length) return [];
    return getLanguageOptions(codes, i18n.resolvedLanguage ?? i18n.language)
      .map(option => ({ ...option, searchText: option.value }));
  }, [state.translations, state.cues.length, i18n.resolvedLanguage, i18n.language]);
  const cues = useMemo(() => version ? state.cues.map((cue, i) => ({ ...cue, text: translation[i] }))
    : state.cues, [state.cues, version, translation]);
  const file = state.file ?? saved;
  const archived = !!saved && !state.file;
  const converting = status === 'converting';
  const canPlay = !converting && !!(state.file || saved?.audioUrl);
  const mp3 = file && 'audioUrl' in file && /\.mp3$/i.test(file.name) ? file.audioUrl : null;
  const { statusQuery, serverQuery, options, server } = useDictationEngines();
  const audio = useRef<HTMLAudioElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [follow, setFollow] = useState(true);
  const reduceMotion = useReducedMotion();
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [settings, setSettings] = useState(false);
  const [find, setFind] = useState({ query: '', index: 0 });
  const matches = useMemo(() => ({ ...findTranscript(cues, find.query), cues }), [cues, find.query]);
  // Keep the search field responsive while thousands of highlights are being painted.
  const deferred = useDeferredValue(matches);
  const rendered = deferred.cues === cues ? deferred : matches;
  const running = status === 'running';
  const busy = converting || running || saving || !!translating;
  const close = useCallback(() => { select(null); setSettings(false); }, [select]);
  const canGoBack = !!file && !busy && !state.saveFailed;
  useEffect(() => registerToolNav('transcription', canGoBack ? close : null), [canGoBack, close]);
  const interrupted = status === 'stopped' || status === 'failed';
  const configure = settings || status === 'ready' || (status === 'failed' && !processed) || (status === 'done' && !cues.length);
  const canResume = interrupted && processed > 0;
  const supportsResume = !!window.electronAPI?.transcripts?.append;
  const available = (id: SpeechRecognitionSource) => id === 'server' ? server?.available
    : statusQuery.data?.[id]?.installed && statusQuery.data[id].runtimeAvailable !== false;
  const desktop = typeof window.electronAPI?.transcriptionPart === 'function';
  const languages = useMemo(() => getDictationLanguageOptions(engine, i18n.resolvedLanguage ?? i18n.language),
    [engine, i18n.resolvedLanguage, i18n.language]);
  const subtitles = format === 'srt' || format === 'vtt';
  const stamped = subtitles || timestamps;
  const active = playing || position > 0 ? cues.find(c => position >= c.start && position < c.end)?.start : undefined;
  const progress = duration ? Math.min(99, Math.floor(100 * processed / duration)) : 0;
  const selectedEngine = saved && !configure ? saved.engine : engine;
  const engineName = options.find(o => o.value === selectedEngine)?.label;
  const remote = selectedEngine === 'server';
  const checking = remote ? serverQuery.isPending : statusQuery.isPending;
  const source = remote ? [engineName, (!archived || configure) && server?.model].filter(Boolean).join(' · ') : label('local') + ' · ' + engineName;

  useLayoutEffect(() => {
    setFind(previous => previous.query ? { ...previous, index: 0 } : previous);
  }, [version]);
  const matchStart = rendered.starts[find.index];
  useLayoutEffect(() => {
    if (matchStart === undefined || rendered.query !== find.query) return;
    body.current?.querySelector('mark[aria-current="true"]')?.scrollIntoView({ block: 'center', inline: 'nearest' });
  }, [find, rendered.query, matchStart, stamped]);

  useLayoutEffect(() => {
    if (!playing || !follow || active === undefined) return;
    const pane = body.current;
    const current = pane?.querySelector('[aria-current="time"]');
    if (!pane || !current) return;
    const bounds = pane.getBoundingClientRect();
    const row = current.getBoundingClientRect();
    // Keep a little context below the current phrase without moving on every line.
    if (row.top >= bounds.top && row.bottom <= bounds.bottom - bounds.height * .15) return;
    const top = row.top - bounds.top - Math.max(0, (bounds.height - row.height) * .4);
    pane.scrollBy({ top, behavior: reduceMotion || Math.abs(top) > bounds.height ? 'instant' : 'smooth' });
  }, [active, follow, playing, stamped, reduceMotion, version]);

  function changeFollow(enabled: boolean) {
    // Cancel a smooth scroll already in flight before handing control back to the reader.
    const pane = body.current;
    if (!enabled && pane) pane.scrollTo({ top: pane.scrollTop, behavior: 'instant' });
    setFollow(enabled);
  }

  function stopFollowing() {
    if (playing && follow) changeFollow(false);
  }

  useEffect(() => {
    if (!cues.length) setFind({ query: '', index: 0 });
  }, [cues.length]);

  const media = file instanceof File ? file : file?.audioUrl;
  useEffect(() => {
    const player = audio.current;
    body.current?.scrollTo(0, 0);
    setFollow(true);
    setPlaying(false);
    setDuration(0);
    setPosition(0);
    if (!media || !player || converting) return;
    const url = media instanceof File ? URL.createObjectURL(media) : media;
    player.src = url;
    return () => {
      player.pause(); player.removeAttribute('src'); player.load();
      if (media instanceof File) URL.revokeObjectURL(url);
    };
  }, [media, converting]);

  function choose(files: FileList | null) {
    if (busy || !files?.length) return;
    if (files.length > 1) return toast.error(label('one'));
    const next = files[0];
    if (!next.size || !/\.(mp3|wav|flac|ogg|mp4)$/i.test(next.name)) return toast.error(label('invalid'));
    if (/\.mp4$/i.test(next.name) && !window.electronAPI.transcripts?.extractMp3) return toast.error(label('videoRestart'));
    void select(next, !!available(engine));
    setSettings(false);
  }

  const play = useCallback((from?: number) => {
    const player = audio.current;
    if (!player) return;
    if (from != null) player.currentTime = from / 1000;
    else if (!player.paused) { player.pause(); return; }
    void player.play().catch(error => {
      if (error.name !== 'AbortError') toast.error(t('tools.transcription.playFailed'));
    });
  }, [t]);

  async function exportMp3() {
    if (!file || !mp3 || !window.electronAPI.transcripts) return;
    try {
      const { canceled } = await window.electronAPI.transcripts.exportMp3(mp3, file.name);
      if (!canceled) toast.success(label('saved'));
    } catch { toast.error(label('exportFailed')); }
  }

  async function exportResult(copy: boolean) {
    try {
      if (copy) await window.electronAPI.writeClipboardText(formatTranscript(cues, format, timestamps));
      else {
        const name = (file!.name.replace(/\.[^.]+$/, '') || 'transcript') + (version ? '.' + version : '');
        const result = await window.electronAPI.saveFile(name + '.' + format, await transcriptFile(cues, format, timestamps, name));
        if (result.canceled) return;
      }
      toast.success(label(copy ? 'copied' : 'saved'));
    } catch { toast.error(label('exportFailed')); }
  }

  return <section className={s.root} aria-label={t('tools.panel.transcription')}
    onDragOver={event => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault(); event.stopPropagation();
      event.dataTransfer.dropEffect = busy ? 'none' : 'copy';
      if (!busy) setDrag(true);
    }}
    onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDrag(false); }}
    onDrop={event => { event.stopPropagation(); event.preventDefault(); setDrag(false); choose(event.dataTransfer.files); }}>
    <input hidden ref={input} type="file" accept=".mp3,.wav,.flac,.ogg,.mp4" onChange={event => {
      choose(event.target.files); event.target.value = '';
    }} />
    {drag && file && <div className={s.overlay}><Icon name="upload" size={26} />{label('drop')}</div>}
    {file && <div className={s.record}>
      <audio ref={audio} preload="metadata"
        onDurationChange={e => { if (Number.isFinite(e.currentTarget.duration)) setDuration(e.currentTarget.duration * 1000); }}
        onTimeUpdate={e => setPosition(e.currentTarget.currentTime * 1000)}
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} />
      <div className={s.row}>
        <button type="button" className={s.play} disabled={!canPlay} aria-label={label(playing ? 'pause' : 'play')} onClick={() => play()}>
          <Icon name={playing ? 'pause' : 'play'} size={17} />
        </button>
        <div className={s.file}><strong title={file.name}>{file.name}</strong>
          <small>{new Intl.NumberFormat(i18n.resolvedLanguage, {style:'unit',unit:'megabyte',maximumFractionDigits:2}).format(file.size / 1e6)}
            {saving ? ' · ' + label('saving') : saved && ' · ' + label(saved.audioUrl ? 'onDisk' : 'textOnly')}
          </small>
        </div>
        {mp3 && window.electronAPI.transcripts?.exportMp3 && <button className={s.mp3} type="button"
          onClick={() => void exportMp3()} title={label('saveMp3')} aria-label={label('saveMp3')}>
          <Icon name="download" size={15}/>MP3
        </button>}
        {saved && scope && !busy && <DeleteTranscript scope={scope} entry={saved} onDeleted={close}/>}
        {!busy && <button className={s.clear} title={label(saved ? 'back' : 'remove')} aria-label={label(saved ? 'back' : 'remove')}
          onClick={close}><Icon name="close" size={16} /></button>}
      </div>
      {canPlay && <div className={s.timeline}><span>{timecode(position)}</span>
        <input type="range" min="0" max={duration || 1} step="1" value={Math.min(duration, position)}
          disabled={!duration} aria-label={label('seek')} onChange={e => {
            setPosition(e.currentTarget.valueAsNumber);
            if (audio.current) audio.current.currentTime = e.currentTarget.valueAsNumber / 1000;
          }} />
        <span>{duration ? timecode(duration) : '–:–'}</span>
      </div>}
      {canPlay && <TranscriptPlaybackControls audio={audio} follow={cues.length ? follow : undefined} onFollow={changeFollow}/>}
      {!!cues.length && <TranscriptFindBar find={find} onChange={value => {
        if (value.query.trim()) stopFollowing();
        setFind(value);
      }} starts={matches.starts} play={canPlay ? play : undefined}/>}
      {versions.length > 0 && <div className={s.versions}>
        {versions.length === 1
          ? <SegmentedControl label={label('result')} value={version}
              options={[{ value: '', label: label('original') }, { value: versions[0].value, label: label('translation') + ' · ' + versions[0].value.toUpperCase() }]}
              onChange={value => update({ version: value })}/>
          : <Select floating searchable={versions.length > 5} maxVisibleItems={6} ariaLabel={label('result')}
              options={[{ value: '', label: label('original') }, ...versions]}
              displayLabel={version ? label('translation') + ' · ' + versions.find(option => option.value === version)?.label : undefined}
              value={version} onChange={value => update({ version: value })}/>}
      </div>}
    </div>}
    <div className={s.body} ref={body}
      onWheel={event => { if (event.deltaY && !event.ctrlKey) stopFollowing(); }}
      onTouchMove={stopFollowing}
      onPointerDown={event => {
        if (event.target === event.currentTarget && event.nativeEvent.offsetX >= event.currentTarget.clientWidth) stopFollowing();
      }}
      onKeyDown={event => {
        if (event.defaultPrevented || (event.key === ' ' && event.target instanceof HTMLButtonElement)) return;
        if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) stopFollowing();
      }}>
      {!file && <button className={s.drop} data-drag={drag} onClick={() => input.current?.click()} disabled={!desktop}>
        <span className={s.wave} aria-hidden="true">
          {[4,8,15,7,18,28,12,23,39,19,10,26,16,6].map((h,i) => <i key={i} style={{height:h}} />)}
          <span><Icon name="upload" size={22} /></span>
          {[6,14,24,10,18,34,44,21,10,24,16,7,11,4].map((h,i) => <i key={i} style={{height:h}} />)}
        </span>
        <strong>{label('drop')}</strong><small>MP3 · WAV · FLAC · OGG · MP4</small>
        <small>{label('videoHint')}</small>
        <span className={s.browse}>{label('browse')}</span>
      </button>}

      {!desktop && <div className={s.error} role="alert">{label('unsupported')}</div>}
      {!file && state.error && <div role="alert" className={s.error}>{label(state.error)}</div>}
      {!file && scope && window.electronAPI?.transcripts && <TranscriptHistory scope={scope} restore={restore}/>}
      {desktop && !window.electronAPI.transcripts && <small>{label('restart')}</small>}
      {state.saveFailed && <div className={s.row} role="alert"><small className={s.error}>{label('saveFailed')}</small>
        <button className={s.secondary} onClick={() => void save()}>{label('retry')}</button></div>}
      {configure ? <div className={s.config}>
        <div className={s.field}><span>{label('engine')}</span>
          <Select floating value={engine} ariaLabel={label('engine')} displayLabel={source}
            options={options.map(o => ({ ...o, disabled: !available(o.value as SpeechRecognitionSource) }))}
            onChange={value => {
              const next = value as SpeechRecognitionSource;
              update({ engine: next, language: getSpeechRecognitionLanguage(next) });
            }} />
        </div>
        {languages.length > 0 && <div className={s.field}><span>{t('settings.voice.recognitionLanguage')}</span>
          <Select floating searchable maxVisibleItems={5} value={language} ariaLabel={t('settings.voice.recognitionLanguage')}
            options={[{ value: 'auto', label: t('settings.voice.recognitionAuto') }, ...languages]} onChange={value => update({language:value})} />
        </div>}
        {desktop && <div className={s.note}>
          <Icon name={remote ? 'server' : 'lock'} size={15}/>
          {checking ? <Loader inline>{t('common.loading')}</Loader> : available(engine) ? label(remote ? 'serverInfo' : 'localInfo')
            : remote ? t('settings.voice.recognitionSourceServerUnavailable') : label('missing')}
        </div>}
      </div> : <div className={s.summary}>
        <div className={s.row}><strong>{label(status)}</strong>
          {(running || converting) && <button className={s.stop} onClick={stop}><Icon name="stop" size={14}/>{label('stop')}</button>}
          {!busy && archived && <button onClick={close}><Icon name="back" size={14}/>{label('back')}</button>}
        </div>
        <progress value={status === 'done' ? 100 : duration && !converting ? progress : undefined} max="100" aria-label={label(converting ? 'converting' : 'running')} />
        <div className={s.stats}>
          <span>{converting ? label('local') : t('tools.transcription.processed', { progress: timecode(processed) })}
            {running && duration > 0 && ' · ' + progress + '%'}</span>
          <TranscriptElapsed started={state.started} elapsed={state.elapsed} running={running || converting} />
        </div>
      </div>}

      {!configure && !busy && !state.saveFailed && (
        !canPlay ? <small>{label('audioMissing')}</small>
        : !supportsResume && (archived || canResume) ? <small>{label('resumeRestart')}</small>
        : <>
          <div className={s.runActions}>
            {canResume && <button className={s.primary} disabled={!available(selectedEngine)}
              onClick={() => void start(true)}>
              <Icon name="play" size={14}/>{t('tools.transcription.continueFrom', { time: timecode(processed) })}
            </button>}
            <button className={s.secondary} onClick={() => setSettings(true)}>
              <Icon name="restart" size={15}/>{label('again')}
            </button>
          </div>
          {canResume && !checking && (!available(selectedEngine) || remote) && <small className={s.note}>
            {remote ? (server?.available ? label('serverInfo') : t('settings.voice.recognitionSourceServerUnavailable')) : label('missing')}
          </small>}
        </>
      )}
      <div className={s.output}>
        <div className={s.field}><span>{label('format')}</span>
          <Select floating ariaLabel={label('format')} value={format} onChange={value => update({format:value as TranscriptFormat})}
            options={transcriptFormats.map(value => ({ value, label:value.toUpperCase() + ' · ' + label(value === 'srt' || value === 'vtt' ? 'subtitles' : value) }))} />
        </div>
        <div className={s.row}>
          <div><strong>{label('stamps')}</strong><small>{label(subtitles ? 'required' : format === 'json' ? 'bySeconds' : 'byClip')}</small></div>
          <button type="button" role="switch" aria-label={label('stamps')} aria-checked={stamped} disabled={subtitles}
            className={toggle.toggle + (stamped ? ' ' + toggle.toggleActive : '')} onClick={() => update({timestamps:!timestamps})}><span /></button>
        </div>
      </div>
      {file && state.error && <div role="alert" className={s.error}>{label(state.error)}</div>}
      {status === 'done' && !cues.length && <div role="status" className={s.error}>{label('noSpeech')}</div>}
      {settings && saved && <small className={s.note}>{label('restartCopy')}</small>}
      {configure && file && <div className={s.runActions}>
        {settings && <button type="button" className={s.secondary} onClick={() => setSettings(false)}>{t('common.cancel')}</button>}
        <button type="button" className={s.primary} disabled={!available(engine) || !desktop || busy}
          onClick={() => { body.current?.scrollTo(0, 0); setSettings(false); void start(); }}><Icon name="voice" />{label('run')}</button>
      </div>}

      {saved && !saving && !state.saveFailed && !running && !settings && cues.length > 0 && <TranscriptTranslation key={saved.id} session={session}/>}
      {(running || cues.length > 0) && <div className={s.transcript}>
        <div className={s.row}><strong>{label('result')}</strong>
          {!configure && <small>{source}</small>}
        </div>
        <Transcript cues={cues} stamped={stamped} active={active} play={canPlay ? play : undefined}
          highlights={rendered.highlights} current={find.index}/>
      </div>}
    </div>
    {!!cues.length && <footer className={s.actions}>
      <button className={s.secondary} onClick={() => void exportResult(true)}><Icon name="copy" size={16}/>{t('common.copy')}</button>
      <button className={s.primary} onClick={() => void exportResult(false)}><Icon name="download" size={16}/>{t('common.save')} {format.toUpperCase()}</button>
    </footer>}
  </section>;
}
