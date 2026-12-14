// Same encoded audio limit as the existing transcription endpoint.
export const MAX_INCOMING_VOICE_BYTES = 30 * 1024 * 1024;
export const MAX_INCOMING_VOICE_BASE64 = Math.ceil(MAX_INCOMING_VOICE_BYTES / 3) * 4;

export type AudioFileOptions = {
  engine: import('./speech-models').SpeechModelId | 'server';
  language: string;
};
// Milliseconds on the original timeline, including any silence skipped before this clip.
export type AudioFilePart = { start: number; end: number; processed: number; text?: string; wav?: Uint8Array };
