import { accountScope } from './storage-identity';
import { useEffect, useSyncExternalStore } from 'react';
import { ApiError, captureDesktopRequestScope, trackDesktopOperation, type ReasoningLevel } from './api';
import { generateUtility } from './utility-ai';
import { getSpeechRecognitionLanguage, getSpeechRecognitionSource } from './speechRecognition';
import { transcribeWavOnServer } from './transcription';
import type { TranscriptCue, TranscriptFormat } from './transcript';
import type { AudioFileOptions, SavedTranscript, TranscriptEntry, TranscriptionFile, TranscriptTranslations } from '../../main/voice-transcription-contract';

type State = AudioFileOptions & {
  file: TranscriptionFile | null;
  saved: TranscriptEntry | null;
  saving: boolean;
  saveFailed: boolean;
  format: TranscriptFormat;
  timestamps: boolean;
  status: 'ready' | 'converting' | 'running' | 'done' | 'stopped' | 'failed';
  started: number;
  elapsed: number;
  processed: number;
  cues: TranscriptCue[];
  translations: TranscriptTranslations;
  target: string;
  version: string; // Empty selects the original, independently of any translation in progress.
  translating?: { count: number; end: number; phase: string; started: number };
  translationError?: string;
  error?: string;
};

const empty = { status: 'ready', started: 0, elapsed: 0, processed: 0, error: undefined,
  saved: null, saving: false, saveFailed: false, translations: {}, target: '', version: '',
  translating: undefined, translationError: undefined } as const;

function archiveScope() {
  try {
    const id = JSON.parse(localStorage.getItem('chatter_user') || 'null')?.id;
    return Number.isSafeInteger(id) && id > 0 ? accountScope(id) : null;
  } catch { return null; }
}

// A sidebar, a floating tool and fullscreen can mount in succession in the same window.
// The job also finishes and saves if the sidebar is closed.
function createSession() {
  const current = captureDesktopRequestScope();
  const scope = archiveScope();
  const engine = getSpeechRecognitionSource();
  let defaults = { engine, language: getSpeechRecognitionLanguage(engine) };
  let state: State = { ...empty, ...defaults, cues: [], file: null, format: 'txt', timestamps: true };
  const listeners = new Set<() => void>();
  const update = (patch: Partial<State>) => {
    state = { ...state, ...patch };
    listeners.forEach(fn => fn());
  };
  let active: AbortController | undefined;
  let videoId: string | undefined;
  function releaseVideo() {
    if (videoId) void window.electronAPI.transcripts?.releaseMp3(videoId).catch(() => {});
    videoId = undefined;
  }
  function stop() {
    active?.abort();
  }
  async function save() {
    const { file, saved, engine, language, format, timestamps, status, elapsed, processed, cues } = state;
    if (!current() || !cues.length || state.saving || status === 'ready' || status === 'running' || status === 'converting') return;
    if (saved && processed === saved.processed && status !== 'done') return;
    update({ saving: true, saveFailed: false });
    try {
      const archive = window.electronAPI.transcripts;
      if (!scope || !archive) throw Error('archive_unavailable');
      const progress = { format, timestamps, status, elapsed, processed } as const;
      if (saved) {
        update({ saved: await archive.append(scope, saved.id, saved.processed, {
          ...progress, cues: cues.filter(cue => cue.start >= saved.processed),
        }) });
      } else if (file) {
        update({ saved: await archive.save(scope, {
          ...progress, name: file.name, size: file.size, engine, language, cues,
        }, file) });
      }
    } catch { update({ saveFailed: true }); }
    finally { update({ saving: false }); }
  }
  async function translate(target: string, model: string, level: ReasoningLevel | null, redo = false) {
    const { saved, cues, translations } = state;
    const archive = window.electronAPI.transcripts;
    if (active || !current() || !scope || !saved || !archive?.saveTranslation || !cues.length) return;
    let texts = redo ? [] : translations[target] ?? [];
    if (texts.length === cues.length) {
      update({ target, version: target, translationError: undefined });
      return true;
    }
    const controller = active = new AbortController();
    const { signal } = controller;
    const started = performance.now();
    update({ target, translationError: undefined });
    try {
      while (current() && texts.length < cues.length) {
        signal.throwIfAborted();
        const offset = texts.length;
        const lines: string[] = [];
        let size = 0;
        // Get a small first checkpoint quickly, then amortize the prompt over longer batches.
        for (const cue of cues.slice(offset, offset + (offset ? 16 : 6))) {
          if (lines.length && size + cue.text.length > (offset ? 2000 : 800)) break;
          lines.push(cue.text);
          size += cue.text.length;
        }
        const previous = texts.slice(-2).map((translation, i) => ({
          source: cues[Math.max(0, offset - 2) + i].text.slice(-500), translation: translation.slice(-500),
        }));
        const batch = { count: offset, end: offset + lines.length, started };
        update({ translating: { ...batch, phase: 'waiting' } });
        const result = await generateUtility<{ lines: string[] }>('/api/v1/transcription/translate', {
          language: target, preferred_model: model, reasoning_level: level, lines, previous,
          next: cues[batch.end]?.text.slice(0, 500) ?? '',
        }, {
          signal: AbortSignal.any([signal, AbortSignal.timeout(195_000)]), scopeCurrent: current,
          onProgress: ({ type, text }) => {
            if (current() && !signal.aborted && type === 'status' && (text === 'writing' || text === 'reasoning'))
              update({ translating: { ...batch, phase: text } });
          },
        });
        signal.throwIfAborted();
        if (!current()) return;
        if (!Array.isArray(result.lines) || result.lines.length !== lines.length ||
            !result.lines.every(line => typeof line === 'string' && line.trim())) throw Error('translation_incomplete');
        texts = texts.concat(result.lines);
        // Keep a finished translation usable until the whole replacement can be saved atomically.
        if (redo && texts.length < cues.length) continue;
        try { await archive.saveTranslation(scope, saved.id, target, texts); }
        catch { update({ translationError: 'translationSaveFailed' }); return; }
        update({ translations: { ...translations, [target]: texts },
          ...(texts.length === cues.length && { version: target }) });
      }
      return texts.length === cues.length;
    } catch (error) {
      if (!signal.aborted && current()) update({ translationError:
        error instanceof ApiError && error.status === 429 ? 'translationQuota' :
        error instanceof ApiError && error.status === 404 ? 'translationBackend' :
        error instanceof Error && (error.name === 'TimeoutError' || error.message === 'translation_timeout') ? 'translationTimeout' :
        error instanceof Error && error.message === 'translation_incomplete' ? 'translationIncomplete' : 'translationFailed' });
    } finally {
      active = undefined;
      update({ translating: undefined });
    }
  }
  async function start(resume = false) {
    const { saved } = state;
    const { engine, language } = resume && saved ? saved : state;
    const file = saved?.audioUrl ? { name: saved.name, size: saved.size, audioUrl: saved.audioUrl } : state.file;
    if (!file || active || state.saving || !current()) return;
    const offsetMs = resume ? state.processed : 0;
    const elapsed = resume ? state.elapsed : 0;
    const id = crypto.randomUUID();
    const controller = active = new AbortController();
    const { signal } = controller;
    const cancel = () => { void window.electronAPI.cancelTranscription(id).catch(() => {}); };
    signal.addEventListener('abort', cancel, { once: true });
    const started = performance.now() - elapsed;
    if (resume) {
      update({ status: 'running', started, error: undefined, version: '', translationError: undefined });
    } else {
      update({ ...empty, file, cues: [], status: 'running', started });
    }
    try {
      let first = true;
      while (current()) {
        const part = await window.electronAPI.transcriptionPart(id, first ? { file, engine, language, offsetMs } : undefined);
        signal.throwIfAborted();
        if (!current()) break;
        if (!part) {
          update({ status: 'done' });
          return;
        }
        first = false;
        const text = (part.wav && engine === 'server'
          ? await transcribeWavOnServer(part.wav, language, signal, current) : part.text)?.trim();
        signal.throwIfAborted();
        if (current()) update({
          processed: part.processed,
          cues: text ? [...state.cues, { start: part.start, end: part.end, text }] : state.cues,
        });
      }
      stop();
    } catch (error) {
      if (!signal.aborted) {
        cancel();
        const message = String(error);
        update({ status: 'failed', error: message.includes('quota_exceeded') ? 'quota'
          : /audio_file_invalid|ENOENT|EACCES/.test(message) ? 'invalid'
          : engine === 'server' ? 'serverFailed' : 'localFailed' });
      }
    } finally {
      signal.removeEventListener('abort', cancel);
      active = undefined;
      update({ elapsed: performance.now() - started, ...(signal.aborted && { status: 'stopped' }) });
      await save();
    }
  }
  async function select(file: File | null, localReady = false) {
    if (active || state.saving || !current()) return;
    releaseVideo();
    if (!file || !/\.mp4$/i.test(file.name)) {
      update({ ...empty, cues: [], file });
      return;
    }
    const archive = window.electronAPI.transcripts;
    if (!scope || !archive?.extractMp3) {
      update({ error: 'videoRestart' });
      return;
    }
    const controller = active = new AbortController();
    const id = videoId = crypto.randomUUID();
    controller.signal.addEventListener('abort', releaseVideo, { once: true });
    update({ ...empty, file, cues: [], status: 'converting', format: state.format === 'vtt' ? 'vtt' : 'srt',
      started: performance.now() });
    try {
      const audio = await archive.extractMp3(scope, id, file);
      controller.signal.throwIfAborted();
      if (!current()) { releaseVideo(); return; }
      update({ file: audio, status: 'ready' });
    } catch (error) {
      releaseVideo();
      update({ ...empty, file: null, error: controller.signal.aborted ? undefined :
        String(error).includes('video_no_audio') ? 'videoNoAudio' : 'videoFailed' });
      return;
    } finally {
      controller.signal.removeEventListener('abort', releaseVideo);
      active = undefined;
    }
    // Uploading speech to a server always requires the explicit recognition button.
    if (localReady && state.engine !== 'server') await start();
  }
  return {
    current, stop, update, scope,
    start: (...args: Parameters<typeof start>) => trackDesktopOperation(start(...args)),
    translate: (...args: Parameters<typeof translate>) => trackDesktopOperation(translate(...args)),
    save: () => trackDesktopOperation(save()),
    select: (...args: Parameters<typeof select>) => trackDesktopOperation(select(...args)),
    dispose() { stop(); releaseVideo(); },
    restore({ cues, translations = {}, ...saved }: SavedTranscript) {
      if (!current() || active || state.saving || state.file) return;
      const languages = Object.keys(translations);
      const target = languages.find(key => translations[key].length < cues.length) ?? languages[0] ?? '';
      update({ ...empty, saved, translations, target, file: null, cues, elapsed: saved.elapsed, processed: saved.processed,
        format: saved.format, timestamps: saved.timestamps, status: saved.status });
    },
    syncDefaults() {
      // Never change where an already selected recording will be sent.
      if (state.file || state.saved) return;
      const engine = getSpeechRecognitionSource();
      const language = getSpeechRecognitionLanguage(engine);
      if (engine !== defaults.engine || language !== defaults.language) {
        defaults = { engine, language };
        update(defaults);
      }
    },
    snapshot: () => state,
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
  };
}

let session: ReturnType<typeof createSession> | undefined;
export function useFileTranscription() {
  if (!session?.current()) {
    session?.dispose();
    session = createSession();
  }
  const state = useSyncExternalStore(session.subscribe, session.snapshot);
  const { syncDefaults } = session;
  useEffect(() => {
    syncDefaults();
    window.addEventListener('chatter-voice-settings-changed', syncDefaults);
    return () => window.removeEventListener('chatter-voice-settings-changed', syncDefaults);
  }, [syncDefaults, state.file, state.saved]);
  return { ...session, state };
}
