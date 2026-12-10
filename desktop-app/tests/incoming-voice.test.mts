import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { IncomingVoice, decodeIncomingVoiceWav } = require('../src/main/incoming-voice.ts');
const { MAX_INCOMING_VOICE_BASE64 } = require('../src/main/voice-transcription-contract.ts');
const { encodeDictationWav } = require('../src/main/streaming-dictation.ts');
const ffmpeg = require('ffmpeg-static') as string | null;

const audio = 'AQID';
const preferences = [
  { engine: 'gigaam-multi', language: 'fr' },
  { engine: 'gigaam', language: 'auto' },
];

test('incoming desktop recognition uses an installed local fallback and validates bounds', async () => {
  const requests: unknown[] = [];
  const voice = new IncomingVoice({
    busy: () => false,
    available: (engine: string) => engine === 'gigaam',
    transcribe: async (bytes: Buffer, preference: unknown) => { requests.push([Array.from(bytes), preference]); return ' text '; },
  });
  assert.deepEqual(await voice.run(1, 'a', audio, preferences), { text: 'text' });
  assert.deepEqual(requests, [[[1, 2, 3], preferences[1]]]);
  await assert.rejects(voice.run(1, 'b', '!!!=', preferences), /voice_desktop_invalid_audio/);
  await assert.rejects(voice.run(1, 'b', 'A'.repeat(MAX_INCOMING_VOICE_BASE64 + 4), preferences), /voice_desktop_invalid_audio/);
  await assert.rejects(voice.run(1, 'b', audio, [{ engine: 'server', language: 'auto' }]), /voice_desktop_invalid_preference/);
  await assert.rejects(voice.run(1, 'b', audio, [{ engine: 'gigaam-multi', language: 'zh' }]), /voice_desktop_invalid_preference/);
  await assert.rejects(voice.run(1, 'b', audio, [preferences[0]]), /voice_desktop_unavailable/);
});

test('foreground microphone priority and matching cancellation isolate the incoming job', async () => {
  let recording = true;
  let wait = true;
  let current: AbortSignal | undefined;
  const voice = new IncomingVoice({
    busy: () => recording,
    available: () => true,
    transcribe: async (_bytes: Buffer, _preference: unknown, signal: AbortSignal) => {
      current = signal;
      if (wait) await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
      return '';
    },
  });
  await assert.rejects(voice.run(1, 'a', audio, preferences), /voice_desktop_busy/);
  recording = false;
  const first = voice.run(1, 'a', audio, preferences);
  await assert.rejects(voice.run(1, 'b', audio, preferences), /voice_desktop_busy/);
  voice.cancel(2, 'a'); voice.cancel(1, 'b');
  assert.equal(current?.aborted, false);
  recording = true;
  voice.cancel();
  await assert.rejects(first, /voice_desktop_cancelled/);
  recording = false; wait = false;
  assert.deepEqual(await voice.run(1, 'b', audio, preferences), { text: '' });
});

test('incoming decoder converts an actual encoded clip and rejects invalid input', {
  skip: !ffmpeg || !existsSync(ffmpeg), timeout: 15_000,
}, async () => {
  const pcm = Buffer.alloc(32_000);
  for (let i = 0; i < 16_000; i++) pcm.writeInt16LE(Math.round(Math.sin(i / 10) * 4000), i * 2);
  const wav = encodeDictationWav(pcm);
  const decoded = await decodeIncomingVoiceWav(ffmpeg, wav, new AbortController().signal);
  assert.deepEqual(decoded.subarray(44), pcm);
  await assert.rejects(decodeIncomingVoiceWav(ffmpeg, Buffer.from('not audio'), new AbortController().signal), /voice_desktop_decode_failed/);
  await assert.rejects(decodeIncomingVoiceWav(ffmpeg, wav, AbortSignal.abort()), /Abort/);
});


test('messenger routing preference keeps the previous local model and migrates only missing server preferences', async () => {
  const ts = require('typescript');
  const source = readFileSync(new URL('../src/renderer/lib/speechRecognition.ts', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const values = new Map<string, string>([['chatter_speech_recognition_source', 'gigaam-multi']]);
  const writes: unknown[] = [];
  let fetched = 0;
  let serverPref: { voice_recognition_source?: string } = { voice_recognition_source: 'local' };
  let scope = 1;
  const exports: any = {};
  vm.runInNewContext(compiled, {
    exports, Event, console,
    localStorage: { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) },
    window: { dispatchEvent() {} },
    require: (name: string) => name === './api' ? {
      loadTokens: () => ({ access_token: 'fixture' }),
      captureDesktopRequestScope: () => { const captured = scope; return () => scope === captured; },
      getUiSettings: async () => { fetched++; return { settings: serverPref }; },
      setUiSettings: async (value: object, current: () => boolean) => { if (current()) writes.push({ ...value }); },
    } : name.endsWith('/speech-model-languages') ? require('../src/main/speech-model-languages.ts')
      : { SUPPORTED_LANGUAGES: ['en', 'fr', 'ru'] },
  });
  const flush = () => new Promise<void>(resolve => setImmediate(resolve));
  exports.syncIncomingVoicePreference();
  await flush();
  assert.equal(fetched, 1);
  assert.equal(writes.length, 0, 'an existing preference on the server is kept on connect');
  exports.setSpeechRecognitionLanguage('fr');
  exports.setSpeechRecognitionSource('server');
  await flush();
  assert.deepEqual(writes.at(-1), { voice_recognition_source: 'server', voice_recognition_language: 'auto' });
  assert.deepEqual({ ...exports.getIncomingVoicePreferences()[0] }, { engine: 'gigaam-multi', language: 'fr' });
  assert.equal(exports.getIncomingVoicePreferences().some((part: { engine: string }) => part.engine === 'server'), false);
  scope++;
  serverPref = {};
  exports.syncIncomingVoicePreference();
  await flush();
  assert.equal(fetched, 2);
  assert.equal(writes.length, 2, 'missing server preference is migrated once in the new scope');
});
