export type MessengerVoiceSource = 'gigaam' | 'gigaam-multi' | 'local' | 'server';
type VoiceSettings = { voice_recognition_source?: MessengerVoiceSource; voice_recognition_language?: string };

export function isMessengerVoiceSource(value: unknown): value is MessengerVoiceSource {
  return value === 'gigaam' || value === 'gigaam-multi' || value === 'local' || value === 'server';
}

export function isMessengerVoiceLanguage(value: unknown): value is string {
  return typeof value === 'string' && (value === 'auto' ||
    (value.length <= 32 && /^[a-z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/.test(value)));
}

export function messengerVoiceSettings(value: unknown): VoiceSettings {
  if (!value || typeof value !== 'object') return {};
  const { voice_recognition_source, voice_recognition_language } = value as Record<string, unknown>;
  return {
    ...(isMessengerVoiceSource(voice_recognition_source) ? { voice_recognition_source } : {}),
    ...(isMessengerVoiceLanguage(voice_recognition_language) ? { voice_recognition_language } : {}),
  };
}

export class MessengerTranscriptionError extends Error {
  constructor(readonly status: number, code: string) { super(code); }
}

type TranscriptionInput = {
  userId: number;
  audioBase64: unknown;
  mimeType: string;
  language?: string | null;
  settings: VoiceSettings;
};
type ServerInput = { userId: number; audioBuffer: Buffer; mimeType: string; language?: string | null };
type Transcribers = {
  maxAudioBytes: number;
  server: () => ((input: ServerInput) => Promise<{ text: string }>) | undefined;
  desktopOnline: (userId: number) => boolean;
  desktop: (userId: number, audioBase64: string) => Promise<unknown>;
};

function validateAudio(value: unknown, limit: number) {
  if (value === undefined || value === null || value === '') throw new MessengerTranscriptionError(400, 'empty_audio');
  if (typeof value !== 'string') throw new MessengerTranscriptionError(400, 'invalid_audio');
  if (value.length > Math.ceil(limit / 3) * 4) throw new MessengerTranscriptionError(413, 'audio_too_large');
  const base64 = value.trim();
  if (!base64) throw new MessengerTranscriptionError(400, 'empty_audio');
  if (!/^[a-zA-Z0-9+/]+={0,2}$/.test(base64) || base64.length % 4 === 1 ||
    (base64.endsWith('=') && base64.length % 4 !== 0)) throw new MessengerTranscriptionError(400, 'invalid_audio');
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  const bytes = Math.floor(base64.length * 3 / 4) - padding;
  if (bytes > limit) throw new MessengerTranscriptionError(413, 'audio_too_large');
  return base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
}

const offlineErrors = new Set(['desktop_not_connected', 'desktop_offline', 'desktop_reconnect_exhausted',
  'desktop_connection_stale', 'ws_disconnected', 'ws_replaced']);

export async function transcribeMessengerVoice(input: TranscriptionInput, transcribers: Transcribers): Promise<string> {
  const base64 = validateAudio(input.audioBase64, transcribers.maxAudioBytes);
  if (input.settings.voice_recognition_source === 'server') {
    const server = transcribers.server();
    if (server) {
      try {
        return (await server({
          userId: input.userId, audioBuffer: Buffer.from(base64, 'base64'), mimeType: input.mimeType,
          language: input.settings.voice_recognition_language ?? (isMessengerVoiceLanguage(input.language) ? input.language : null),
        })).text.trim();
      } catch (error) {
        const code = error instanceof Error ? error.message : '';
        if (code === 'quota_exceeded') throw new MessengerTranscriptionError(429, code);
        if (code !== 'transcription_not_configured') throw new MessengerTranscriptionError(502, 'voice_server_unavailable');
      }
    }
  }

  if (!transcribers.desktopOnline(input.userId)) throw new MessengerTranscriptionError(503, 'voice_desktop_offline');
  try {
    const reply = await transcribers.desktop(input.userId, base64) as { text?: unknown } | null;
    if (typeof reply?.text !== 'string' || reply.text.length > 200_000) {
      throw new MessengerTranscriptionError(503, 'voice_desktop_unavailable');
    }
    return reply.text.trim();
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (offlineErrors.has(code)) throw new MessengerTranscriptionError(503, 'voice_desktop_offline');
    if (code === 'voice_desktop_busy' || code === 'voice_desktop_cancelled') throw new MessengerTranscriptionError(409, code);
    if (code === 'voice_desktop_audio_too_long') throw new MessengerTranscriptionError(413, code);
    if (code === 'voice_desktop_invalid_audio' || code === 'voice_desktop_decode_failed') throw new MessengerTranscriptionError(400, 'invalid_audio');
    if (code === 'ipc_timeout' || code === 'voice_desktop_timeout' ||
      (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError'))) {
      throw new MessengerTranscriptionError(504, 'voice_desktop_timeout');
    }
    throw new MessengerTranscriptionError(503, 'voice_desktop_unavailable');
  }
}
