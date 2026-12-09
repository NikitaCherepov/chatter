// Run via appearance-packages.test.mts with CHATTER_PACKAGES_ELECTRON=1, after building interactive/main.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, protocol } = require('electron');
const { InteractivePreviews } = require('../dist/main/interactive-preview.js');
const { AppearancePackages } = require('../dist/main/appearance-packages.js');
const { INTERACTIVE_SCHEME } = require('../dist/main/interactive-document.js');
const { project, bundle, directory, runtime } = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
app.setPath('userData', path.join(directory, 'electron-profile'));
protocol.registerSchemesAsPrivileged([{ scheme: INTERACTIVE_SCHEME, privileges: { standard: true, secure: true } }]);
let manager, host;
const timeout = setTimeout(() => { console.error('Package render timed out'); app.exit(1); }, 30_000);
app.whenReady().then(async () => {
  const preparation = new AppearancePackages(path.join(directory, 'electron-cache'), '', async () => runtime);
  await preparation.setDownloadsAllowed(true);
  const electronBundle = await preparation.prepare(project);
  assert.ok(electronBundle.code, 'the real Electron main process also builds packages');
  host = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  await host.loadURL('data:text/html,Isolated package fixture');
  manager = new InteractivePreviews();
  const id = manager.create(host.webContents, { language: 'tsx', source: '', dark: false, errorLabel: 'Render failed', bridge: 'appearance-chat-list-v1', project }, bundle);
  const contents = host.contentView.children.at(-1).children[0].webContents;
  const errors = [];
  contents.on('console-message', (_event, level, message) => { if (level >= 3) errors.push(message); });
  manager.updateAppearanceState(host.webContents, id, { chats: [], folders: [], sections: [], messages: [], view: 'home', activeChatId: null, locale: 'en', labels: {}, dark: false });
  let actual;
  for (let attempt = 0; attempt < 150; attempt++) {
    actual = await contents.executeJavaScript('({text:document.querySelector("b")?.textContent, cls:document.querySelector("b")?.className, globals:[typeof require,typeof process,typeof electronAPI]})');
    if (actual.text === 'Packages work') break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.equal(actual.text, 'Packages work', errors.join('\n'));
  assert.equal(actual.cls, 'ready shared', 'the real isolated renderer shares React with the npm package');
  assert.deepEqual(actual.globals, ['undefined', 'undefined', 'undefined']);
  assert.deepEqual(errors, []);
  console.log('PASS isolated Electron React render with actual prepared npm libraries and host React singleton');
}).then(() => app.exit(0)).catch(error => { console.error(error); app.exit(1); }).finally(() => {
  clearTimeout(timeout); manager?.destroy(); if (host && !host.isDestroyed()) host.destroy();
});
