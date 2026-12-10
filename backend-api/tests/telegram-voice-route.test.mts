import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

// Exercise the real Telegram adapter without contacting Telegram or starting the bot.
const ast = ts.createSourceFile('index.ts', fs.readFileSync(new URL('../../index.ts', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true);
const helpers = ast.statements.filter(node => ts.isVariableStatement(node)
  && node.declarationList.declarations.some(decl => ['runBackendVoiceTurn', 'processUserVoiceThroughAi'].includes(decl.name.getText(ast))));
assert.equal(helpers.length, 2);
const audio = Uint8Array.from([79, 103, 103, 83]);
const requests: {url: string; body: any}[] = [];
const replies: string[] = [], edits: string[] = [];
let failure: string | undefined;
const context = vm.createContext({
  Buffer, BACKEND_API_BASE_URL: 'http://fixture', BACKEND_INTERNAL_TOKEN: 'fixture', BACKEND_TIMEOUT_MEDIA_MS: 90000,
  MAX_TELEGRAM_VOICE_BYTES: 30 * 1024 * 1024, formatBytes: String, formatSafeError: () => 'fixture error',
  console: { error() {}, warn() {} },
  fetch: async () => ({ ok: true, arrayBuffer: async () => audio.buffer }),
  axios: { isAxiosError: () => true, post: async (url: string, body: unknown) => {
    requests.push({url, body});
    if (failure) throw { response: { data: { error: failure } } };
    return { data: { recognized_text: 'Привет', reply_text: 'Привет!', voice_audio_base64: null } };
  } },
  sendLongMessage: (target: any, text: string) => target.reply(text),
  safeReply: (target: any, text: string) => target.reply(text),
});
const source = helpers.map(node => node.getText(ast)).join('\n') + '\nglobalThis.voice = processUserVoiceThroughAi;';
vm.runInContext(ts.transpileModule(source, {compilerOptions: { target: ts.ScriptTarget.ES2022 }}).outputText, context);
const ctx = {
  state: {accountId: 7}, from: {id: 111}, chat: {id: -123456},
  message: {message_id: 23, voice: {file_id: 'sample', mime_type: 'audio/ogg'}},
  t: (key: string, vars?: {text: string}) => vars?.text ?? key,
  reply: async (text: string) => { replies.push(text); return {message_id: 24}; },
  telegram: {getFileLink: async () => ({href:'http://fixture/audio'}),
    editMessageText: async (_chat: number, _message: number, _markup: unknown, text: string) => { edits.push(text); }},
};
await context.voice(ctx);
assert.equal(requests.length, 1);
assert.equal(requests[0].url, 'http://fixture/internal/voice/turn');
assert.equal(requests[0].body.user_id, 7);
assert.equal(requests[0].body.options.userTelegramChatId, -123456);
assert.equal(requests[0].body.audio_base64, Buffer.from(audio).toString('base64'));
assert.deepEqual(edits, ['Привет']);
assert.equal(replies.at(-1), 'Привет!');
for (const [code, key] of Object.entries({
  voice_desktop_offline: 'voiceDesktopOffline', voice_desktop_timeout: 'voiceDesktopTimeout',
  voice_desktop_unavailable: 'voiceDesktopUnavailable', voice_desktop_cancelled: 'voiceDesktopInterrupted',
  voice_desktop_busy: 'voiceDesktopBusy', voice_desktop_audio_too_long: 'voiceDesktopTooLong',
})) {
  failure = code;
  await context.voice(ctx);
  assert.equal(edits.at(-1), 'generated.' + key);
}
console.log('PASS: Telegram forwards the sender account and voice to the common route, delivers text, and explains desktop errors');
