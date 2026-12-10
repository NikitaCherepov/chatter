import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import { MIMEType } from 'node:util';
import { TtsStreamError, type TtsProvider } from './tts-stream.js';

type OpenRouterSpeechConfig = {
  apiKey: string;
  model: string;
  voice?: string | null;
};

const sampleRate = 24000;
const formats = ['wav', 'mp3', 'pcm'] as const;

function speechApiError(status: number) {
  switch (status) {
    case 401:
    case 403:
      return new TtsStreamError(status, 'tts_openrouter_auth_error');
    case 429:
      return new TtsStreamError(status, 'tts_openrouter_rate_limit');
    case 400:
    case 404:
    case 422:
      return new TtsStreamError(status, 'tts_openrouter_invalid_request');
    default:
      return new Error(`OpenRouter speech API error: HTTP ${status}`);
  }
}

async function rejectsAudioFormat(response: Response, signal: AbortSignal) {
  if ((response.status !== 400 && response.status !== 422) || !response.body) return false;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let detail = '';
  let remaining = 4096;
  try {
    while (remaining > 0) {
      const { done, value } = await reader.read();
      if (done) {
        detail += decoder.decode();
        const error: { error?: { message?: unknown; param?: unknown } } = JSON.parse(detail);
        if (error?.error?.param === 'response_format') return true;
        const message = error?.error?.message;
        return typeof message === 'string' && (
          /\b(?:unsupported|invalid)\s+(?:(?:audio|speech)\s+)?(?:response[ _-]format|output[ _-]format|mp3)\b/i.test(message)
          || /\b(?:response[ _-]format|output[ _-]format|mp3)(?:\s+\S+){0,4}\s+(?:unsupported|invalid|not supported|must be)\b/i.test(message)
          || /\b(?:does not support\s+(?:the\s+)?mp3|only (?:supports?|accepts?)\s+(?:the\s+)?pcm)\b/i.test(message)
        );
      }
      detail += decoder.decode(value.subarray(0, remaining), { stream: true });
      remaining -= value.length;
    }
  } catch {
    signal.throwIfAborted();
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  return false;
}

function pcmInputArgs(mediaType: MIMEType) {
  const rate = mediaType.params.get('rate');
  const channels = mediaType.params.get('channels') ?? '1';
  if (!rate || !/^\d{4,6}$/.test(rate) || Number(rate) < 8000 || Number(rate) > 192000 || !/^[1-8]$/.test(channels)) {
    throw new Error('OpenRouter returned PCM without a supported sample rate or channel count');
  }
  return Number(rate) === sampleRate && channels === '1' ? [] : ['-f', 's16le', '-ar', rate, '-ac', channels];
}

async function* decodeAudio(input: Readable, inputArgs: string[], signal: AbortSignal) {
  const decoder = spawn('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-xerror', '-protocol_whitelist', 'pipe',
    ...inputArgs, '-i', 'pipe:0', '-f', 's16le', '-ac', '1', '-ar', String(sampleRate), 'pipe:1',
  ], { signal, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  const exited = new Promise<void>((resolve, reject) => {
    decoder.once('error', reject);
    decoder.once('close', code => {
      if (code === 0) resolve();
      else reject(new Error(`OpenRouter audio decoding failed (FFmpeg exit code ${code})`));
    });
  });
  const transfer = pipeline(input, decoder.stdin, { signal });
  // Observe both outcomes immediately, even while the consumer is reading stdout.
  void exited.catch(() => {});
  void transfer.catch(() => {});
  try {
    yield* decoder.stdout as AsyncIterable<Buffer>;
    await exited;
    await transfer;
  } finally {
    decoder.kill();
    input.destroy();
    await Promise.allSettled([exited, transfer]);
  }
}

export function createOpenRouterStreamingProvider(
  getConfig: () => OpenRouterSpeechConfig | null | undefined,
  getFormats: (model: string, signal: AbortSignal) => Promise<readonly string[]>,
): TtsProvider {
  return {
    available: () => {
      const config = getConfig();
      return Boolean(config?.apiKey && config.model);
    },
    sampleRate,
    async *stream({ text, voiceId }, signal) {
      const config = getConfig();
      if (!config?.apiKey || !config.model) throw new Error('OpenRouter speech is not configured');

      const controller = new AbortController();
      const requestSignal = AbortSignal.any([signal, controller.signal]);
      try {
        requestSignal.throwIfAborted();
        const supported = await getFormats(config.model, requestSignal);
        let responseFormat = supported.length ? formats.find(format => supported.includes(format)) : 'mp3';
        if (supported.length && !responseFormat) throw new TtsStreamError(422, 'tts_openrouter_invalid_request');
        const requestSpeech = (format: typeof responseFormat) => fetch('https://openrouter.ai/api/v1/audio/speech', {
          method: 'POST',
          headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: config.model,
            input: text,
            voice: voiceId === '__default__' ? config.voice || undefined : voiceId,
            response_format: format,
          }),
          signal: requestSignal,
        });
        let response = await requestSpeech(responseFormat);
        if (!supported.length && await rejectsAudioFormat(response, requestSignal)) {
          responseFormat = undefined;
          response = await requestSpeech(responseFormat);
        }
        if (!response.ok) throw speechApiError(response.status);
        if (!response.body) throw new Error('Empty OpenRouter speech response');

        const contentType = response.headers.get('content-type');
        if (!contentType) throw new Error('OpenRouter speech response is missing its content type');
        const mediaType = new MIMEType(contentType);
        const type = mediaType.essence === 'application/octet-stream' && responseFormat
          ? `audio/${responseFormat}`
          : mediaType.essence;
        let inputArgs: string[];
        switch (type) {
          case 'audio/mpeg':
          case 'audio/mp3':
            inputArgs = ['-f', 'mp3']; break;
          case 'audio/wav':
          case 'audio/wave':
          case 'audio/x-wav':
            inputArgs = ['-f', 'wav']; break;
          case 'audio/pcm':
            inputArgs = pcmInputArgs(mediaType); break;
          default: throw new Error('OpenRouter speech API returned an unexpected content type');
        }

        const body = Readable.fromWeb(response.body as ReadableStream<Uint8Array>, { signal: requestSignal });
        if (inputArgs.length) yield* decodeAudio(body, inputArgs, requestSignal);
        else yield* body as AsyncIterable<Buffer>;
      } finally {
        controller.abort();
      }
    },
  };
}
