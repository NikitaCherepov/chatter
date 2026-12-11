// From desktop-app: node --import tsx tests/conversation-report.electron.cjs
// Real chat UI, WebSocket, agent loop, SQLite and speech queue. Only the model,
// microphone/transcript and operating system speech output are fixtures.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { createRequire } = require('node:module');

const task = 'Check the fixture server.';
const checking = 'I am checking now.';
const interjection = 'Oh.';
const acknowledgement = 'I will let you know.';
const workerResult = 'Fixture server has 37 percent disk usage.';
const spokenReport = 'The server disk is at 37 percent.';
const followup = 'Tell me the number again.';
const repeated = 'Thirty-seven percent.';
const smallTalk = ['How is your day?', 'What are your plans for tomorrow?', 'You are doing great.'];
const smallTalkReply = 'Thanks, the server check is still running.';
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function exerciseWindow() {
  const { app, BrowserWindow, session } = require('electron');
  const directory = process.argv.at(-1);
  const scenario = process.argv.at(-2);
  app.setPath('userData', path.join(directory, 'profile'));
  await app.whenReady();
  const win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
  let auxiliary;
  win.webContents.on('console-message', (_event, _level, message) => {
    if (message.startsWith('[fixture]') || message.startsWith('[conversation-worker]')) console.log(message);
  });
  session.defaultSession.webRequest.onBeforeRequest((request, done) => {
    const url = new URL(request.url);
    done({ cancel: ['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol) && url.hostname !== '127.0.0.1' });
  });
  const js = code => win.webContents.executeJavaScript(code);
  const wait = async (condition, label) => {
    const deadline = Date.now() + 40_000;
    do {
      if (await js(condition)) return;
      await delay(50);
    } while (Date.now() < deadline);
    throw Error(label + ': ' + await js('document.body.innerText.slice(-700)'));
  };
  await win.loadURL(fs.readFileSync(path.join(directory, 'url'), 'utf8'));
  const button = 'document.querySelector("button[class*=conversationIcon]")';
  await wait(button + ' && !' + button + '.disabled', 'conversation button');
  if (scenario === 'hmr') {
    await js('window.refreshApiModule()');
    await wait('Number(sessionStorage.getItem("fixture-boots")) > 1 || window.fixtureApiLoads > 1', 'Vite applied the API module update');
    await wait(button + ' && !' + button + '.disabled', 'conversation button after hot update');
  }
  await js(button + '.click()');
  await wait('!!window.utter', 'conversation microphone started');
  const say = words => js('window.utter(' + JSON.stringify(words) + ')');
  const heard = phrase => 'window.spoken.includes(' + JSON.stringify(phrase) + ')';
  await say(task);
  await wait(heard(checking), 'speaker acknowledged the delegation');
  if (scenario === 'ongoing') {
    for (const [index, words] of smallTalk.entries()) {
      await say(words);
      await wait('window.spoken.filter(text => text === ' + JSON.stringify(smallTalkReply) + ').length === ' + (index + 1), 'speaker answered a casual turn');
    }
    await js('window.finishWorker()');
  } else if (scenario === 'interruption') {
    await say(interjection);
  } else {
    await wait('window.speechEnded', 'previous reply finished playing');
    if (scenario === 'minimized') {
      win.showInactive();
      win.minimize();
      assert.ok(win.isMinimized());
    }
    if (scenario === 'auxiliary-refresh') {
      auxiliary = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
      const url = new URL(win.webContents.getURL());
      url.searchParams.set('nativeWidget', '1');
      await auxiliary.loadURL(url.toString());
      await auxiliary.webContents.executeJavaScript('import("/lib/api.ts").then(api => api.fetchMe())');
      await delay(500);
      assert.equal(await js('import("/lib/api.ts").then(api => api.getWebSocketConnectionState().status)'), 'connected', 'widget token refresh must preserve the main conversation channel');
    }
    await js(scenario === 'reconnect-report' ? 'window.disconnectForWorker()' : 'window.finishWorker()');
  }
  await wait(heard(spokenReport), 'speaker independently announced the completed report');
  if (scenario === 'minimized') {
    assert.ok(win.isMinimized(), 'report stole focus');
    win.restore();
  }
  await wait('document.body.innerText.includes(' + JSON.stringify(spokenReport) + ')', 'visible report');
  if (scenario === 'interruption') {
    await wait('document.body.innerText.includes(' + JSON.stringify(checking) + ')', 'streamed text remains visible after interruption');
  }
  assert.deepEqual(await js('window.spoken'), scenario === 'interruption'
    ? [checking, acknowledgement, spokenReport] : scenario === 'ongoing'
      ? [checking, ...smallTalk.map(() => smallTalkReply), spokenReport] : [checking, spokenReport]);
  if (scenario === 'barge-in') {
    await say('угу');
    await say('');
    await say(followup);
    await wait(heard(repeated), 'response to interruption during report audio');
    assert.deepEqual(await js('window.spoken'), [checking, spokenReport, repeated]);
  }
  if (scenario === 'interruption') {
    await win.loadURL(win.webContents.getURL());
    await wait('document.body.innerText.includes(' + JSON.stringify(checking) + ')', 'streamed text survives reloading the saved chat');
  }
  if (auxiliary) {
    assert.equal(await auxiliary.webContents.executeJavaScript('import("/lib/api.ts").then(api => api.getWebSocketConnectionState().status)'), 'idle', 'an HTTP-only native widget must not take over the desktop channel');
    auxiliary.destroy();
  }
  win.destroy();
}

async function run(scenario, directory) {
  const desktop = path.resolve(__dirname, '..');
  const repo = path.dirname(desktop);
  const backend = createRequire(path.join(repo, 'backend-api', 'package.json'));
  const previousDirectory = process.cwd();
  process.chdir(directory); // dotenv must not read the developer's configuration.
  Object.assign(process.env, {
    API_DB_PATH: path.join(directory, 'fixture.sqlite'), UPLOADS_DIR: path.join(directory, 'uploads'),
    API_JWT_SECRET: 'test-conversation', ENCRYPTION_KEY: 'test-conversation',
    OPENROUTER_MONITOR_DISABLED: '1', BACKEND_SCHEDULER_ENABLED: '0',
    BACKEND_VECTOR_MEMORY_API_ENABLED: '0', NODE_ENV: 'test',
  });
  const fetchLocal = globalThis.fetch;
  globalThis.fetch = (input, ...args) => new URL(input.url ?? input).hostname === '127.0.0.1'
    ? fetchLocal(input, ...args) : Promise.reject(Error('offline test'));
  const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
  let releaseWorker;
  const userIsSpeaking = new Promise(resolve => { releaseWorker = resolve; });
  let workerCalls = 0, reportCalls = 0;
  let vite;
  const upstream = http.createServer(async (req, res) => {
    if (req.url === '/fixture/disconnect') {
      backend('./src/ws-clients.ts').wsClients.get(81)?.ws.terminate();
      releaseWorker();
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.end();
      return;
    }
    if (req.url === '/fixture/hmr') {
      vite.watcher.emit('change', path.join(desktop, 'src/renderer/lib/api.ts'));
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.end();
      return;
    }
    if (req.url === '/fixture/speaking') {
      releaseWorker();
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.end();
      return;
    }
    let data = '';
    for await (const chunk of req) data += chunk;
    const body = JSON.parse(data);
    const last = body.messages.at(-1);
    const speaker = body.tools?.some(tool => tool.function.name === 'spawn_subagent');
    let text = 'Acknowledged.', tool;
    if (!speaker && String(body.messages[0].content).includes('background worker.')) {
      workerCalls++;
      await userIsSpeaking;
      text = workerResult;
    } else if (speaker && smallTalk.some(words => String(last.content).startsWith(words))) {
      text = smallTalkReply;
    } else if (speaker && String(last.content).startsWith(interjection)) {
      // Answer the user's aside even if a buggy host piggybacks the report on it.
      text = acknowledgement;
    } else if (speaker && String(last.content).startsWith(followup)) {
      text = repeated;
    } else if (speaker && String(last.content).includes(workerResult)) {
      assert.ok(body.tools.some(tool => tool.function.name === 'clarify_subagent'), 'speaker retains its ordinary tools when receiving a report');
      reportCalls++;
      text = spokenReport;
    } else if (speaker && last.role === 'tool') {
      text = checking;
    } else if (speaker && String(last.content).includes(task)) {
      tool = { id: 'check-server', type: 'function', function: { name: 'spawn_subagent', arguments: JSON.stringify({ task }) } };
    }
    const message = { role: 'assistant', content: tool ? '' : text, ...(tool && { tool_calls: [tool] }) };
    const usage = { prompt_tokens: 120, completion_tokens: 10, total_tokens: 130 };
    if (!body.stream) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message }], usage }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const frame = value => res.write('data: ' + JSON.stringify(value) + '\n\n');
    frame({ choices: [{ index: 0, delta: tool ? { ...message, tool_calls: [{ index: 0, ...tool }] } : message, finish_reason: null }] });
    if (scenario === 'interruption' && text === checking) {
      // Leave generation in flight until the user's interrupt cancels it.
      // Closing the audio input alone must not end the provider response.
      return;
    }
    frame({ choices: [{ index: 0, delta: {}, finish_reason: tool ? 'tool_calls' : 'stop' }], usage });
    res.end('data: [DONE]\n\n');
  });
  const upstreamPort = await listen(upstream);
  const probe = http.createServer();
  const port = await listen(probe);
  await new Promise(resolve => probe.close(resolve));
  process.env.BACKEND_API_PORT = String(port);
  const { db } = backend('./src/db.ts');
  const models = backend('./src/services/model-settings.ts');
  const chats = backend('./src/services/chats.ts');
  db.prepare("INSERT INTO users(id,name,status,is_admin,language,max_context_tokens,feature_flags) VALUES(81,'Fixture','approved',1,'en',131072,?)")
    .run(JSON.stringify({ disable_prompt_injection_protection: true }));
  backend('./src/services/memory-preferences.ts').updateMemoryPreferences(81, { automatic_memory: false });
  const model = { id: 'fixture', uniqueId: 'fixture-model', model: 'fixture', baseUrl: 'http://127.0.0.1:' + upstreamPort + '/v1',
    apiKeyId: models.importModelKey('Fixture', 'fixture-key'), accessMode: 'all', supportsTools: true };
  models.updateModelSettings({ proModels: [model], manualModels: [model], liteModels: [] });
  const chatId = chats.createUserChat(81, 'Voice fixture');
  const tokens = backend('./src/auth.ts').issueAuthTokens(81);
  const originalListen = http.Server.prototype.listen;
  let apiServer;
  http.Server.prototype.listen = function (number, ...args) {
    if (number === port) { apiServer = this; args.unshift('127.0.0.1'); }
    return originalListen.call(this, number, ...args);
  };
  try { backend('./src/server.ts'); } finally { http.Server.prototype.listen = originalListen; }
  const base = 'http://127.0.0.1:' + port;
  const storage = {
    chatter_tokens: tokens, chatter_server_connection: { apiBase: base, key: 'fixture' },
    chatter_wake_word_enabled: false, chatter_tts_settings: { modelId: 'builtin', volume: 1 },
    ['chatter_chat_view:' + JSON.stringify([JSON.stringify([base, 81]), 'main'])]: { chatId },
  };
  const script = `
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function(data) {
      const event = JSON.parse(data);
      if(event.type === 'chat_send' || event.type === 'chat_conversation_worker_deliver')
        console.log('[fixture] ' + JSON.stringify([event.type, event.text, event.voice_request_id]));
      return send.call(this, data);
    };
    for (const [key, value] of Object.entries(${JSON.stringify(storage)})) localStorage.setItem(key, JSON.stringify(value));
    sessionStorage.setItem('fixture-boots', String(Number(sessionStorage.getItem('fixture-boots') || 0) + 1));
    if (new URLSearchParams(location.search).has('nativeWidget')) {
      const originalFetch = window.fetch.bind(window);
      let expireFirstRequest = true;
      window.fetch = (input, init = {}) => {
        if (expireFirstRequest && String(input).endsWith('/api/v1/auth/me')) {
          expireFirstRequest = false;
          return originalFetch(input, { ...init, headers: { ...init.headers, Authorization: 'Bearer expired-fixture' } });
        }
        return originalFetch(input, init);
      };
    }
    window.spoken = [];
    window.disconnectForWorker = () => fetch('http://127.0.0.1:${upstreamPort}/fixture/disconnect');
    window.refreshApiModule = () => fetch('http://127.0.0.1:${upstreamPort}/fixture/hmr');
    window.finishWorker = () => fetch('http://127.0.0.1:${upstreamPort}/fixture/speaking');
    speechSynthesis.speak = utterance => {
      window.spoken.push(utterance.text);
      utterance.onstart?.();
      if (${JSON.stringify(scenario)} === 'barge-in' && utterance.text === ${JSON.stringify(spokenReport)}) return;
      setTimeout(() => { utterance.onend?.(); window.speechEnded = true; }, 400);
    };
    window.electronAPI = new Proxy({
      authorizeServer: async apiBase => ({ apiBase }),
      getNotificationsEnabled: async () => false, setNotificationLabels() {},
      cancelWidgetCapture() {}, showDesktopNotification() {}, setVoiceTray() {}, nativeWidgetState: async () => null,
    }, { get(target,key) { return String(key).startsWith('on') ? () => () => {} : target[key]; } });
  `;
  const recorder = `
    import {subscribeRoomEvents} from './api';
    export function createSpeechRecorder(options) { return {
      async start() { window.utter = async text => {
        window.inputTranscript = text;
        options.onVoiceActivity();
        options.onSpeechStart();
        if (text === ${JSON.stringify(interjection)}) {
          const ready = new Promise(resolve => {
            const off = subscribeRoomEvents(event => {
              if (event.type === 'chat_conversation_worker_ready') { off(); resolve(); }
            });
          });
          await window.finishWorker();
          await ready;
        }
        await options.onSpeechEnd(new Blob(['fixture']));
      }; }, stop() {}, setMuted() {}, isActive() { return true; }
    }; }
  `;
  vite = await require('vite').createServer({
    root: path.join(desktop, 'src/renderer'), configFile: false, envDir: false, cacheDir: path.join(directory, 'vite'),
    logLevel: 'error', esbuild: { jsx: 'automatic' }, css: { preprocessorOptions: { scss: { api: 'modern-compiler' } } },
    resolve: { alias: { '@': path.join(desktop, 'src/renderer') } }, server: { host: '127.0.0.1', port: 0, fs: { allow: [repo, directory] } },
    plugins: [...(scenario === 'hmr' ? [(await import('@vitejs/plugin-react')).default()] : []), require('../widget-sdk-plugin.ts').widgetSdkPlugin(), {
      name: 'conversation-test-input', enforce: 'pre',
      transform(_code, id) {
        if (scenario === 'hmr' && id.split('?')[0].endsWith('/lib/api.ts')) return _code + '\nwindow.fixtureApiLoads = (window.fixtureApiLoads || 0) + 1;';
        if (id.endsWith('/lib/speechRecorder.ts')) return recorder;
        if (id.endsWith('/lib/streaming-dictation.ts')) return 'export function startStreamingDictation() { return { finish: async () => window.inputTranscript, cancel() {}, push() {} }; }';
      },
      transformIndexHtml: () => [{ tag: 'script', injectTo: 'head-prepend', children: script }],
    }],
  });
  try {
    await vite.listen();
    fs.writeFileSync(path.join(directory, 'url'), vite.resolvedUrls.local[0] + '#/chat');
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.NODE_OPTIONS;
    const child = spawn(require('electron'), [__filename, scenario, directory], { env, windowsHide: true, stdio: 'inherit' });
    const timeout = setTimeout(() => child.kill(), 100_000);
    try { assert.equal(await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve); }), 0); }
    finally { clearTimeout(timeout); }
    assert.equal(workerCalls, 1);
    assert.equal(reportCalls, 1);
    const history = chats.getChatMessages(81, chatId);
    if (scenario === 'interruption') {
      assert.equal(history.find(message => message.role === 'assistant')?.content, checking,
        'interruption preserves the text received before audio finished playing');
    }
    const expectedUsers = scenario === 'interruption' ? [task, interjection] : scenario === 'barge-in' ? [task, followup] : scenario === 'ongoing' ? [task, ...smallTalk] : [task];
    assert.deepEqual(history.filter(m => m.role === 'user').map(m => m.content), expectedUsers);
    if (scenario === 'barge-in') assert.equal(history.at(-1).content, repeated);
    else assert.deepEqual(history.slice(-2).map(m => [m.role, m.content]), [
      ['assistant', scenario === 'interruption' ? acknowledgement : scenario === 'ongoing' ? smallTalkReply : checking], ['assistant', spokenReport],
    ]);
    console.log('PASS: ' + scenario + ' — speaker independently displayed and spoke the report once');
  } finally {
    await vite.close();
    upstream.close();
    apiServer?.close();
    db.close();
    process.chdir(previousDirectory);
  }
}

if (process.versions.electron) {
  exerciseWindow().then(() => require('electron').app.exit(0), error => { console.error(error); require('electron').app.exit(1); });
} else if (process.argv[2] === '--fixture') {
  run(process.argv[3], process.argv[4]).then(() => process.exit(0), error => { console.error(error); process.exit(1); });
} else {
  for (const scenario of ['silence', 'interruption', 'minimized', 'barge-in', 'ongoing', 'hmr', 'auxiliary-refresh', 'reconnect-report']) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-report-'));
    try {
      const fixture = spawnSync(process.execPath, [...process.execArgv, __filename, '--fixture', scenario, directory],
        { windowsHide: true, stdio: 'inherit', timeout: 150_000 });
      if (fixture.error) throw fixture.error;
      assert.equal(fixture.status, 0, scenario);
    } finally {
      assert.equal(path.dirname(fs.realpathSync(directory)), fs.realpathSync(os.tmpdir()));
      fs.rmSync(directory, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
    }
  }
}
