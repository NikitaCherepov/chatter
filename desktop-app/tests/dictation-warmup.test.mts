import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { PassThrough, Writable } from 'node:stream';
import { test } from 'node:test';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const { DictationWarmup } = require('../src/main/dictation-warmup.ts');
const { LocalWhisper } = require('../src/main/local-whisper.ts');
const read = (file: string) => fs.readFileSync(new URL(file, import.meta.url), 'utf8');
const commonJs = (file: string) => ts.transpileModule(read(file), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const flush = () => new Promise<void>(resolve => setImmediate(resolve));

test('startup is opt-in, entering warms selected ASR, changing source releases the prior worker', async () => {
  const calls: string[] = [];
  const engine = (id: string) => ({
    prepare: async (persistent: boolean) => { calls.push(id + '/' + persistent); },
    release: () => { calls.push('release/' + id); },
  });
  const control = new DictationWarmup({ gigaam: engine('gigaam'), local: engine('local'), 'gigaam-multi': engine('multi') });
  await control.configure({ engine: 'gigaam', warmOnStartup: false });
  assert.deepEqual(calls, []);
  await control.enter('local');
  await control.enter('gigaam');
  await control.configure({ engine: 'gigaam', warmOnStartup: true });
  await control.configure({ engine: 'gigaam', warmOnStartup: true });
  await control.configure({ engine: 'gigaam-multi', warmOnStartup: true });
  await control.configure({ engine: 'gigaam-multi', warmOnStartup: false });
  await control.configure({ engine: 'server', warmOnStartup: true });
  await control.enter('server');
  await control.enter('local');
  assert.deepEqual(calls, ['gigaam/false', 'gigaam/true', 'release/gigaam', 'multi/true', 'release/multi', 'release/multi']);
  await assert.rejects(control.configure({ engine: 'unknown', warmOnStartup: false }), /invalid_dictation_warmup/);
});

test('obsolete pending preloads resolve quietly on an engine switch', async () => {
  let reject!: (error: Error) => void;
  const control = new DictationWarmup({
    gigaam: { prepare: () => new Promise((_, fail) => { reject = fail; }), release: () => reject(Error('worker stopped')) },
    local: { prepare: async () => {}, release: () => {} },
    'gigaam-multi': { prepare: async () => {}, release: () => {} },
  });
  const old = control.configure({ engine: 'gigaam', warmOnStartup: true });
  await control.configure({ engine: 'local', warmOnStartup: true });
  await old;
});

test('GigaAM warms without a decoder, adopts a pending warmup and retires only after recording', async () => {
  class Child extends EventEmitter {
    requests: string[] = [];
    killed = false;
    postMessage({ op }: { op: string }) { this.requests.push(op); }
    kill() { this.killed = true; this.emit('exit'); }
    reply(text = '') { this.emit('message', { text }); }
  }
  const children: Child[] = [];
  const decoders: EventEmitter[] = [];
  const mockDecoder = () => {
    const decoder = Object.assign(new EventEmitter(), {
      stdout: new PassThrough(),
      stdin: new Writable({
        write(_chunk, _encoding, done) { done(); },
        final(done) { decoder.stdout.end(); decoder.emit('close', 0); done(); },
      }),
      kill() { decoder.stdout.end(); decoder.emit('close', 1); },
    });
    decoders.push(decoder);
    return decoder;
  };
  const exports: Record<string, any> = {};
  vm.runInNewContext(commonJs('../src/main/gigaam-dictation.ts'), {
    exports, __dirname: '', setTimeout, clearTimeout, Buffer,
    require: (id: string) => id === 'electron' ? { utilityProcess: { fork: () => {
      const child = new Child(); children.push(child); return child;
    } } } : id === './streaming-dictation' ? { decodeDictation: mockDecoder } : require(id),
  });
  const pool = new exports.GigaDictationPool('fixture', true);
  const preparation = pool.warm(true);
  assert.deepEqual(children[0].requests, ['warm']);
  assert.equal(decoders.length, 0);
  const recording = pool.start('fixture', 'ru');
  assert.equal(children.length, 1, 'recording claims the same pending worker');
  assert.equal(decoders.length, 1);
  pool.releaseWarm();
  assert.equal(children[0].killed, false, 'release does not interrupt an active owner');
  children[0].reply();
  await preparation;
  await flush();
  assert.deepEqual(children[0].requests, ['warm', 'start']);
  children[0].reply();
  const finishing = recording.finish();
  await flush();
  assert.deepEqual(children[0].requests, ['warm', 'start', 'finish']);
  children[0].reply('transcript');
  assert.equal(await finishing, 'transcript');
  assert.equal(children[0].killed, true);

  const next = pool.warm(false);
  children[1].reply();
  await next;
  pool.releaseWarm();
  assert.equal(children[1].killed, true, 'an idle prewarmed worker releases immediately');
  pool.close();
});

test('Whisper startup pin survives idle and releases only after the current recorder', async t => {
  const whisper = new LocalWhisper('fixture', 'fixture', 5);
  t.after(() => whisper.close());
  whisper.start = async () => 'ready';
  await whisper.warm(true);
  const worker = whisper.worker;
  assert.ok(worker);
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(whisper.worker, worker);
  const recorder = new EventEmitter();
  whisper.setRecording(recorder, true);
  whisper.releaseWarm();
  assert.equal(whisper.worker, worker);
  assert.equal(worker.controller.signal.aborted, false);
  recorder.emit('destroyed');
  assert.equal(whisper.worker, undefined);
  assert.equal(worker.controller.signal.aborted, true);
});

test('main renderer synchronizes local preference without touching microphone APIs', async () => {
  const storage = new Map<string, string>();
  const events = new EventTarget();
  const configurations: Array<{ engine: string; warmOnStartup: boolean }> = [];
  const prewarmed: string[] = [];
  const exports: Record<string, any> = {};
  vm.runInNewContext(commonJs('../src/renderer/lib/speechRecognition.ts'), {
    exports, console, Event, Intl, localStorage: { getItem: (key:string) => storage.get(key) ?? null, setItem: (key:string, value:string) => storage.set(key, value) },
    window: Object.assign(events, { electronAPI: {
      configureDictationWarmup: async (config: typeof configurations[number]) => { configurations.push({ ...config }); },
      prewarmSpeechRecognition: async (engine: string) => { prewarmed.push(engine); },
    } }),
    require: (id: string) => id === './api' ? { loadTokens: () => null }
      : { SUPPORTED_LANGUAGES: ['en', 'ru'], GIGA_MULTILINGUAL_LANGUAGES: ['en', 'ru'] },
  });
  assert.equal(exports.getDictationWarmOnStartup(), false);
  assert.deepEqual(configurations, [], 'importing the service does not configure secondary windows');
  exports.initializeDictationWarmupSync();
  exports.initializeDictationWarmupSync();
  events.dispatchEvent(new Event('chatter-voice-settings-changed'));
  exports.prewarmSpeechRecognition();
  exports.setDictationWarmOnStartup(true);
  exports.setSpeechRecognitionSource('gigaam-multi');
  exports.setSpeechRecognitionLanguage('ru');
  exports.prewarmSpeechRecognition();
  exports.setSpeechRecognitionSource('server');
  exports.prewarmSpeechRecognition();
  assert.deepEqual(prewarmed, ['gigaam', 'gigaam-multi']);
  assert.deepEqual(configurations, [
    { engine: 'gigaam', warmOnStartup: false },
    { engine: 'gigaam', warmOnStartup: true },
    { engine: 'gigaam-multi', warmOnStartup: true },
    { engine: 'server', warmOnStartup: true },
  ]);
});
