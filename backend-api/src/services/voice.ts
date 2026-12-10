import { sendMessageThroughAi } from './ai.js';
import { getUserById } from './chats.js';
import { canReadChatMessages } from './chat-rooms.js';
import { isDesktopOnline, sendIpcToDesktop } from '../ws-clients.js';
import { transcribeAudio as transcribeViaIntegration } from './transcription.js';
import { getTranscriptionRuntimeSettings, isTranscriptionEnabled } from './transcription-settings.js';
import { MessengerTranscriptionError, messengerVoiceSettings, transcribeMessengerVoice } from './messenger-transcription.js';

type VoiceTurnOptions = {
  userTelegramChatId?: number | null;
  userTelegramMessageId?: number | null;
  assistantTelegramChatId?: number | null;
  transcriptionLanguage?: string | null;
  legacyVoiceEnabled?: boolean;
};

const parsePositiveInteger = (value: string | undefined, fallback: number) => {
  const parsed = Number(value ?? fallback);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
};

const getMaxAudioBytes = () => Math.min(parsePositiveInteger(process.env.VOICE_MAX_AUDIO_MB, 30), 30) * 1024 * 1024;

const normalizeWhisperLanguage = (value: unknown) => {
  const normalized = `${value || ''}`.trim().toLowerCase().replace(/_/g, '-');
  if (!normalized) return null;
  if (normalized === 'auto') return 'auto';
  const baseLanguage = normalized.split('-')[0];
  return /^[a-z]{2,3}$/.test(baseLanguage) ? baseLanguage : null;
};

const resolveDefaultVoiceEndpoint = (transcribeUrl: string, targetPath: '/api/tts' | '/api/silero') => {
  try {
    const parsed = new URL(transcribeUrl);
    if (parsed.pathname.endsWith('/api/voice')) {
      parsed.pathname = parsed.pathname.replace(/\/api\/voice$/, targetPath);
    } else {
      parsed.pathname = targetPath;
    }
    return parsed.toString();
  } catch {
    return transcribeUrl;
  }
};

const normalizeTtsEngine = (value: string | undefined) => {
  const lowered = `${value || ''}`.trim().toLowerCase();
  if (lowered === 'edge') return 'edge';
  return 'silero';
};

const getVoiceConfig = () => {
  const transcribeUrl = `${process.env.VOICE_TRANSCRIBE_URL || ''}`.trim();
  const token = `${process.env.VOICE_TRANSCRIBE_TOKEN || ''}`.trim();

  if (!transcribeUrl || !token) return undefined;

  const ttsEngine = normalizeTtsEngine(process.env.VOICE_TTS_ENGINE);
  const ttsUrl = `${process.env.VOICE_TTS_URL || resolveDefaultVoiceEndpoint(transcribeUrl, '/api/tts')}`.trim();
  const sileroUrl = `${process.env.VOICE_SILERO_URL || resolveDefaultVoiceEndpoint(transcribeUrl, '/api/silero')}`.trim();

  return {
    transcribeUrl,
    token,
    synthesisUrl: ttsEngine === 'edge' ? ttsUrl : sileroUrl
  };
};

type VoiceConfig = NonNullable<ReturnType<typeof getVoiceConfig>>;

const transcribeViaLegacy = async (config: VoiceConfig, audioBuffer: Buffer, mimeType: string, language?: string | null) => {
  const formData = new FormData();
  formData.append('audio', new Blob([new Uint8Array(audioBuffer)], { type: mimeType || 'audio/ogg' }), 'voice.ogg');
  const whisperLanguage = normalizeWhisperLanguage(language);
  if (whisperLanguage) formData.append('language', whisperLanguage);

  const headers: Record<string, string> = {
    Authorization: `Bearer ${config.token}`
  };

  const response = await fetch(config.transcribeUrl, {
    method: 'POST',
    headers,
    body: formData,
    signal: AbortSignal.timeout(60_000),
  });

  if (!response.ok) {
    const details = await response.text().catch(() => '');
    const extra = details ? ` | ${details.slice(0, 300)}` : '';
    throw new Error(`VOICE_TRANSCRIBE ${response.status} ${response.statusText}${extra}`);
  }

  const payload = await response.json() as { text?: string };
  return { text: `${payload?.text || ''}`.trim() };
};

const synthesizeVoice = async (config: VoiceConfig, text: string) => {
  const safeText = `${text || ''}`.trim();
  if (!safeText) return null;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${config.token}`
  };

  const response = await fetch(config.synthesisUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({ text: safeText }),
    signal: AbortSignal.timeout(30_000),
  });

  if (!response.ok) {
    const details = await response.text().catch(() => '');
    const extra = details ? ` | ${details.slice(0, 300)}` : '';
    throw new Error(`VOICE_SYNTH ${response.status} ${response.statusText}${extra}`);
  }

  const audioArrayBuffer = await response.arrayBuffer();
  const buffer = Buffer.from(audioArrayBuffer);
  if (!buffer.length) {
    throw new Error('VOICE_SYNTH_EMPTY_AUDIO');
  }
  const contentType = `${response.headers.get('content-type') || 'audio/mpeg'}`.trim();
  return { buffer, contentType };
};

export const runVoiceTurn = async (
  userId: number,
  audioBase64: unknown,
  mimeType: string,
  chatId?: number,
  options?: VoiceTurnOptions
) => {
  const user = getUserById(userId);
  if (!user) throw new MessengerTranscriptionError(404, 'user_not_found');
  if (user.status !== 'approved' && user.is_admin !== 1) throw new MessengerTranscriptionError(403, 'user_not_approved');
  const accountId = user.id;
  if (chatId !== undefined && !canReadChatMessages(accountId, chatId)) {
    throw new MessengerTranscriptionError(403, 'access_denied');
  }
  let settings = {};
  try { settings = messengerVoiceSettings(JSON.parse(user.ui_settings || '{}')); } catch { /* use desktop by default */ }

  const legacy = options?.legacyVoiceEnabled ? getVoiceConfig() : undefined;
  const transcribedText = await transcribeMessengerVoice({
    userId: accountId, audioBase64, mimeType: mimeType || 'audio/ogg',
    settings, language: options?.transcriptionLanguage,
  }, {
    maxAudioBytes: getMaxAudioBytes(),
    server: () => {
      try {
        const runtime = getTranscriptionRuntimeSettings();
        if (runtime.enabled && runtime.apiKey && runtime.model && runtime.baseUrl) return transcribeViaIntegration;
      } catch { /* An unreadable provider credential is not a configured server transcriber. */ }
      if (legacy) return input => transcribeViaLegacy(legacy, input.audioBuffer, input.mimeType, input.language);
    },
    desktopOnline: isDesktopOnline,
    desktop: (id, audio_base64) => sendIpcToDesktop(id, 'transcribe_voice', { audio_base64 }, 75_000, AbortSignal.timeout(90_000)),
  });
  if (!transcribedText) {
    return {
      recognized_text: '',
      reply_text: '',
      voice_audio_base64: null,
      voice_mime_type: null,
      model_fallback_notice: null,
      tool_user_messages: [],
      message_id: null
    };
  }

  const aiResult = await sendMessageThroughAi(accountId, transcribedText, chatId, {
    persistUserText: transcribedText,
    userTelegramChatId: Number.isFinite(Number(options?.userTelegramChatId)) ? Math.floor(Number(options?.userTelegramChatId)) : null,
    userTelegramMessageId: Number.isFinite(Number(options?.userTelegramMessageId)) ? Math.floor(Number(options?.userTelegramMessageId)) : null,
    assistantTelegramChatId: Number.isFinite(Number(options?.assistantTelegramChatId)) ? Math.floor(Number(options?.assistantTelegramChatId)) : null
  });

  let voiceAudioBase64: string | null = null;
  let voiceMimeType: string | null = null;
  let voiceError: string | null = null;

  if (legacy) {
    try {
      // The legacy reply voice remains optional and independent of the selected input transcriber.
      const voice = !isTranscriptionEnabled() ? await synthesizeVoice(legacy, aiResult.final_reply_text || '') : null;
      if (voice?.buffer?.length) {
        voiceAudioBase64 = voice.buffer.toString('base64');
        voiceMimeType = voice.contentType || null;
      }
    } catch (err: any) {
      voiceError = `${err?.message || String(err)}`;
    }
  }

  return {
    recognized_text: transcribedText,
    reply_text: aiResult.reply_text,
    voice_audio_base64: voiceAudioBase64,
    voice_mime_type: voiceMimeType,
    voice_error: voiceError,
    model_fallback_notice: aiResult.model_fallback_notice || null,
    tool_user_messages: Array.isArray(aiResult.tool_user_messages) ? aiResult.tool_user_messages : [],
    message_id: Number.isFinite(Number(aiResult.message_id)) ? Math.floor(Number(aiResult.message_id)) : null
  };
};
