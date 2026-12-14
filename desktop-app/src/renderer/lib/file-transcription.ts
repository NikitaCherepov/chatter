import { useEffect, useSyncExternalStore } from 'react';
import { API_BASE, captureDesktopRequestScope } from './api';
import { getSpeechRecognitionLanguage, getSpeechRecognitionSource } from './speechRecognition';
import { transcribeWavOnServer } from './transcription';
import type { TranscriptCue, TranscriptFormat } from './transcript';
import type { AudioFileOptions, SavedTranscript, TranscriptEntry } from '../../main/voice-transcription-contract';

type State = AudioFileOptions & {
  file: File | null;
  saved: TranscriptEntry | null;
  saving: boolean;
  saveFailed: boolean;
  format: TranscriptFormat;
  timestamps: boolean;
  status: 'ready' | 'running' | 'done' | 'stopped' | 'failed';
  started: number;
  elapsed: number;
  processed: number;
  cues: TranscriptCue[];
  error?: string;
};

const empty = { status: 'ready', started: 0, elapsed: 0, processed: 0, error: undefined,
  saved: null, saving: false, saveFailed: false } as const;

function archiveScope() {
  try {
    const id = JSON.parse(localStorage.getItem('chatter_user') || 'null')?.id;
    return Number.isSafeInteger(id) && id > 0 ? JSON.stringify([API_BASE, id]) : null;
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
  function stop() {
    active?.abort();
  }
  async function save() {
    const { file, engine, language, format, timestamps, status, elapsed, processed, cues } = state;
    if (!current() || !file || !cues.length || state.saving || status === 'ready' || status === 'running') return;
    update({ saving: true, saveFailed: false });
    try {
      if (!scope || !window.electronAPI.transcripts) throw Error('archive_unavailable');
      const saved = await window.electronAPI.transcripts.save(scope, {
        name: file.name, size: file.size, engine, language, format, timestamps, status, elapsed, processed, cues,
      }, file);
      update({ saved });
    } catch { update({ saveFailed: true }); }
    finally { update({ saving: false }); }
  }
  async function start() {
    const { file, engine, language } = state;
    if (!file || active || state.saving || !current()) return;
    const id = crypto.randomUUID();
    const controller = active = new AbortController();
    const { signal } = controller;
    const cancel = () => { void window.electronAPI.cancelTranscription(id).catch(() => {}); };
    signal.addEventListener('abort', cancel, { once: true });
    const started = performance.now();
    update({ ...empty, cues: [], status: 'running', started });
    try {
      let first = true;
      while (current()) {
        const part = await window.electronAPI.transcriptionPart(id, first ? { file, engine, language } : undefined);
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
  return {
    current, start, stop, update, save, scope,
    restore({ cues, ...saved }: SavedTranscript) {
      if (!current() || active || state.saving || state.file) return;
      update({ ...empty, saved, file: null, cues, elapsed: saved.elapsed, processed: saved.processed,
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
    select: (file: File | null) => { if (!active && !state.saving) update({ ...empty, cues: [], file }); },
    snapshot: () => state,
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
  };
}

let session: ReturnType<typeof createSession> | undefined;
export function useFileTranscription() {
  if (!session?.current()) {
    session?.stop();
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
