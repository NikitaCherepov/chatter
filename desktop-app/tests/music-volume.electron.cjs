const assert = require('node:assert/strict');
const { app, BrowserWindow } = require('electron');
require('tsx/cjs');
const { ChatterBrowser } = require('../src/main/browser.ts');

async function check() {
  await app.whenReady();
  const window = new BrowserWindow({ show: false, webPreferences: { partition: 'music-volume-test', sandbox: true, contextIsolation: true } });
  try {
    const wc = window.webContents;
    wc.session.protocol.handle('https', () => new Response('<div id="movie_player"><audio></audio></div>', {
      headers: { 'Content-Type': 'text/html' },
    }));
    await window.loadURL('https://music.youtube.com/');
    const browser = Object.assign(Object.create(ChatterBrowser.prototype), { view: window });
    const command = (music_action, volume) => browser.control({ action: 'youtube_music', music_action, volume });
    const page = script => wc.executeJavaScript(script, true);
    await page(`
      const player = document.querySelector('#movie_player'), track = player.querySelector('audio');
      track.volume = 0.27;
      window.slider = 27;
      player.setVolume = percent => { window.slider = percent; track.volume = percent / 100; };
      player.mute = () => { track.muted = true; };
      player.unMute = () => { track.muted = false; };
      void 0;
    `);
    assert.equal((await command('get_state')).volume_percent, 27);
    assert.equal(await browser.executeInBrowserWorld("typeof document.querySelector('#movie_player').setVolume"), 'undefined');
    assert.equal((await command('set_volume', 5)).volume_percent, 5);
    assert.equal(await page('window.slider'), 5);
    assert.equal((await command('mute')).muted, true);
    assert.equal((await command('unmute')).muted, false);

    // Both elements exist during the preroll. The site still targets the paused track.
    await page(`
      const ad = document.createElement('video');
      player.after(ad);
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      ad.srcObject = canvas.captureStream();
      ctx.fillRect(0, 0, 2, 2);
      ad.volume = 0.43;
      ad.play();
    `);
    assert.equal((await command('get_state')).volume_percent, 43);
    assert.equal((await command('set_volume', 12)).volume_percent, 12);
    assert.equal(await page('ad.volume'), 0.12);
    await page('delete player.setVolume; delete player.mute; delete player.unMute;');
    assert.equal((await command('mute')).muted, true);
    assert.equal((await command('unmute')).muted, false);
    assert.equal((await command('set_volume', 0)).volume_percent, 0);
    await command('mute');
    const restored = await command('set_volume', 5);
    assert.equal(restored.muted, false);
    assert.equal(restored.volume_percent, 5);
    await page("ad.addEventListener('volumechange', () => { if (ad.volume !== 0.05) ad.volume = 0.05; });");
    await assert.rejects(command('set_volume', 25), /youtube_music_volume_not_applied/);
    await assert.rejects(command('set_volume', 110), /youtube_music_volume_out_of_range/);
    await page('document.body.replaceChildren()');
    await assert.rejects(command('mute'), /youtube_music_control_unavailable/);
    console.log('PASS: music volume, mute and active ad media in real isolated Electron worlds');
  } finally { window.destroy(); }
}
check().then(() => app.exit(0), error => { console.error(error); app.exit(1); });
