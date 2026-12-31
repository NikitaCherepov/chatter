/**
 * Cartesia.ai TTS proxy service.
 *
 * Proxies voice listing and audio generation to Cartesia API.
 * API key is stored server-side — clients never see it.
 */

import { providerRuntime } from './provider-settings.js';
import { CartesiaLiveSpeech } from './cartesia-live.js';
import type { TtsProvider } from './tts-stream.js';

const CARTESIA_BASE_URL = 'https://api.cartesia.ai';
const CARTESIA_VERSION = '2026-03-01';

export function cartesiaPreviewKey(voiceId: string): string {
  const { model, apiKeyId } = providerRuntime('cartesia');
  return JSON.stringify(['cartesia', model, apiKeyId, voiceId]);
}

export function isCartesiaConfigured(): boolean {
  return !!providerRuntime('cartesia').apiKey;
}

// ── Voice listing ───────────────────────────────────────────────────────

export type CartesiaVoice = {
  id: string;
  name: string;
  description?: string;
  language?: string;
  gender?: string;
  tagline?: string;
  country?: string;
  accents?: Array<{ accent: string; locale: string; is_native: boolean }>;
};

export async function fetchCartesiaVoices(language?: string): Promise<CartesiaVoice[]> {
  const { apiKey } = providerRuntime('cartesia');
  const allVoices: CartesiaVoice[] = [];
  let startingAfter: string | undefined;

  // Paginate through all voices
  do {
    const params = new URLSearchParams();
    params.set('limit', '100');
    if (language) params.set('language', language);
    if (startingAfter) params.set('starting_after', startingAfter);

    const url = `${CARTESIA_BASE_URL}/voices?${params.toString()}`;
    const res = await fetch(url, {
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Cartesia-Version': CARTESIA_VERSION,
      },
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Cartesia voices API error: ${res.status} ${body}`);
    }

    const data = await res.json() as {
      data: CartesiaVoice[];
      has_more: boolean;
      next_page?: string;
    };

    for (const v of data.data) {
      allVoices.push({
        id: v.id,
        name: v.name,
        description: v.description,
        language: v.language,
        gender: v.gender,
        tagline: v.tagline,
        country: v.country,
        accents: v.accents,
      });
      startingAfter = v.id;
    }

    if (!data.has_more) break;
  } while (true);

  return allVoices;
}

// ── Audio generation ────────────────────────────────────────────────────

export type GenerateTtsResult = {
  audioBuffer: Buffer;
  contentType: string;
};

type CartesiaOutput =
  | { container: 'mp3'; sample_rate: 44100 }
  | { container: 'raw'; encoding: 'pcm_s16le'; sample_rate: 24000 };

async function requestTts(text: string, voiceId: string, language: string, output: CartesiaOutput, signal?: AbortSignal) {
  const { apiKey, model } = providerRuntime('cartesia');
  const res = await fetch(`${CARTESIA_BASE_URL}/tts/bytes`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Cartesia-Version': CARTESIA_VERSION,
      'Content-Type': 'application/json',
    },
    signal,
    body: JSON.stringify({
      model_id: model,
      transcript: text,
      voice: { mode: 'id', id: voiceId },
      output_format: output,
      language,
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Cartesia TTS API error: ${res.status} ${body}`);
  }
  return res;
}

export const cartesiaStreamingProvider: TtsProvider = {
  available: isCartesiaConfigured,
  sampleRate: 24000,
  async *stream({ text, voiceId, language }, signal) {
    const result = await requestTts(text, voiceId, language, { container: 'raw', encoding: 'pcm_s16le', sample_rate: 24000 }, signal);
    if (!result.body) throw new Error('Empty Cartesia stream');
    const reader = result.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) return;
        yield value;
      }
    } finally { await reader.cancel().catch(() => {}); }
  },
  createLive: ({ voiceId, language }) => {
    const { apiKey, model } = providerRuntime('cartesia');
    return new CartesiaLiveSpeech({ apiKey, version: CARTESIA_VERSION, model, voice: voiceId, language });
  },
};

export async function generateTtsAudio(
  text: string,
  voiceId: string,
  language: string = 'ru',
): Promise<GenerateTtsResult> {
  const res = await requestTts(text, voiceId, language, { container: 'mp3', sample_rate: 44100 });
  const arrayBuffer = await res.arrayBuffer();
  return {
    audioBuffer: Buffer.from(arrayBuffer),
    contentType: 'audio/mpeg',
  };
}
