import { useEffect, useSyncExternalStore } from 'react';
import { captureDesktopRequestScope } from './api';
import { getSpeechRecognitionLanguage, getSpeechRecognitionSource } from './speechRecognition';
import { transcribeWavOnServer } from './transcription';
import type { TranscriptCue, TranscriptFormat } from './transcript';
import type { AudioFileOptions } from '../../main/voice-transcription-contract';

type State = AudioFileOptions & {
  file: File | null;
  format: TranscriptFormat;
  timestamps: boolean;
  status: 'ready' | 'running' | 'done' | 'stopped' | 'failed';
  started: number;
  elapsed: number;
  processed: number;
  cues: TranscriptCue[];
  error?: string;
};

const empty = { status: 'ready', started: 0, elapsed: 0, processed: 0, error: undefined } as const;

// A sidebar, a floating tool and fullscreen can mount in succession in the same window.
// Keep the File and transcript in memory only, scoped to this desktop login.
function createSession() {
  const current = captureDesktopRequestScope();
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
  async function start() {
    const { file, engine, language } = state;
    if (!file || active || !current()) return;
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
    }
  }
  return {
    current, start, stop, update,
    syncDefaults() {
      // Never change where an already selected recording will be sent.
      if (state.file) return;
      const engine = getSpeechRecognitionSource();
      const language = getSpeechRecognitionLanguage(engine);
      if (engine !== defaults.engine || language !== defaults.language) {
        defaults = { engine, language };
        update(defaults);
      }
    },
    select: (file: File | null) => update({ ...empty, cues: [], file }),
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
  }, [syncDefaults, state.file]);
  return { ...session, state };
}
