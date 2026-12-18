import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { redactSecrets } = require('../src/services/redact-secrets.ts');
for (const secret of ['sk_' + 'a'.repeat(48), 'sk-' + 'b'.repeat(32), 'ghp_' + 'c'.repeat(32)]) {
  assert.equal(redactSecrets(`Request failed: ${secret}`), 'Request failed: [redacted]');
}
assert.equal(redactSecrets('https://api.telegram.org/bot123456789:' + 'd'.repeat(35) + '/getMe'),
  'https://api.telegram.org/bot[redacted]/getMe');
assert.equal(redactSecrets('Authorization: Bearer abcdef'), 'Authorization: [redacted] [redacted]');
assert.equal(redactSecrets('https://user:pass@example.com?api_key=private'),
  'https://[redacted]@example.com?api_key=[redacted]');
assert.equal(redactSecrets('password="private value"'), 'password=[redacted]');
assert.equal(redactSecrets('custom value', ['custom']), '[redacted] value');
assert.equal(redactSecrets('desktop_not_connected'), 'desktop_not_connected');

// The transport still delivers original data, while console output omits it.
const { sendIpcToDesktop, handleIpcResult, wsClients } = require('../src/ws-clients.ts');
const logs: string[] = [];
const original = { log: console.log, warn: console.warn };
console.log = (...args) => logs.push(JSON.stringify(args));
console.warn = (...args) => logs.push(JSON.stringify(args));
const privateText = 'PRIVATE_MESSAGE_SENTINEL';
const secret = 'sk_' + 'e'.repeat(48);
let request: any;
const client = { accountId: 123, connectionId: 'test', lastPongAt: Date.now(),
  pendingIpc: new Map(), ws: { readyState: 1, send: (text: string, cb?: Function) => {
    const msg = JSON.parse(text); if (msg.type === 'execute_ipc') request = msg; cb?.();
  } } };
try {
  wsClients.set(123, client);
  const result = sendIpcToDesktop(123, 'execute_commands', { commands: [privateText] });
  assert.equal(request.payload.commands[0], privateText);
  handleIpcResult(client, { request_id: request.request_id, data: privateText });
  assert.equal(await result, privateText);
  assert.equal(logs.length, 0, 'successful IPC does not emit verbose logs');
  const failure = sendIpcToDesktop(123, 'execute_commands', {});
  const rejected = assert.rejects(failure, (error: Error) => error.message === secret + privateText);
  handleIpcResult(client, { request_id: request.request_id, error: secret + privateText });
  await rejected;
  assert.ok(!logs.join('').includes(privateText));
  assert.ok(!logs.join('').includes(secret));
  assert.ok(logs.join('').includes('desktop_execution_failed'));
  assert.equal(logs.length, 1, 'only a fixed failure diagnostic is logged');
} finally {
  wsClients.delete(123);
  console.log = original.log; console.warn = original.warn;
}
console.log('PASS secret redaction and IPC log privacy; payloads and errors preserved');
