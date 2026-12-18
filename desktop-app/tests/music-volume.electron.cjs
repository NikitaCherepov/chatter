const assert = require('node:assert/strict');
const { app, BrowserWindow } = require('electron');
require('tsx/cjs');
const { ChatterBrowser } = require('../src/main/browser.ts');

async function check() {
  await app.whenReady();
  const window = new BrowserWindow({ show: false, webPreferences: { partition: 'music-volume-test', sandbox: true, contextIsolation: true } });
  const browser = new ChatterBrowser(window, {
    homeUrl: 'https://music.youtube.com/', partition: 'music-volume-test', backgroundSize: { width: 1280, height: 900 },
  });
  try {
    const view = window.contentView.children[0];
    const wc = view.webContents;
    assert.deepEqual(view.getBounds(), { x: 0, y: 0, width: 1280, height: 900 });
    wc.session.protocol.handle('https', () => new Response('<div id="movie_player"><audio></audio></div>', {
      headers: { 'Content-Type': 'text/html' },
    }));
    await browser.control({action: 'open', url: 'https://music.youtube.com/'});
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
    browser.setVisible(true, { x: 0, y: 0, width: 600, height: 400 }, 'music-panel', window);
    browser.setVisible(false, undefined, 'music-panel');
    assert.equal(browser.getState().visible, false);
    assert.equal(await page('navigator.mediaSession.playbackState'), 'none');
    assert.equal((await command('get_state')).playback_state, 'playing');
    assert.equal((await command('play')).already, true);
    assert.equal((await command('pause')).playback_state, 'paused');
    assert.equal(await page('ad.paused'), true);
    assert.equal((await command('play')).playback_state, 'playing');
    browser.setVisible(true, { x: 0, y: 0, width: 600, height: 400 }, 'music-panel', window);
    assert.equal(await page('ad.paused'), false);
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
    browser.setVisible(false, undefined, 'music-panel');
    await page(`document.body.innerHTML = '<div class="ytp-error-content-wrap" hidden>Old error</div><ytmusic-confirm-dialog-renderer>Continue listening?</ytmusic-confirm-dialog-renderer>'`);
    assert.deepEqual((await command('get_state')).playback_issue, {
      kind: 'confirmation_dialog', message: 'Continue listening?',
    });
    await page("document.querySelector('.ytp-error-content-wrap').hidden = false");
    assert.deepEqual((await command('get_state')).playback_issue, { kind: 'player_error', message: 'Old error' });
    await page(`document.body.replaceChildren();
      const badAudio = document.body.appendChild(document.createElement('audio'));
      new Promise(resolve => {
        badAudio.onerror = () => resolve();
        badAudio.src = 'data:audio/wav;base64,YmFk';
      });`);
    assert.deepEqual((await command('get_state')).playback_issue, { kind: 'media_error', code: 4 });
    const crashed = new Promise(resolve => wc.once('render-process-gone', resolve));
    wc.forcefullyCrashRenderer();
    await crashed;
    await assert.rejects(command('get_state'), /youtube_music_renderer_crashed/);
    console.log('PASS: hidden music playback controls, volume, mute and active ad media in Electron');
  } finally { browser.destroy(); window.destroy(); }
}
check().then(() => app.exit(0), error => { console.error(error); app.exit(1); });
