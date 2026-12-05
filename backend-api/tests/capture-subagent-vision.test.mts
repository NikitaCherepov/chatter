import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dbPath = path.join(os.tmpdir(), `chatter-capture-subagent-${process.pid}-${Date.now()}.sqlite`);
process.env.API_DB_PATH = dbPath;
const { db } = await import('../src/db.js');
const { initSubagentRunner, runSubagent } = await import('../src/services/subagents/runner.js');
const names = ['capture_screen', 'capture_webcam'];
const definitions = names.map(name => ({ type: 'function' as const, function: { name, description: name, parameters: { type: 'object', properties: {} } } }));
try {
  for (const direct of [false, true]) for (const vision of [false, true]) {
    let completions = 0, calls = 0;
    const handler = (name: string, context: any) => {
      assert.equal(context.currentModelSupportsVision, vision, 'capability follows the executing subagent model');
      assert.ok(context.directImageSink, 'each tool receives the image side channel');
      calls++;
      if (vision) context.directImageSink.items.push({ base64: 'Zml4dHVyZQ==', mimeType: 'image/jpeg', question: name });
      return JSON.stringify({ status: vision ? 'loaded_for_direct_view' : 'success', description: vision ? undefined : 'A room.' });
    };
    initSubagentRunner({
      runCompletion: async (_mode, request) => {
        if (completions++ === 0) return { response: { choices: [{ message: { content: null, tool_calls: names.map((name, i) => ({
          id: String(i), type: 'function', function: { name, arguments: '{}' },
        })) } }] } };
        const messages = request.messages as any[];
        if (vision) {
          assert.deepEqual(messages.slice(-3).map(message => message.role), ['tool', 'tool', 'user']);
          const images = messages.at(-1).content.filter((part: any) => part.type === 'image_url');
          assert.equal(images.length, 2);
          assert.ok(images.every((part: any) => part.image_url.url === 'data:image/jpeg;base64,Zml4dHVyZQ=='));
        } else {
          assert.deepEqual(messages.slice(-2).map(message => message.role), ['tool', 'tool']);
          assert.ok(messages.slice(-2).every(message => message.content.includes('A room.')));
        }
        return { response: { choices: [{ message: { content: 'Done' } }] } };
      },
      runTool: async (...args) => handler(args[2], args[11]),
      throwIfAborted: signal => signal?.throwIfAborted(), withAbort: async promise => promise,
      toolDefinitions: definitions, modelSupportsVision: () => vision,
      normalizeTokenUsage: () => ({ prompt_tokens: 0, completion_tokens: 0, total_tokens: 0, cache_hit_tokens: 0, cache_miss_tokens: 0, reasoning_tokens: 0 }),
    });
    const result = await runSubagent({
      agent: { name: 'capture_test', description: 'Capture test', systemPrompt: 'Inspect the captures', maxLoops: 4,
        ...(direct ? { tools: definitions.map(definition => ({ definition, handler: async (_args: any, ctx: any) => handler(definition.function.name, ctx) })) } : { sharedTools: names }),
      },
      task: 'Inspect the screen and camera', ctx: { userId: 81, isDesktop: true },
    });
    assert.equal(result.answer, 'Done'); assert.equal(calls, 2); assert.equal(completions, 2);
  }
  console.log('Capture subagents: shared/direct tool paths, per-model vision capability and next-request image injection passed');
} finally {
  db.close();
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(dbPath + suffix); } catch {} }
}
