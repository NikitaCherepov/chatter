import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import type * as VoiceRouting from '../src/services/messenger-transcription';
import type * as DesktopIpc from '../src/ws-clients';

const require = createRequire(import.meta.url);
const voiceRouting = require('../src/services/messenger-transcription.ts') as typeof VoiceRouting;
const { messengerVoiceSettings, transcribeMessengerVoice } = voiceRouting;
const { registerWsClient, unregisterWsClient, handleIpcResult, sendIpcToDesktop } =
  require('../src/ws-clients.ts') as typeof DesktopIpc;
const audio = Buffer.from('fake voice input').toString('base64');
const input = { userId: 55, audioBase64: audio, mimeType: 'audio/webm', settings: {} };

function transcribers(overrides: Partial<Parameters<typeof transcribeMessengerVoice>[1]> = {}) {
  return {
    maxAudioBytes: 30 * 1024 * 1024,
    server: () => undefined,
    desktopOnline: () => true,
    desktop: async () => ({ text: ' Desktop transcript ' }),
    ...overrides,
  };
}

test('server transcription requires explicit account selection and uses its saved language', async () => {
  const dependencies = transcribers({
    server: () => async payload => {
      assert.equal(payload.userId, 55);
      assert.equal(payload.audioBuffer.toString(), 'fake voice input');
      assert.equal(payload.language, 'ru');
      return { text: ' Server transcript ' };
    },
    desktopOnline: () => false,
  });
  assert.equal(await transcribeMessengerVoice({
    ...input, settings: { voice_recognition_source: 'server', voice_recognition_language: 'ru' }, language: 'en',
  }, dependencies), 'Server transcript');
  for (const settings of [{}, { voice_recognition_source: 'gigaam-multi' }] as const) {
    assert.equal(await transcribeMessengerVoice({ ...input, settings }, transcribers({
      server: () => assert.fail('Only explicit server selection may use cloud transcription'),
    })), 'Desktop transcript');
  }
  assert.deepEqual(messengerVoiceSettings({ voice_recognition_source: 'forged', voice_recognition_language: ['en'] }), {});
  assert.deepEqual(messengerVoiceSettings({ voice_recognition_source: 'local', voice_recognition_language: 'pt-BR' }),
    { voice_recognition_source: 'local', voice_recognition_language: 'pt-BR' });
});

test('a missing server configuration falls back to the same account desktop, provider errors do not', async () => {
  const request = { ...input, settings: { voice_recognition_source: 'server' } as const };
  assert.equal(await transcribeMessengerVoice(request, transcribers()), 'Desktop transcript');
  assert.equal(await transcribeMessengerVoice(request, transcribers({
    server: () => async () => { throw Error('transcription_not_configured'); },
  })), 'Desktop transcript');
  await assert.rejects(transcribeMessengerVoice(request, transcribers({
    server: () => async () => { throw Error('quota_exceeded'); },
    desktop: async () => assert.fail('Do not silently bypass the selected provider quota'),
  })), { message: 'quota_exceeded', status: 429 });
  await assert.rejects(transcribeMessengerVoice(request, transcribers({
    server: () => async () => { throw Error('provider private detail'); },
  })), { message: 'voice_server_unavailable', status: 502 });
});

test('validation and desktop errors are bounded and actionable', async () => {
  const noDesktop = transcribers({ desktopOnline: () => false, desktop: async () => assert.fail('Offline IPC should fail before sending') });
  await assert.rejects(transcribeMessengerVoice(input, noDesktop), { message: 'voice_desktop_offline', status: 503 });
  await assert.rejects(transcribeMessengerVoice({ ...input, audioBase64: 'contaminated:=' }, noDesktop), { message: 'invalid_audio', status: 400 });
  await assert.rejects(transcribeMessengerVoice({ ...input, audioBase64: 'Zm9v' }, { ...noDesktop, maxAudioBytes: 2 }),
    { message: 'audio_too_large', status: 413 });
  const desktopErrors = [
    ['ipc_timeout', 'voice_desktop_timeout', 504],
    ['ws_disconnected', 'voice_desktop_offline', 503],
    ['voice_desktop_busy', 'voice_desktop_busy', 409],
    ['voice_desktop_cancelled', 'voice_desktop_cancelled', 409],
    ['voice_desktop_audio_too_long', 'voice_desktop_audio_too_long', 413],
    ['voice_desktop_decode_failed', 'invalid_audio', 400],
    ['legacy client: unsupported IPC', 'voice_desktop_unavailable', 503],
  ] as const;
  for (const [desktopError, message, status] of desktopErrors) {
    await assert.rejects(transcribeMessengerVoice(input, transcribers({
      desktop: async () => { throw Error(desktopError); },
    })), { message, status });
  }
  assert.equal(await transcribeMessengerVoice(input, transcribers({ desktop: async () => ({ text: '' }) })), '');
});

test('voice turn checks account and chat before dispatch, and keeps text if optional TTS fails', async () => {
  const ts = require('typescript');
  const source = readFileSync(new URL('../src/services/voice.ts', import.meta.url), 'utf8');
  const module = { exports: {} as typeof import('../src/services/voice') };
  const requests: unknown[][] = [];
  let account = { id: 55, status: 'approved', is_admin: 0, ui_settings: '{}' };
  let allowChat = true;
  const process = { env: {} as Record<string, string> };
  runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, {
    exports: module.exports, process, URL, AbortSignal,
    fetch: async (url: string) => {
      requests.push(['synthesis', url]);
      return new Response('private failure', { status: 503 });
    },
    require(name: string) {
      if (name === './ai.js') return { sendMessageThroughAi: async (...args: unknown[]) => {
        requests.push(['ai', ...args]);
        return { reply_text: 'The answer', final_reply_text: 'The answer', message_id: 7 };
      } };
      if (name === './chats.js') return { getUserById: () => account };
      if (name === './chat-rooms.js') return { canReadChatMessages: () => allowChat };
      if (name === '../ws-clients.js') return {
        isDesktopOnline: (id: number) => id === 55,
        sendIpcToDesktop: async (id: number, type: string, payload: unknown) => {
          requests.push(['desktop', id, type, payload]);
          return { text: 'The transcript' };
        },
      };
      if (name === './transcription.js') return { transcribeAudio: () => assert.fail('Not selected') };
      if (name === './transcription-settings.js') return { isTranscriptionEnabled: () => false };
      if (name === './messenger-transcription.js') return voiceRouting;
      throw Error(name);
    },
  });
  const run = () => module.exports.runVoiceTurn(51, audio, 'audio/mpeg', 8, { legacyVoiceEnabled: true });
  account.status = 'banned';
  await assert.rejects(run(), { message: 'user_not_approved', status: 403 });
  account.status = 'approved';
  allowChat = false;
  await assert.rejects(run(), { message: 'access_denied', status: 403 });
  assert.equal(requests.length, 0);
  allowChat = true;
  const noTts = await run();
  assert.equal(noTts.reply_text, 'The answer');
  assert.equal(noTts.voice_audio_base64, null);
  assert.equal(noTts.voice_error, null);
  assert.deepEqual(requests[0].slice(0, 3), ['desktop', 55, 'transcribe_voice']);
  assert.deepEqual(requests[1].slice(0, 4), ['ai', 55, 'The transcript', 8]);

  process.env = { VOICE_TRANSCRIBE_URL: 'http://example.test/api/voice', VOICE_TRANSCRIBE_TOKEN: 'test-secret' };
  const unavailableTts = await run();
  assert.equal(unavailableTts.reply_text, 'The answer');
  assert.equal(unavailableTts.message_id, 7);
  assert.equal(unavailableTts.voice_audio_base64, null);
  assert.match(unavailableTts.voice_error!, /VOICE_SYNTH 503/);
  assert.deepEqual(requests.at(-1), ['synthesis', 'http://example.test/api/silero']);
});

test('WS IPC sends and resolves voice data only on the chosen account and keeps private data out of previews', async t => {
  const frames: Array<{ id: number; frame: Record<string, any> }> = [];
  const logs: unknown[] = [];
  const logger = console.log;
  console.log = (...details: unknown[]) => { logs.push(details); };
  t.after(() => { console.log = logger; });
  const createClient = (id: number): DesktopIpc.WsClient => ({
    ws: { readyState: 1, send: (text: string, callback?: () => void) => {
      frames.push({ id, frame: JSON.parse(text) }); callback?.();
    } } as DesktopIpc.WsClient['ws'],
    accountId: id, accessToken: 'test-token', connectionId: String(id),
    lastPongAt: Date.now(), connectedAt: 0, lastMessageAt: 0, lastPingAt: 0,
    missedPongs: 0, authRefreshInFlight: false, pendingIpc: new Map(),
  });
  const target = createClient(55), other = createClient(99);
  registerWsClient(target);
  registerWsClient(other);
  t.after(() => { unregisterWsClient(target); unregisterWsClient(other); });
  const result = transcribeMessengerVoice(input, transcribers({
    desktop: (id, audio_base64) => sendIpcToDesktop(id, 'transcribe_voice', { audio_base64 }, 1000),
  }));
  const command = frames[0];
  assert.equal(command.id, 55);
  assert.equal(command.frame.ipc_type, 'transcribe_voice');
  assert.equal(command.frame.payload.audio_base64, audio);
  handleIpcResult(other, { request_id: command.frame.request_id, data: 'blocked transcript preview' });
  assert.equal(target.pendingIpc.size, 1);
  handleIpcResult(target, { request_id: command.frame.request_id, data: { text: 'Authorized transcript' } });
  assert.equal(await result, 'Authorized transcript');
  assert.equal(target.pendingIpc.size, 0);
  assert.ok(!JSON.stringify(logs).includes(audio));
  assert.ok(!JSON.stringify(logs).includes('blocked transcript preview'));
  assert.ok(!JSON.stringify(logs).includes('Authorized transcript'));
});
