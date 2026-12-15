import { useCallback, useEffect, useEffectEvent, useRef, useState, type RefObject } from 'react';
import { toast } from 'sonner';
import type { TFunction } from 'i18next';
import type { AppearanceVoiceAction } from '../../main/appearance-shell-types';
import type { ConfirmationComposer } from '../components/ConfirmationCard';
import { getAvatarManifest, type SetDisplayStatePayload } from '../components/PixelAvatar';
import * as api from './api';
import { ConversationSession } from './conversation-session';
import type { DesktopChatAtom, useDesktopChatView } from './desktop-chat-view';
import type { LiveVoiceReply } from './live-voice-reply';
import type { RoomStreamState } from './room-stream-state';
import { createSpeechRecorder } from './speechRecorder';
import {
  getSpeechRecognitionLanguage,
  getSpeechRecognitionSource,
  prewarmSpeechRecognition,
} from './speechRecognition';
import { startStreamingDictation } from './streaming-dictation';
import { transcribeRecordedAudio } from './transcription';
import { playSfx, type TtsPlaybackState } from './tts';
import { startWakeWordAudioStream, stopWakeWordAudioStream } from './wakeWordAudio';
import { getWakeWordConfig, getWakeWordEnabled } from './wakeWordToggle';

type VoiceOptions = {
  t: TFunction;
  desktopView: ReturnType<typeof useDesktopChatView>;
  composerScopeRef: RefObject<{ key: string; epoch: number }>;
  composerMountedRef: RefObject<boolean>;
  manualVoiceRef: RefObject<{ id: number; pending: boolean }>;
  confirmationComposer: ConfirmationComposer;
  setInput: DesktopChatAtom<string>['set'];
  handleSend: (
    text: string,
    voice: 'wake-word' | 'conversation',
    playback?: api.ConversationPlayback,
  ) => Promise<boolean | undefined>;
  sending: boolean;
  roomCreated: boolean;
  roomLoading: boolean;
  preferredModel: string | null;
  diceMode: 'normal' | 'always_one' | 'always_twenty';
  currentAvatarStateRef: RefObject<SetDisplayStatePayload | null>;
  streams: RoomStreamState;
  ttsPlayback: TtsPlaybackState;
  audibleVoice: RefObject<{ chatId: number; reply: LiveVoiceReply } | undefined>;
  liveVoice: RefObject<{ chatId: number; reply: LiveVoiceReply; finished: boolean } | undefined>;
  voiceRequests: RefObject<Map<number, { id: string; completed: Set<string> }>>;
  cancelVoiceReply: (chatId: number) => void;
};

/** Keep dictation, hands-free recording and continuous calls on one microphone lifecycle per view. */
export function useChatVoice({
  t,
  desktopView,
  composerScopeRef,
  composerMountedRef,
  manualVoiceRef,
  confirmationComposer,
  setInput,
  handleSend,
  sending,
  roomCreated,
  roomLoading,
  preferredModel,
  diceMode,
  currentAvatarStateRef,
  streams,
  ttsPlayback,
  audibleVoice,
  liveVoice,
  voiceRequests,
  cancelVoiceReply,
}: VoiceOptions) {
  const viewChatId = desktopView.chatId;
  const composerScope = composerScopeRef.current.key;
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const voiceInputActive = isRecording || isTranscribing;
  useEffect(() => {
    if (!voiceInputActive) return;
    const source = getSpeechRecognitionSource();
    const mark = (active: boolean) => {
      void window.electronAPI
        ?.setWhisperRecording?.(active, source)
        .catch((error) => console.warn('[speech] recording:', error));
    };
    mark(true);
    return () => mark(false);
  }, [voiceInputActive]);
  const [voiceRequesting, setVoiceRequesting] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [voiceTranscript, setVoiceTranscript] = useState<{
    id: number;
    text: string;
    epoch: number;
  } | null>(null);
  const [voicePartial, setVoicePartial] = useState('');
  const conversationMeterRef = useRef<SVGSVGElement>(null);
  const voiceStreamRef = useRef<ReturnType<typeof startStreamingDictation>>(undefined);
  const recordingStreamRef = useRef<MediaStream | null>(null);
  const speechRecorderRef = useRef<ReturnType<typeof createSpeechRecorder> | null>(null);
  const wakeVoiceSessionRef = useRef(0);
  const [conversationActive, setConversationActive] = useState(false);
  const conversationRef = useRef<ConversationSession>(undefined);
  const [conversationMuted, setConversationMuted] = useState(false);
  const [conversationTurns, setConversationTurns] = useState<
    Array<{
      id: string;
      text: string;
      streamId?: string;
      playback?: api.ConversationPlayback;
      failed?: boolean;
    }>
  >([]);
  const [workerReady, setWorkerReady] = useState<string[]>([]);
  const voiceBusyRef = useRef({ isRecording, isTranscribing, sending, voiceRequesting });
  voiceBusyRef.current = { isRecording, isTranscribing, sending, voiceRequesting };
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);

  const cancelVoiceStream = useCallback(() => {
    voiceStreamRef.current?.cancel();
    voiceStreamRef.current = undefined;
    setVoicePartial('');
  }, []);
  const beginVoiceStream = useCallback((current: () => boolean) => {
    voiceStreamRef.current = startStreamingDictation(getSpeechRecognitionLanguage(), (text) => {
      if (current()) setVoicePartial(text);
    });
    // Deliver roughly two Opus packets at a time so a completed pause reaches Whisper promptly.
    return voiceStreamRef.current ? 120 : undefined;
  }, []);
  const finishVoiceRecording = useCallback(async (blob: Blob, current: () => boolean) => {
    const session = voiceStreamRef.current;
    const text = await session?.finish();
    if (voiceStreamRef.current === session) voiceStreamRef.current = undefined;
    if (!current()) return '';
    if (text != null) return text;
    const buffer = await blob.arrayBuffer();
    return current()
      ? transcribeRecordedAudio(
          buffer,
          session?.language ?? getSpeechRecognitionLanguage(),
          session?.source,
        )
      : '';
  }, []);
  const cancelRecording = useCallback(() => {
    cancelVoiceStream();
    manualVoiceRef.current.id++;
    manualVoiceRef.current.pending = false;
    wakeVoiceSessionRef.current++;
    const conversation = conversationRef.current;
    if (conversation) {
      conversationRef.current = undefined;
      conversation.releaseMicrophone();
      cancelVoiceReply(conversation.chatId);
      setConversationActive(false);
      setConversationTurns([]);
      setWorkerReady([]);
      setConversationMuted(false);
      api.endConversation(conversation.chatId, desktopView.viewId);
    }
    const recorder = mediaRecorderRef.current;
    mediaRecorderRef.current = null;
    if (recorder) {
      recorder.onstop = null;
      recorder.ondataavailable = null;
      recorder.onerror = null;
      if (recorder.state !== 'inactive') recorder.stop();
    }
    recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
    recordingStreamRef.current = null;
    speechRecorderRef.current?.stop();
    speechRecorderRef.current = null;
    setVoiceRequesting(false);
    setIsRecording(false);
    setIsTranscribing(false);
  }, [cancelVoiceStream, cancelVoiceReply, desktopView.viewId]);
  useEffect(() => {
    setVoiceError(null);
    setVoiceTranscript(null);
    return () => {
      cancelRecording();
    };
  }, [composerScope, cancelRecording]);

  const startRecording = useCallback(
    async (destination: 'native' | 'theme' = 'native') => {
      const busy = voiceBusyRef.current;
      if (
        manualVoiceRef.current.pending ||
        busy.isRecording ||
        busy.isTranscribing ||
        busy.voiceRequesting ||
        busy.sending ||
        speechRecorderRef.current
      )
        return;
      prewarmSpeechRecognition();
      const id = ++manualVoiceRef.current.id,
        epoch = composerScopeRef.current.epoch;
      manualVoiceRef.current.pending = true;
      setVoiceRequesting(true);
      setVoiceError(null);
      setVoiceTranscript(null);
      const current = () =>
        composerMountedRef.current &&
        manualVoiceRef.current.id === id &&
        composerScopeRef.current.epoch === epoch;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (!current()) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        recordingStreamRef.current = stream;
        const mediaRecorder = new MediaRecorder(stream);
        mediaRecorderRef.current = mediaRecorder;
        const chunks: Blob[] = [];

        mediaRecorder.ondataavailable = (e) => {
          if (current() && e.data.size > 0) {
            chunks.push(e.data);
            voiceStreamRef.current?.push(e.data);
          }
        };

        mediaRecorder.onstop = async () => {
          stream.getTracks().forEach((track) => track.stop());
          if (recordingStreamRef.current === stream) recordingStreamRef.current = null;
          if (!current()) return;
          setIsRecording(false);
          setIsTranscribing(true);
          try {
            const blob = new Blob(chunks, { type: mediaRecorder.mimeType || 'audio/webm' });
            const text = await finishVoiceRecording(blob, current);
            if (!current()) return;
            if (text) {
              if (destination === 'theme') setVoiceTranscript({ id, text, epoch });
              else setInput((prev) => (prev ? `${prev} ${text}` : text));
            }
          } catch (err) {
            if (current()) {
              console.error('[voice] Transcription failed:', err);
              const error = t('chat.toasts.speechRecognitionFailed');
              setVoiceError(error);
              toast.error(error);
            }
          } finally {
            if (current()) {
              manualVoiceRef.current.pending = false;
              mediaRecorderRef.current = null;
              setVoicePartial('');
              setIsTranscribing(false);
            }
          }
        };
        mediaRecorder.onerror = () => {
          if (!current()) return;
          cancelRecording();
          const error = t('chat.toasts.voiceRecordingFailed');
          setVoiceError(error);
          toast.error(error);
        };

        mediaRecorder.start(beginVoiceStream(current));
        setVoiceRequesting(false);
        setIsRecording(true);
      } catch (err) {
        if (current()) {
          cancelRecording();
          console.error('[voice] Microphone access denied:', err);
          const error = t('chat.toasts.microphoneDenied');
          setVoiceError(error);
          toast.error(error);
        }
      }
    },
    [beginVoiceStream, finishVoiceRecording, cancelRecording, t, setInput],
  );

  const stopRecording = useCallback(() => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      setIsTranscribing(true);
      mediaRecorderRef.current.stop();
      setIsRecording(false);
    } else if (speechRecorderRef.current) {
      cancelRecording();
    }
  }, [cancelRecording]);

  const toggleRecording = useCallback(() => {
    if (speechRecorderRef.current || voiceRequesting) {
      cancelRecording();
      return;
    }
    if (isRecording) {
      stopRecording();
    } else {
      startRecording();
    }
  }, [isRecording, voiceRequesting, cancelRecording, startRecording, stopRecording]);

  const toggleConversation = () => {
    if (conversationRef.current) {
      cancelRecording();
      return;
    }
    const busy = voiceBusyRef.current;
    if (
      !viewChatId ||
      roomCreated ||
      roomLoading ||
      confirmationComposer.comment ||
      busy.sending ||
      busy.isRecording ||
      busy.isTranscribing ||
      busy.voiceRequesting ||
      manualVoiceRef.current.pending ||
      speechRecorderRef.current
    )
      return;

    prewarmSpeechRecognition();
    const conversation = new ConversationSession(viewChatId, composerScopeRef.current.epoch);
    const current = () =>
      conversationRef.current === conversation &&
      composerScopeRef.current.epoch === conversation.epoch &&
      composerMountedRef.current;
    conversation.claimMicrophone(cancelRecording);
    conversationRef.current = conversation;
    setVoiceError(null);
    setConversationActive(true);
    setVoiceRequesting(true);
    const recorder = createSpeechRecorder({
      waitForSpeech: true,
      conversationTurn: true,
      harkInterval: 30,
      maxRecordingMs: 60_000,
      onVolumeChange: (db, threshold) => {
        if (!current()) return;
        const level = Math.min(1, Math.max(0, (db - threshold) / 40));
        conversationMeterRef.current?.style.setProperty('--mic-level', level.toFixed(2));
      },
      onVoiceActivity: () => {
        if (!current()) return;
        const stream = streams.snapshot(conversation.chatId);
        const audible = audibleVoice.current;
        const phase =
          audible?.chatId === conversation.chatId ? audible.reply.playbackPhase() : 'idle';
        const live = liveVoice.current;
        const reply =
          phase !== 'idle'
            ? audible?.reply
            : live?.chatId === conversation.chatId && !live.finished
              ? live.reply
              : undefined;
        conversation.detected(
          stream?.can_queue_messages ? stream.stream_id : undefined,
          reply,
          phase === 'playing',
        );
        if (live?.chatId === conversation.chatId) conversation.holdIfSpeaking(live.reply);
        setIsRecording(true);
      },
      onSpeechStart: () => {
        if (!current()) return;
        conversation.beginTranscription();
        setIsRecording(true);
        return beginVoiceStream(current);
      },
      onAudioChunk: (blob) => {
        if (current()) voiceStreamRef.current?.push(blob);
      },
      onSpeechEnd: async (blob) => {
        if (!current()) return;
        setIsRecording(false);
        setIsTranscribing(true);
        try {
          const text = (await finishVoiceRecording(blob, current)).trim();
          if (current() && !conversation.muted && conversation.speaking) {
            const stream = streams.snapshot(conversation.chatId);
            const turn = conversation.finish(
              text,
              stream?.can_queue_messages ? stream.stream_id : undefined,
            );
            if (turn) {
              cancelVoiceReply(conversation.chatId);
              setConversationTurns((turns) => [...turns, turn]);
            }
          }
        } catch (error) {
          if (current()) {
            console.error('[voice] Transcription failed:', error);
            toast.error(t('chat.toasts.speechRecognitionFailed'));
          }
        } finally {
          if (current()) {
            conversation.releaseTurn();
            cancelVoiceStream();
            setIsTranscribing(false);
          }
        }
      },
      onNoSpeech: () => {
        if (!current()) return;
        conversation.releaseTurn();
        cancelVoiceStream();
        setIsRecording(false);
      },
      onError: (error) => {
        if (!current()) return;
        cancelRecording();
        console.error('[voice] Conversation recorder failed:', error);
        const message = t('chat.toasts.voiceRecordingFailed');
        setVoiceError(message);
        toast.error(message);
      },
    });
    speechRecorderRef.current = recorder;
    void recorder.start().then(() => {
      if (current()) setVoiceRequesting(false);
    });
  };

  useEffect(() => {
    if (conversationRef.current && (roomCreated || roomLoading)) cancelRecording();
  }, [roomCreated, roomLoading, cancelRecording]);

  useEffect(() => {
    const conversation = conversationRef.current;
    if (workerReady.length) {
      console.info('[conversation-worker] delivery state', {
        chatId: conversation?.chatId,
        workerId: workerReady[0],
        active: conversationActive,
        speaking: conversation?.speaking,
        isRecording,
        isTranscribing,
        sending,
        queuedTurns: conversationTurns.length,
        deliveryPending: Boolean(conversation?.delivery),
        playback: ttsPlayback.status,
        confirmationPending: Boolean(confirmationComposer.comment),
        scopeMatches: conversation?.epoch === composerScopeRef.current.epoch,
        roomCreated,
        connection: api.getWebSocketConnectionState().status,
      });
    }
    if (
      !conversationActive ||
      !conversation ||
      conversation.epoch !== composerScopeRef.current.epoch ||
      conversation.speaking ||
      isRecording ||
      isTranscribing ||
      roomCreated ||
      confirmationComposer.comment
    )
      return;

    const turn = conversationTurns[0];
    if (turn && turn === conversation.submittedTurn) return;
    if (!turn) conversation.submittedTurn = undefined;
    if (turn && !turn.failed && (turn.streamId || !sending)) {
      // Keep this queue item claimed until React commits its removal or replacement.
      conversation.submittedTurn = turn;
      const run = async () => {
        let replacement: typeof turn | undefined;
        try {
          if (turn.streamId) {
            voiceRequests.current.set(conversation.chatId, { id: turn.id, completed: new Set() });
            await api.createChatFollowup({
              requestId: turn.id,
              streamId: turn.streamId,
              mode: 'interrupt',
              text: turn.text,
              chatId: conversation.chatId,
              viewId: desktopView.viewId,
              isVoice: true,
              conversation_mode: true,
              conversation_playback: turn.playback,
              voiceRequestId: turn.id,
              preferredModel,
              displayManifest: getAvatarManifest(),
              currentDisplayState: currentAvatarStateRef.current,
              dice_mode: diceMode,
            });
          } else if (!(await handleSend(turn.text, 'conversation', turn.playback))) {
            replacement = { ...turn, failed: true };
          }
        } catch (error) {
          if (voiceRequests.current.get(conversation.chatId)?.id === turn.id)
            cancelVoiceReply(conversation.chatId);
          if (error instanceof api.ApiError && error.code === 'chat_run_finished') {
            replacement = { ...turn, streamId: undefined };
          } else {
            // An uncertain response can be retried under the same request ID.
            replacement = { ...turn, failed: true };
            if (conversationRef.current === conversation)
              toast.error(t('chat.connectionLostBeforeSend'));
          }
        } finally {
          if (conversationRef.current === conversation) {
            setConversationTurns((turns) =>
              turns.flatMap((item) =>
                item.id === turn.id ? (replacement ? [replacement] : []) : [item],
              ),
            );
          }
        }
      };
      void run();
      return;
    }

    const workerId = workerReady[0];
    if (turn || sending || !workerId || conversation.delivery || ttsPlayback.status !== 'idle')
      return;
    const requestId = crypto.randomUUID();
    if (
      api.deliverConversationWorker(
        conversation.chatId,
        desktopView.viewId,
        workerId,
        requestId,
        preferredModel,
      )
    ) {
      conversation.delivery = { workerId, requestId };
      voiceRequests.current.set(conversation.chatId, { id: requestId, completed: new Set() });
    }
  }, [
    conversationActive,
    conversationTurns,
    workerReady,
    isRecording,
    isTranscribing,
    sending,
    roomCreated,
    confirmationComposer.comment,
    ttsPlayback.status,
    handleSend,
    desktopView.viewId,
    preferredModel,
    diceMode,
    cancelVoiceReply,
    t,
  ]);

  const toggleConversationMic = useCallback(() => {
    const session = conversationRef.current;
    if (!session) return;
    session.muted = !session.muted;
    setConversationMuted(session.muted);
    speechRecorderRef.current?.setMuted?.(session.muted);
    if (session.muted) {
      conversationMeterRef.current?.style.removeProperty('--mic-level');
      session.discardCaptures();
      cancelVoiceStream();
      setIsRecording(false);
    }
  }, [cancelVoiceStream]);
  const callStatus = !conversationActive
    ? 'idle'
    : voiceRequesting
      ? 'connecting'
      : conversationMuted
        ? 'muted'
        : isRecording
          ? 'listening'
          : isTranscribing
            ? 'transcribing'
            : ttsPlayback.status === 'playing'
              ? 'speaking'
              : sending
                ? 'thinking'
                : 'listening';
  const conversationStatus =
    callStatus === 'idle'
      ? ''
      : t(
          {
            connecting: 'chat.composer.callConnecting',
            muted: 'chat.composer.callMuted',
            listening: 'chat.composer.callListening',
            transcribing: 'chat.composer.callTranscribing',
            speaking: 'chat.composer.callSpeaking',
            thinking: 'chat.composer.callThinking',
          }[callStatus],
        );
  const voicePreview =
    !confirmationComposer.comment && voiceInputActive ? voicePartial.trimEnd() : '';
  const micLabel = t(conversationMuted ? 'chat.composer.callUnmute' : 'chat.composer.callMute');
  const endLabel = t('chat.composer.callEnd');
  const openLabel = t('chat.composer.callOpen');
  useEffect(() => {
    if (!conversationActive || !viewChatId) return;
    void window.electronAPI.setVoiceTray?.(desktopView.viewId, {
      chatId: viewChatId,
      status: conversationStatus,
      micAction: micLabel,
      endAction: endLabel,
      openAction: openLabel,
    });
  }, [
    conversationActive,
    viewChatId,
    conversationStatus,
    micLabel,
    endLabel,
    openLabel,
    desktopView.viewId,
  ]);
  useEffect(() => {
    if (!conversationActive) return;
    const unsubscribe = window.electronAPI.onVoiceTrayAction?.((event) => {
      if (event.viewId !== desktopView.viewId) return;
      if (event.action === 'open') desktopView.focus();
      else if (event.action === 'end') cancelRecording();
      else toggleConversationMic();
    });
    return () => {
      unsubscribe?.();
      void window.electronAPI.setVoiceTray?.(desktopView.viewId, null);
    };
  }, [conversationActive, desktopView.viewId, toggleConversationMic, cancelRecording]);

  // Wake word can complete long after detection. Always send with the latest settings.
  const sendWakeWord = useEffectEvent((text: string) => handleSend(text, 'wake-word'));
  const onWakeWord = useEffectEvent(async () => {
    if (!desktopView.isFocused()) return;
    const busy = voiceBusyRef.current;
    if (
      busy.isRecording ||
      busy.isTranscribing ||
      busy.voiceRequesting ||
      manualVoiceRef.current.pending ||
      busy.sending ||
      speechRecorderRef.current
    )
      return;
    prewarmSpeechRecognition();
    const session = ++wakeVoiceSessionRef.current;
    const isCurrent = () => wakeVoiceSessionRef.current === session;
    void playSfx('Voice Recording Sound.mp3');
    const recorder = createSpeechRecorder({
      silenceDelayMs: 900,
      harkThreshold: -55,
      onSpeechStart: () => {
        if (!isCurrent()) return;
        setIsRecording(true);
        return beginVoiceStream(isCurrent);
      },
      onAudioChunk: (blob) => {
        if (isCurrent()) voiceStreamRef.current?.push(blob);
      },
      onSpeechEnd: async (audioBlob) => {
        if (!isCurrent()) return;
        setIsRecording(false);
        setIsTranscribing(true);
        try {
          const text = await finishVoiceRecording(audioBlob, isCurrent);
          if (!isCurrent() || !text) return;
          void playSfx('voice_end.mp3');
          void sendWakeWord(text).then((sent) => {
            if (!sent && isCurrent()) setInput((prev) => (prev ? `${prev} ${text}` : text));
          });
        } catch (error) {
          if (isCurrent()) {
            console.error('[speech] Transcription failed:', error);
            toast.error(t('chat.toasts.speechRecognitionFailed'));
          }
        } finally {
          recorder.stop();
          if (isCurrent()) {
            setVoicePartial('');
            setIsTranscribing(false);
            speechRecorderRef.current = null;
          }
        }
      },
      onNoSpeech: () => {
        recorder.stop();
        if (isCurrent()) {
          cancelVoiceStream();
          setIsRecording(false);
          speechRecorderRef.current = null;
        }
      },
      onError: (error) => {
        recorder.stop();
        if (isCurrent()) {
          cancelVoiceStream();
          console.error('[speech] Recorder error:', error);
          toast.error(t('chat.toasts.voiceRecordingFailed'));
          speechRecorderRef.current = null;
          setIsRecording(false);
        }
      },
    });
    speechRecorderRef.current = recorder;
    await recorder.start();
  });

  // cancelRecording already invalidates the session and stops the recorder on chat switch or unmount.
  useEffect(() => window.electronAPI.onWakeWordDetected(onWakeWord), []);

  const handleVoiceAction = (action: AppearanceVoiceAction) => {
    const session = conversationRef.current;
    if (session) {
      if (session.chatId !== action.chatId) return;
      if (action.action === 'endCall') cancelRecording();
      else if (action.action === (session.muted ? 'unmuteCall' : 'muteCall'))
        toggleConversationMic();
    } else if (action.action === 'startCall') toggleConversation();
    else if (action.action === 'start') void startRecording('theme');
    else if (action.action === 'stop') stopRecording();
    else if (action.action === 'cancel') cancelRecording();
  };

  return {
    conversationRef,
    setWorkerReady,
    handleVoiceAction,
    cancelRecording,
    isRecording,
    isTranscribing,
    voiceRequesting,
    voiceError,
    voiceTranscript,
    voicePartial,
    voicePreview,
    conversationActive,
    conversationMuted,
    callStatus,
    conversationStatus,
    voiceQueue: {
      turns: conversationTurns,
      onRetryTurn: (id: string) =>
        setConversationTurns((turns) =>
          turns.map((turn) => (turn.id === id ? { ...turn, failed: false } : turn)),
        ),
      onDismissTurn: (id: string) =>
        setConversationTurns((turns) => turns.filter((turn) => turn.id !== id)),
    },
    conversationBar: {
      meterRef: conversationMeterRef,
      status: conversationStatus,
      voicePartial,
      muted: conversationMuted,
      micLabel,
      endLabel,
      onToggleMic: toggleConversationMic,
      onEnd: cancelRecording,
    },
    voiceControls: {
      conversationActive,
      canStartConversation: !roomCreated && !roomLoading,
      commenting: !!confirmationComposer.comment,
      sending,
      voiceRequesting,
      isRecording,
      isTranscribing,
      hasRecorder: !!speechRecorderRef.current,
      onToggleConversation: toggleConversation,
      onToggleRecording: toggleRecording,
    },
  } as const;
}

/** The ONNX listener follows settings, independently of the current chat or recording. */
export function useWakeWordListener(t: TFunction) {
  const [wakeWordEnabled, setWakeWordEnabled] = useState(() => getWakeWordEnabled());

  // Listen for external toggles (SettingsModal Voice tab)
  useEffect(() => {
    const handler = (e: Event) => {
      const enabled = (e as CustomEvent<{ enabled: boolean }>).detail?.enabled;
      if (typeof enabled === 'boolean') setWakeWordEnabled(enabled);
    };
    window.addEventListener('chatter:wakeword-toggle', handler);
    return () => window.removeEventListener('chatter:wakeword-toggle', handler);
  }, []);

  useEffect(() => {
    const handler = (event: Event) => {
      void window.electronAPI
        .configureWakeWord((event as CustomEvent<ReturnType<typeof getWakeWordConfig>>).detail)
        .catch((error) => {
          console.error('[wakeword] configuration failed:', error);
          toast.error(t('chat.toasts.wakeWordFailed'));
        });
    };
    window.addEventListener('chatter:wakeword-config', handler);
    return () => window.removeEventListener('chatter:wakeword-config', handler);
  }, [t]);

  // Start/stop the ONNX listener + microphone stream reactively
  useEffect(() => {
    let disposed = false;

    if (wakeWordEnabled) {
      void (async () => {
        try {
          const result = await window.electronAPI.startWakeWord(getWakeWordConfig());
          if (!result.ok) {
            console.error('[wakeword] failed to start:', result.error);
            toast.error(t('chat.toasts.wakeWordFailed'));
            return;
          }
          if (!disposed) await startWakeWordAudioStream();
        } catch (error) {
          console.error('[wakeword] failed to start:', error);
          toast.error(t('chat.toasts.wakeWordFailed'));
        }
      })();
    }

    return () => {
      disposed = true;
      void stopWakeWordAudioStream();
      void window.electronAPI.stopWakeWord();
    };
  }, [wakeWordEnabled, t]);
}
