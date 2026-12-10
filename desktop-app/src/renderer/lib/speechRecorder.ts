import hark from 'hark';
import { createConversationSpeechRecorder } from './conversationSpeechRecorder.ts';

export type SpeechRecorderOptions = {
  silenceDelayMs?: number;
  harkThreshold?: number;
  harkInterval?: number;
  maxRecordingMs?: number;
  mimeType?: string;
  waitForSpeech?: boolean;
  conversationTurn?: boolean;
  onVoiceActivity?: () => void;
  onSpeechStart?: () => number | undefined | void;
  onAudioChunk?: (blob: Blob) => void;
  onSpeechEnd?: (audioBlob: Blob) => void | Promise<void>;
  /** Called when recording stopped without detecting any speech (timeout) */
  onNoSpeech?: () => void;
  onVolumeChange?: (volume: number, threshold: number) => void;
  onError?: (error: unknown) => void;
};

export type SpeechRecorderController = {
  start: () => Promise<void>;
  stop: () => void;
  isActive: () => boolean;
  setMuted?: (muted: boolean) => void;
};

export function createSpeechRecorder(
  options: SpeechRecorderOptions = {},
): SpeechRecorderController {
  if (options.conversationTurn) return createConversationSpeechRecorder(options);

  const {
    silenceDelayMs = 900,
    harkThreshold = -55,
    harkInterval = 100,
    maxRecordingMs = 8000,
    mimeType = 'audio/webm',
    waitForSpeech = false,
    onSpeechStart,
    onSpeechEnd,
    onNoSpeech,
    onVolumeChange,
    onError,
  } = options;

  let stream: MediaStream | null = null;
  let mediaRecorder: MediaRecorder | null = null;
  let speechEvents: ReturnType<typeof hark> | null = null;

  let chunks: BlobPart[] = [];
  let silenceTimer: ReturnType<typeof setTimeout> | null = null;
  let maxRecordingTimer: ReturnType<typeof setTimeout> | null = null;
  let active = false;
  let hadSpeech = false;
  let processing = false;

  const clearSilenceTimer = () => {
    if (silenceTimer) {
      clearTimeout(silenceTimer);
      silenceTimer = null;
    }
  };

  const clearMaxRecordingTimer = () => {
    if (maxRecordingTimer) {
      clearTimeout(maxRecordingTimer);
      maxRecordingTimer = null;
    }
  };

  const stopCurrentRecording = async () => {
    if (!mediaRecorder || mediaRecorder.state === 'inactive') {
      return;
    }

    // Cancel max recording timer — recording is stopping for another reason
    clearMaxRecordingTimer();

    if (waitForSpeech) processing = true;
    mediaRecorder.stop();
  };

  const startCurrentRecording = () => {
    if (!stream) return;

    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
      return;
    }

    chunks = [];

    mediaRecorder = new MediaRecorder(stream, {
      mimeType: MediaRecorder.isTypeSupported(mimeType)
        ? mimeType
        : undefined,
    });

    mediaRecorder.ondataavailable = (event) => {
      if (event.data.size > 0) {
        chunks.push(event.data);
        if (active) options.onAudioChunk?.(event.data);
      }
    };

    mediaRecorder.onstop = async () => {
      if (!active) return;
      // No speech detected — skip transcription, notify caller
      if (!hadSpeech) {
        chunks = [];
        processing = false;
        onNoSpeech?.();
        return;
      }

      const audioBlob = new Blob(chunks, {
        type: mimeType,
      });

      chunks = [];

      processing = true;
      try {
        if (audioBlob.size > 0) await onSpeechEnd?.(audioBlob);
        else onNoSpeech?.();
      } finally {
        processing = false;
      }
    };

    const timeslice = onSpeechStart?.();
    mediaRecorder.start(timeslice || undefined);
  };

  const detectSpeech = () => {
    hadSpeech = true;
    clearSilenceTimer();
    if (!waitForSpeech) {
      clearMaxRecordingTimer();
      return;
    }
    if (processing || mediaRecorder?.state === 'recording') return;
    try {
      startCurrentRecording();
      maxRecordingTimer = setTimeout(stopCurrentRecording, maxRecordingMs);
    } catch (error) {
      stop();
      onError?.(error);
    }
  };

  const start = async () => {
    if (active) return;

    active = true;

    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      // Permission may resolve after the caller has cancelled this session.
      if (!active) {
        stream.getTracks().forEach(track => track.stop());
        stream = null;
        return;
      }

      // A wake word already confirms the user wants to record.
      if (!waitForSpeech) {
        startCurrentRecording();
        maxRecordingTimer = setTimeout(stopCurrentRecording, maxRecordingMs);
      }

      // Hark detects the start and end of conversation turns.
      speechEvents = hark(stream, {
        threshold: harkThreshold,
        interval: harkInterval,
      });

      // Grace period: ignore silence for the first 1.5s so we don't
      // cut off immediately if there's a brief pause before speech begins
      let gracePeriod = true;
      setTimeout(() => { gracePeriod = false; }, 1500);

      speechEvents.on('speaking', detectSpeech);

      speechEvents.on('stopped_speaking', () => {
        if (waitForSpeech ? mediaRecorder?.state !== 'recording' : gracePeriod) return;

        clearSilenceTimer();

        silenceTimer = setTimeout(() => {
          stopCurrentRecording();
        }, silenceDelayMs);
      });

      speechEvents.on('volume_change', (volume: number, threshold: number) => {
        onVolumeChange?.(volume, threshold);
      });
    } catch (error) {
      if (!active) return;
      stop();
      onError?.(error);
    }
  };

  const stop = () => {
    active = false;

    clearSilenceTimer();
    clearMaxRecordingTimer();

    if (speechEvents) {
      speechEvents.stop();
      speechEvents = null;
    }

    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
      mediaRecorder.stop();
    }

    if (stream) {
      stream.getTracks().forEach((track) => track.stop());
      stream = null;
    }

    mediaRecorder = null;
    hadSpeech = false;
    chunks = [];
  };

  return {
    start,
    stop,
    isActive: () => active,
  };
}
