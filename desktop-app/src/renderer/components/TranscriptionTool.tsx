import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useFileTranscription } from '../lib/file-transcription';
import { formatTranscript, timecode, transcriptFormats, type TranscriptCue, type TranscriptFormat } from '../lib/transcript';
import { getDictationLanguageOptions, getSpeechRecognitionLanguage, type SpeechRecognitionSource } from '../lib/speechRecognition';
import { useDictationEngines } from './useDictationEngines';
import { Icon } from './Icon';
import { Select } from './Select';
import toggle from './MemoryPopover.module.scss';
import s from './TranscriptionTool.module.scss';

function Elapsed({ started, elapsed, running }: { started: number; elapsed: number; running: boolean }) {
  const { t, i18n } = useTranslation();
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(performance.now()), 500);
    return () => clearInterval(timer);
  }, [running, started]);
  const time = !running && elapsed < 10_000 ? new Intl.NumberFormat(i18n.resolvedLanguage, {
    style: 'unit', unit: 'second', maximumFractionDigits: 1,
  }).format(elapsed / 1000) : timecode(running ? now - started : elapsed);
  return <span>{t('tools.transcription.elapsed')} {time}</span>;
}

// Audio time updates several times a second. Only refresh the text on cue changes.
const Transcript = memo(function Transcript({ cues, stamped, active, play }: {
  cues: TranscriptCue[]; stamped: boolean; active?: number; play: (ms: number) => void;
}) {
  const { t } = useTranslation();
  if (!cues.length) return <small role="status">{t('tools.transcription.wait')}</small>;
  if (!stamped) return <p>{cues.map(c => c.text).join(' ')}</p>;
  return cues.map(cue => <div className={s.cue} key={cue.start} data-active={active === cue.start}>
    <button title={t('tools.transcription.jump', { time: timecode(cue.start) })} onClick={() => play(cue.start)}>
      {timecode(cue.start)}
    </button>
    <span>{cue.text}</span>
  </div>);
});

export function TranscriptionTool() {
  const { t, i18n } = useTranslation();
  const label = (name: string) => t('tools.transcription.' + name);
  const { state, update, select, start, stop } = useFileTranscription();
  const { file, engine, language, format, timestamps, status, processed, cues } = state;
  const { statusQuery, serverQuery, options, server } = useDictationEngines();
  const audio = useRef<HTMLAudioElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [settings, setSettings] = useState(false);
  const running = status === 'running';
  const configure = status === 'ready' || settings || status === 'failed' || (status === 'done' && !cues.length);
  const available = (id: SpeechRecognitionSource) => id === 'server' ? server?.available
    : statusQuery.data?.[id]?.installed && statusQuery.data[id].runtimeAvailable !== false;
  const desktop = typeof window.electronAPI?.transcriptionPart === 'function';
  const languages = useMemo(() => getDictationLanguageOptions(engine, i18n.resolvedLanguage ?? i18n.language),
    [engine, i18n.resolvedLanguage, i18n.language]);
  const subtitles = format === 'srt' || format === 'vtt';
  const stamped = subtitles || timestamps;
  const active = stamped && (playing || position > 0) ? cues.find(c => position >= c.start && position < c.end)?.start : undefined;
  const progress = duration ? Math.min(99, Math.floor(100 * processed / duration)) : 0;
  const engineName = options.find(o => o.value === engine)?.label;
  const remote = engine === 'server';
  const checking = remote ? serverQuery.isPending : statusQuery.isPending;
  const source = remote ? [engineName, server?.model].filter(Boolean).join(' · ') : label('local') + ' · ' + engineName;

  useEffect(() => {
    const player = audio.current;
    body.current?.scrollTo(0, 0);
    setPlaying(false);
    setDuration(0);
    setPosition(0);
    if (!file || !player) return;
    const url = URL.createObjectURL(file);
    player.src = url;
    return () => { player.pause(); player.removeAttribute('src'); URL.revokeObjectURL(url); };
  }, [file]);

  function choose(files: FileList | null) {
    if (running || !files?.length) return;
    if (files.length > 1) return toast.error(label('one'));
    const next = files[0];
    if (!next.size || !/\.(mp3|wav|flac|ogg)$/i.test(next.name)) return toast.error(label('invalid'));
    select(next);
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

  async function exportResult(copy: boolean) {
    const text = formatTranscript(cues, format, timestamps);
    try {
      if (copy) await window.electronAPI.writeClipboardText(text);
      else {
        const name = file!.name.replace(/\.[^.]+$/, '') || 'transcript';
        const result = await window.electronAPI.saveFile(name + '.' + format, new TextEncoder().encode(text).buffer);
        if (result.canceled) return;
      }
      toast.success(label(copy ? 'copied' : 'saved'));
    } catch { toast.error(label('exportFailed')); }
  }

  return <section className={s.root} aria-label={t('tools.panel.transcription')}
    onDragOver={event => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault(); event.stopPropagation();
      event.dataTransfer.dropEffect = running ? 'none' : 'copy';
      if (!running) setDrag(true);
    }}
    onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDrag(false); }}
    onDrop={event => { event.stopPropagation(); event.preventDefault(); setDrag(false); choose(event.dataTransfer.files); }}>
    <input hidden ref={input} type="file" accept=".mp3,.wav,.flac,.ogg" onChange={event => {
      choose(event.target.files); event.target.value = '';
    }} />
    {drag && file && <div className={s.overlay}><Icon name="upload" size={26} />{label('drop')}</div>}
    {file && <div className={s.record}>
      <audio ref={audio} preload="metadata"
        onDurationChange={e => { if (Number.isFinite(e.currentTarget.duration)) setDuration(e.currentTarget.duration * 1000); }}
        onTimeUpdate={e => setPosition(e.currentTarget.currentTime * 1000)}
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} />
      <div className={s.row}>
        <button type="button" className={s.play} aria-label={label(playing ? 'pause' : 'play')} onClick={() => play()}>
          <Icon name={playing ? 'pause' : 'play'} size={17} />
        </button>
        <div className={s.file}><strong title={file.name}>{file.name}</strong>
          <small>{new Intl.NumberFormat(i18n.resolvedLanguage, {style:'unit',unit:'megabyte',maximumFractionDigits:2}).format(file.size / 1e6)}</small>
        </div>
        {!running && <button className={s.clear} title={label('remove')} aria-label={label('remove')}
          onClick={() => { select(null); setSettings(false); }}><Icon name="close" size={16} /></button>}
      </div>
      <div className={s.timeline}><span>{timecode(position)}</span>
        <input type="range" min="0" max={duration || 1} step="1" value={Math.min(duration, position)}
          disabled={!duration} aria-label={label('seek')} onChange={e => {
            setPosition(e.currentTarget.valueAsNumber);
            if (audio.current) audio.current.currentTime = e.currentTarget.valueAsNumber / 1000;
          }} />
        <span>{duration ? timecode(duration) : '–:–'}</span>
      </div>
    </div>}
    <div className={s.body} ref={body}>
      {!file && <button className={s.drop} data-drag={drag} onClick={() => input.current?.click()} disabled={!desktop}>
        <span className={s.wave} aria-hidden="true">
          {[4,8,15,7,18,28,12,23,39,19,10,26,16,6].map((h,i) => <i key={i} style={{height:h}} />)}
          <span><Icon name="upload" size={22} /></span>
          {[6,14,24,10,18,34,44,21,10,24,16,7,11,4].map((h,i) => <i key={i} style={{height:h}} />)}
        </span>
        <strong>{label('drop')}</strong><small>MP3 · WAV · FLAC · OGG</small>
        <span className={s.browse}>{label('browse')}</span>
      </button>}

      {!desktop && <div className={s.error} role="alert">{label('unsupported')}</div>}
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
          {checking ? t('common.loading') : available(engine) ? label(remote ? 'serverInfo' : 'localInfo')
            : remote ? t('settings.voice.recognitionSourceServerUnavailable') : label('missing')}
        </div>}
      </div> : <div className={s.summary}>
        <div className={s.row}><strong>{label(status)}</strong>
          {running && <button className={s.stop} onClick={stop}><Icon name="stop" size={14}/>{label('stop')}</button>}
          {!running && <button onClick={() => setSettings(true)}><Icon name="restart" size={14}/>{label('again')}</button>}
        </div>
        <progress value={status === 'done' ? 100 : duration ? progress : undefined} max="100" aria-label={label('running')} />
        <div className={s.stats}><span>{t('tools.transcription.processed', { progress: timecode(processed) })}
          {running && duration > 0 && ' · ' + progress + '%'}</span>
          <Elapsed started={state.started} elapsed={state.elapsed} running={running} />
        </div>
      </div>}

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
      {state.error && <div role="alert" className={s.error}>{label(state.error)}</div>}
      {status === 'done' && !cues.length && <div role="status" className={s.error}>{label('noSpeech')}</div>}
      {configure && file && <button type="button" className={s.primary} disabled={!available(engine) || !desktop}
        onClick={() => { body.current?.scrollTo(0, 0); setSettings(false); void start(); }}><Icon name="voice" />{label('run')}</button>}

      {(running || cues.length > 0) && <div className={s.transcript}>
        <div className={s.row}><strong>{label('result')}</strong>
          {!configure && <small>{source}</small>}
        </div>
        <Transcript cues={cues} stamped={stamped} active={active} play={play}/>
      </div>}
    </div>
    {!!cues.length && <footer className={s.actions}>
      <button className={s.secondary} onClick={() => void exportResult(true)}><Icon name="copy" size={16}/>{t('common.copy')}</button>
      <button className={s.primary} onClick={() => void exportResult(false)}><Icon name="download" size={16}/>{t('common.save')} {format.toUpperCase()}</button>
    </footer>}
  </section>;
}
