import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { decodeTtsAudio, ttsPcmSampleRate } from './tts-audio-decode.js';
import { TtsStreamError, type TtsProvider } from './tts-stream.js';

type ElevenLabsConfig = { apiKey: string; model: string };
type CatalogEntry = { id: string; name: string };
type VoicePage = {
  voices: Array<{ voice_id: string; name?: string | null; category?: string }>;
  has_more: boolean;
  next_page_token?: string | null;
};

const baseUrl = 'https://api.elevenlabs.io';

async function requestElevenLabs(apiKey: string, path: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  headers.set('xi-api-key', apiKey);
  const response = await fetch(`${baseUrl}${path}`, { ...init, headers, redirect: 'error' });
  if (response.ok) return response;

  const body = await response.json().catch(() => null);
  const codes = [body?.detail?.code, body?.detail?.status];
  if (codes.some(code => ['missing_permissions', 'insufficient_permissions', 'permission_denied'].includes(code))) {
    throw new TtsStreamError(response.status, 'tts_elevenlabs_permission_error');
  }
  if (codes.some(code => ['invalid_api_key', 'invalid_api_key_format'].includes(code))) {
    throw new TtsStreamError(response.status, 'tts_elevenlabs_invalid_key');
  }
  if (response.status === 402) {
    const libraryVoice = codes.includes('paid_plan_required') && /library voices/i.test(body?.detail?.message ?? '');
    throw new TtsStreamError(402, libraryVoice ? 'tts_elevenlabs_library_voice_plan' : 'tts_elevenlabs_payment_required');
  }
  switch (response.status) {
    case 401:
      throw new TtsStreamError(response.status, 'tts_elevenlabs_auth_error');
    case 403:
      throw new TtsStreamError(response.status, 'tts_elevenlabs_access_denied');
    case 429:
      throw new TtsStreamError(response.status, 'tts_elevenlabs_rate_limit');
    case 400:
    case 404:
    case 422:
      throw new TtsStreamError(response.status, 'tts_elevenlabs_invalid_request');
    default:
      throw new Error(`ElevenLabs API error: HTTP ${response.status}`);
  }
}

export async function listElevenLabsVoices(apiKey: string): Promise<CatalogEntry[]> {
  const entries = new Map<string, CatalogEntry>();
  const premade = new Set<string>();
  const seenTokens = new Set<string>();
  const params = new URLSearchParams({ page_size: '100', include_total_count: 'false' });
  const signal = AbortSignal.timeout(30_000);
  while (true) {
    const response = await requestElevenLabs(apiKey, `/v2/voices?${params}`, { signal });
    const data = await response.json() as VoicePage;
    if (!Array.isArray(data?.voices) || typeof data.has_more !== 'boolean') {
      throw new Error('ElevenLabs returned an invalid voice catalog');
    }
    for (const voice of data.voices) {
      if (typeof voice?.voice_id === 'string' && voice.voice_id) {
        const name = typeof voice.name === 'string' ? voice.name.trim() : '';
        if (voice.category === 'premade') premade.add(voice.voice_id);
        entries.set(voice.voice_id, { id: voice.voice_id, name: name || voice.voice_id });
      }
    }
    if (!data.has_more) return [...entries.values()].sort((a, b) => Number(premade.has(b.id)) - Number(premade.has(a.id)));

    const token = data.next_page_token;
    if (typeof token !== 'string' || !token || seenTokens.has(token)) {
      throw new Error('ElevenLabs returned an invalid voice pagination token');
    }
    seenTokens.add(token);
    params.set('next_page_token', token);
  }
}

export async function listElevenLabsModels(apiKey: string): Promise<CatalogEntry[]> {
  const response = await requestElevenLabs(apiKey, '/v1/models', { signal: AbortSignal.timeout(30_000) });
  const data = await response.json() as Array<{ model_id: string; name?: string; can_do_text_to_speech?: boolean }>;
  if (!Array.isArray(data)) throw new Error('ElevenLabs returned an invalid model catalog');
  return data
    .filter(model => model?.can_do_text_to_speech === true && typeof model.model_id === 'string' && model.model_id)
    .map(model => ({
      id: model.model_id,
      name: (typeof model.name === 'string' && model.name.trim()) || model.model_id,
    }));
}

export async function elevenLabsCatalog(key: string) {
  async function load(list: (key: string) => Promise<CatalogEntry[]>) {
    try { return { items: await list(key), error: undefined }; }
    catch (error) {
      return { items: [], error: error instanceof TtsStreamError ? error.message : 'tts_catalog_error' };
    }
  }
  const [models, voices] = await Promise.all([load(listElevenLabsModels), load(listElevenLabsVoices)]);
  return { models: models.items, voices: voices.items, errors: { models: models.error, voices: voices.error } };
}

export function createElevenLabsProvider(getConfig: () => ElevenLabsConfig | null | undefined): TtsProvider {
  return {
    available: () => {
      const config = getConfig();
      return Boolean(config?.apiKey && config.model);
    },
    sampleRate: ttsPcmSampleRate,
    async *stream({ text, voiceId }, signal) {
      const config = getConfig();
      if (!config?.apiKey || !config.model) throw new Error('ElevenLabs speech is not configured');
      if (!voiceId || voiceId === '__default__' || voiceId === '.' || voiceId === '..') {
        throw new TtsStreamError(422, 'tts_elevenlabs_invalid_request');
      }

      const controller = new AbortController();
      const requestSignal = AbortSignal.any([signal, controller.signal]);
      try {
        requestSignal.throwIfAborted();
        const response = await requestElevenLabs(
          config.apiKey,
          `/v1/text-to-speech/${encodeURIComponent(voiceId)}/stream?output_format=mp3_44100_128`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text, model_id: config.model }),
            signal: requestSignal,
          },
        );
        if (!response.body) throw new Error('Empty ElevenLabs speech response');

        const contentType = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
        if (contentType !== 'audio/mpeg' && contentType !== 'audio/mp3' && contentType !== 'application/octet-stream') {
          throw new Error('ElevenLabs speech API returned an unexpected content type');
        }

        const body = Readable.fromWeb(response.body as ReadableStream<Uint8Array>, { signal: requestSignal });
        yield* decodeTtsAudio(body, ['-f', 'mp3'], requestSignal, 'ElevenLabs');
      } finally {
        controller.abort();
      }
    },
  };
}
