import { db } from '../db.js';
import { modelApiKey } from './model-settings.js';
import { createOpenRouterStreamingProvider } from './tts-openrouter.js';
import { createElevenLabsProvider, listElevenLabsVoices } from './tts-elevenlabs.js';
import { voiceDelivery } from './voice-cues.js';
import type { TtsProvider } from './tts-stream.js';

type Settings = { model: string; apiKeyId: number | null; voice: string };
type Vendor = 'openrouter' | 'elevenlabs';
const settingsKey = (vendor: Vendor) => vendor + '_tts_settings';
const defaults: Settings = { model: '', apiKeyId: null, voice: '' };

export function getCloudTtsSettings(vendor: Vendor = 'openrouter'): Settings {
  const row = db.prepare('SELECT value_json FROM system_settings WHERE key = ?').get(settingsKey(vendor)) as { value_json: string } | undefined;
  const { model, apiKeyId, voice } = { ...defaults, ...(row && JSON.parse(row.value_json)) };
  return { model, apiKeyId, voice };
}

export function cloudTtsInput(input: unknown, vendor: Vendor = 'openrouter'): Settings {
  if (!input || typeof input !== 'object') throw Error('bad_cloud_tts_settings');
  const { model, apiKeyId, voice } = { ...getCloudTtsSettings(vendor), ...input };
  const modelPattern = vendor === 'elevenlabs' ? /^[\w.-]+$/ : /^[\w.-]+\/[\w.:-]+$/;
  if (typeof model !== 'string' || (model && !modelPattern.test(model)) || model.length > 200 ||
      typeof voice !== 'string' || voice.length > 160 || /[\x00-\x1f]/.test(voice)) throw Error('bad_cloud_tts_settings');
  if (apiKeyId !== null && (!Number.isSafeInteger(apiKeyId) || !db.prepare('SELECT id FROM api_keys WHERE id=?').get(apiKeyId))) {
    throw Error('api_key_not_found');
  }
  return { model, voice: voice.trim(), apiKeyId };
}

export function updateCloudTtsSettings(input: unknown, vendor: Vendor = 'openrouter') {
  const settings = cloudTtsInput(input, vendor);
  db.prepare('INSERT INTO system_settings(key,value_json,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at')
    .run(settingsKey(vendor), JSON.stringify(settings), Date.now());
  return settings;
}

type SpeechMetadata = { voices: string[]; formats: string[]; instructions: boolean };
type Enum = { values?: unknown };
const enumStrings = (param?: Enum): string[] => Array.isArray(param?.values)
  ? param.values.filter((s): s is string => typeof s === 'string' && !!s) : [];
let cached: { model: string; until: number; read: Promise<SpeechMetadata> } | undefined;
function metadata(model: string) {
  if (cached?.model === model && cached.until > Date.now()) return cached.read;
  const read = (async () => {
    const slug = model.split('/').map(encodeURIComponent).join('/');
    const res = await fetch('https://openrouter.ai/api/v1/audio/speech/models/' + slug, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw Error('speech_metadata_unavailable');
    type Entry = { output_modalities?: Array<{ type: string; supported_parameters?: { voice?: Enum; response_format?: Enum; instructions?: unknown } }> };
    const body = await res.json() as Entry & { data?: Entry };
    const params = (body.data ?? body).output_modalities?.find(m => m.type === 'speech')?.supported_parameters;
    return { voices: enumStrings(params?.voice), formats: enumStrings(params?.response_format), instructions: params?.instructions != null };
  })().catch(() => {
    // Free or private routes can support synthesis without a public metadata entry.
    if (cached?.read === read) cached.until = Date.now() + 60_000;
    return { voices: [], formats: [], instructions: false };
  });
  cached = { model, read, until: Date.now() + 600_000 };
  return read;
}

export function cloudTtsProvider(settings = getCloudTtsSettings(), vendor: Vendor = 'openrouter') {
  if (!settings.model || !settings.apiKeyId) return undefined;
  const config = () => {
    const apiKey = modelApiKey(settings.apiKeyId);
    return apiKey ? { apiKey, model: settings.model, voice: settings.voice } : undefined;
  };
  const adapter = vendor === 'elevenlabs' ? createElevenLabsProvider(config)
    : createOpenRouterStreamingProvider(config, async model => (await metadata(model)).formats);
  const id = vendor + ':' + settings.model;
  const stream: TtsProvider['stream'] = async function* (request, signal) {
    // Live turns already arrive phrase by phrase. Manual playback can supply the entire reply.
    const instructions = !!request.speechText && vendor === 'openrouter' && (await metadata(settings.model)).instructions;
    for (const { segment } of sentences.segment(request.speechText ?? request.text)) {
      signal.throwIfAborted();
      const text = segment.trim();
      const delivery = request.speechText ? voiceDelivery(id, text, instructions) : { text };
      if (delivery.text) yield* adapter.stream({ ...request, ...delivery }, signal);
    }
  };
  return {
    ...adapter, stream,
    streamParallelMessage: prefetchSentences(adapter.stream),
    id,
    name: (vendor === 'elevenlabs' ? 'ElevenLabs' : 'OpenRouter') + ' · ' + settings.model,
    async voices() {
      if (vendor === 'elevenlabs') {
        const key = modelApiKey(settings.apiKeyId);
        if (!key) return [];
        const voices = await listElevenLabsVoices(key);
        if (!settings.voice) return voices;
        const first = voices.find(voice => voice.id === settings.voice) ?? { id: settings.voice, name: settings.voice };
        return [first, ...voices.filter(voice => voice.id !== first.id)];
      }
      const { voices } = await metadata(settings.model);
      const ids = [...new Set([settings.voice, ...voices].filter(Boolean))];
      return ids.length ? ids.map(id => ({ id, name: id })) : [{ id: '__default__', name: 'Default' }];
    },
  };
}

const sentences = new Intl.Segmenter(undefined, { granularity: 'sentence' });

function prefetchSentences(synthesize: TtsProvider['stream']): TtsProvider['stream'] {
  return async function* (request, signal) {
    const stop = new AbortController();
    const combined = AbortSignal.any([signal, stop.signal]);
    const parts = sentences.segment(request.text)[Symbol.iterator]();
    function startNext() {
      combined.throwIfAborted();
      const part = parts.next();
      if (part.done) return;
      const reader = synthesize({ ...request, text: part.value.segment.trim() }, combined)[Symbol.asyncIterator]();
      // Start the request now, retaining at most its first decoded block while the previous phrase plays.
      const first = reader.next();
      void first.catch(() => {});
      return { reader, first };
    }
    let current = startNext();
    let ahead: typeof current;
    try {
      while (current) {
        ahead = startNext();
        let block = await current.first;
        while (!block.done) {
          combined.throwIfAborted();
          yield block.value;
          block = await current.reader.next();
        }
        current = ahead;
        ahead = undefined;
      }
    } finally {
      stop.abort();
      await Promise.allSettled([current?.reader.return?.(), ahead?.reader.return?.()]);
    }
  };
}
