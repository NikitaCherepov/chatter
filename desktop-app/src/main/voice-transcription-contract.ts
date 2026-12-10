// Same encoded audio limit as the existing transcription endpoint.
export const MAX_INCOMING_VOICE_BYTES = 30 * 1024 * 1024;
export const MAX_INCOMING_VOICE_BASE64 = Math.ceil(MAX_INCOMING_VOICE_BYTES / 3) * 4;
