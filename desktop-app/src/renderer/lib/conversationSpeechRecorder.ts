import hark from 'hark';
import { createConversationTurnAudio, type ConversationTurnAudio } from './conversationTurnAudio.ts';
import type { SpeechRecorderController, SpeechRecorderOptions } from './speechRecorder';

type CapturedTurn = {
  recorder: MediaRecorder;
  chunks: Blob[];
  finished: Promise<void>;
  finish: () => void;
  discarded: boolean;
};

export function createConversationSpeechRecorder(options: SpeechRecorderOptions): SpeechRecorderController {
  const {
    mimeType = 'audio/webm',
    silenceDelayMs = 900,
    maxRecordingMs = 60_000,
    harkThreshold = -55,
    harkInterval = 30,
    onVoiceActivity,
    onSpeechStart,
    onAudioChunk,
    onSpeechEnd,
    onNoSpeech,
    onError,
  } = options;

  let stream: MediaStream | undefined;
  let turnAudio: ConversationTurnAudio | null = null;
  let speechEvents: ReturnType<typeof hark> | undefined;
  let session: symbol | undefined;
  let muted = false;
  let capturing: CapturedTurn | undefined;
  let endingTimer: ReturnType<typeof setTimeout> | undefined;
  let maxTimer: ReturnType<typeof setTimeout> | undefined;
  let delivering: CapturedTurn | undefined;
  const waiting: CapturedTurn[] = [];

  const endCapture = () => {
    clearTimeout(endingTimer);
    clearTimeout(maxTimer);
    const turn = capturing;
    capturing = undefined;
    if (turn?.recorder.state === 'recording') turn.recorder.stop();
    else turn?.finish();
  };

  const discard = (turn: CapturedTurn) => {
    turn.discarded = true;
    turn.chunks.length = 0;
  };

  const discardPending = () => {
    if (capturing) discard(capturing);
    if (delivering) discard(delivering);
    waiting.splice(0).forEach(discard);
    endCapture();
  };

  const stop = () => {
    session = undefined;
    discardPending();
    delivering = undefined;
    turnAudio?.close();
    turnAudio = null;
    speechEvents?.stop();
    speechEvents = undefined;
    stream?.getTracks().forEach(track => track.stop());
    stream = undefined;
  };

  const deliver = (): number | void => {
    if (!session || delivering || muted) return;
    const turn = waiting.shift();
    if (!turn) return;
    const owner = session;
    delivering = turn;

    let timeslice: number | void;
    try {
      timeslice = onSpeechStart?.();
      for (const chunk of turn.chunks) onAudioChunk?.(chunk);
    } catch (error) {
      stop();
      onError?.(error);
      return;
    }
    void turn.finished.then(async () => {
      if (session !== owner) return;
      if (turn.discarded || turn.chunks.length === 0) onNoSpeech?.();
      else await onSpeechEnd?.(new Blob(turn.chunks, { type: mimeType }));
    }).catch(error => {
      if (session === owner) onError?.(error);
    }).finally(() => {
      if (delivering === turn) delivering = undefined;
      if (session === owner) deliver();
    });

    return timeslice;
  };

  const detectSpeech = () => {
    clearTimeout(endingTimer);
    if (!session || !stream || muted || capturing) return;
    try {
      const recorder = new MediaRecorder(turnAudio?.stream ?? stream, {
        mimeType: MediaRecorder.isTypeSupported(mimeType) ? mimeType : undefined,
      });
      let finish!: () => void;
      const finished = new Promise<void>(resolve => { finish = resolve; });
      const turn: CapturedTurn = { recorder, finished, finish, chunks: [], discarded: false };
      capturing = turn;
      waiting.push(turn);
      recorder.ondataavailable = ({ data }) => {
        if (turn.discarded || data.size === 0) return;
        turn.chunks.push(data);
        if (delivering === turn) onAudioChunk?.(data);
      };
      recorder.onstop = turn.finish;
      recorder.onerror = event => {
        if (capturing === turn || delivering === turn) {
          stop();
          onError?.(event);
        }
        turn.finish();
      };

      onVoiceActivity?.();
      const timeslice = deliver();
      if (turn.discarded) return;
      recorder.start(timeslice || 120);
      maxTimer = setTimeout(endCapture, maxRecordingMs);
    } catch (error) {
      stop();
      onError?.(error);
    }
  };

  const scheduleEndpoint = (delay: number) => {
    if (!capturing) return;
    clearTimeout(endingTimer);
    endingTimer = setTimeout(endCapture, delay);
  };

  const start = async () => {
    if (session) return;
    const owner = Symbol();
    session = owner;
    try {
      const microphone = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (session !== owner) {
        microphone.getTracks().forEach(track => track.stop());
        return;
      }
      stream = microphone;
      stream.getAudioTracks().forEach(track => { track.enabled = !muted; });
      const reportVolume = (volume: number) => {
        if (session === owner && !muted) options.onVolumeChange?.(volume, harkThreshold);
      };
      const audio = await createConversationTurnAudio(microphone, detectSpeech, scheduleEndpoint, reportVolume);
      if (session !== owner) {
        audio?.close();
        return;
      }
      if (audio) {
        turnAudio = audio;
        audio.setMuted(muted);
        return;
      }

      speechEvents = hark(microphone, { threshold: harkThreshold, interval: harkInterval });
      speechEvents.on('speaking', detectSpeech);
      speechEvents.on('stopped_speaking', () => scheduleEndpoint(silenceDelayMs));
      speechEvents.on('volume_change', reportVolume);
    } catch (error) {
      if (session !== owner) return;
      stop();
      onError?.(error);
    }
  };

  return {
    start,
    stop,
    isActive: () => !!session,
    setMuted: value => {
      if (muted === value) return;
      muted = value;
      stream?.getAudioTracks().forEach(track => { track.enabled = !value; });
      turnAudio?.setMuted(value);
      if (value) discardPending();
    },
  };
}
