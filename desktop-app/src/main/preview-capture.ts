import type { WebContents } from 'electron';

/** Hidden Windows views may return an empty first compositor frame. Capture the whole surface. */
export async function capturePreviewFrame(contents: WebContents, current = () => true) {
  const until = Date.now() + 4000;
  while (current() && !contents.isDestroyed()) {
    const image = await contents.capturePage(undefined, { stayHidden: true }).catch(error => {
      // Electron 45 can reject instead of returning an empty first frame.
      if (error.message === 'UnknownVizError') return null;
      throw error;
    });
    if (!current() || contents.isDestroyed()) return null;
    if (image && !image.isEmpty()) return image;
    if (Date.now() >= until) return null;
    await new Promise(resolve => setTimeout(resolve, 80));
  }
  return null;
}

/** Only the grid goes to vision. Older servers must never receive extra base64 fields. */
export async function capturePreviewFrames(contents: WebContents, viewport: { width: number; height: number },
  frames: { count: number; duration_ms: number }, delay: number, current: () => boolean, includeOriginals = false) {
  const start = performance.now();
  const { count, duration_ms } = frames;
  const aspect = viewport.width / viewport.height;
  let columns = Math.min(count, Math.max(1, Math.round(Math.sqrt(count * 1.5 / aspect))));
  if (count % columns && count % (columns + 1) === 0) columns++;
  const rows = Math.ceil(count / columns);
  const scale = Math.min(1, Math.min(400, 1536 / columns - 4) / viewport.width,
    Math.min(300, 1280 / rows - 26) / viewport.height);
  const w = Math.max(1, Math.floor(viewport.width * scale)), h = Math.max(1, Math.floor(viewport.height * scale));
  const cell = Math.max(100, w + 4), width = columns * cell, height = rows * (h + 26);
  const times_ms: number[] = [], tiles: string[] = [];
  const originals: string[] = [];
  // Leave room for base64 expansion, the grid and DOM in the same WebSocket message.
  const frameBudget = 36 * 1024 * 1024 / count;
  for (let i = 0; i < count; i++) {
    // Schedule against the original input, so capture/resize time doesn't accumulate.
    const due = start + delay + i * duration_ms / (count - 1);
    await new Promise(resolve => setTimeout(resolve, Math.max(0, due - performance.now())));
    const image = await capturePreviewFrame(contents, current);
    if (!current()) throw Error('ui_cancelled');
    if (!image) throw Error('ui_capture_failed');
    times_ms.push(Math.round(performance.now() - start));
    tiles.push(image.resize({ width: w, height: h }).toPNG().toString('base64'));
    if (includeOriginals) {
      if (w === viewport.width && h === viewport.height) originals.push(tiles[i]);
      else {
        const full = image.resize({ width: viewport.width, height: viewport.height });
        const png = full.toPNG();
        const bytes = png.length <= frameBudget ? png : full.toJPEG(90);
        originals.push(bytes.length <= frameBudget ? bytes.toString('base64') : '');
      }
    }
  }
  // Use Chromium's own canvas in the isolated preview, as for gallery thumbnails.
  const screenshot_base64 = await contents.executeJavaScriptInIsolatedWorld(999, [{ code: `(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = ${width}; canvas.height = ${height};
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#101722'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 13px sans-serif';
    const tiles = ${JSON.stringify(tiles)}, times = ${JSON.stringify(times_ms)};
    for (let i = 0; i < tiles.length; i++) {
      const x = (i % ${columns}) * ${cell}, y = Math.floor(i / ${columns}) * ${h + 26};
      const png = Uint8Array.from(atob(tiles[i]), c => c.charCodeAt(0));
      const image = await createImageBitmap(new Blob([png], { type: 'image/png' }));
      ctx.drawImage(image, x + ${Math.floor((cell - w) / 2)}, y + 23);
      image.close();
      ctx.fillText((i + 1) + ' · ' + times[i] + ' ms', x + 5, y + 16);
    }
    return canvas.toDataURL('image/png').split(',')[1];
  })()` }]);
  return { preset: 'frames', width, height, columns, rows, times_ms, mime_type: 'image/png', screenshot_base64,
    ...(includeOriginals && { originals_base64: originals }) };
}

export async function captureSampleThumbnail(contents: WebContents, current: () => boolean) {
  if (!current()) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let expired = false;
  try {
    return await Promise.race([
      (async () => {
        // Hidden gallery windows can suspend requestAnimationFrame even with throttling disabled.
        // Resolve local assets and flush layout, then let capturePage request a compositor frame.
        await contents.executeJavaScriptInIsolatedWorld(999, [{ code: 'Promise.all([document.fonts.ready, ...Array.from(document.images, image => image.decode().catch(() => {}))]).then(() => document.documentElement.offsetWidth)' }]);
        if (expired || !current()) return null;
        const image = await capturePreviewFrame(contents, () => !expired && current());
        if (!image || expired || !current()) return null;
        // Chromium encodes the compositor frame in the existing isolated sample.
        const png = image.resize({ width: Math.min(640, image.getSize().width) }).toDataURL();
        const encoded = await contents.executeJavaScriptInIsolatedWorld(999, [{ code: `(async () => {
          const frame = new Image();
          frame.src = ${JSON.stringify(png)};
          await frame.decode();
          const canvas = document.createElement('canvas');
          canvas.width = frame.naturalWidth;
          canvas.height = frame.naturalHeight;
          canvas.getContext('2d').drawImage(frame, 0, 0);
          return canvas.toDataURL('image/webp', 0.82);
        })()` }]);
        const prefix = 'data:image/webp;base64,';
        return !expired && current() && typeof encoded === 'string' && encoded.startsWith(prefix)
          ? Buffer.from(encoded.slice(prefix.length), 'base64') : null;
      })(),
      new Promise<null>(resolve => { timer = setTimeout(() => { expired = true; resolve(null); }, 4000); }),
    ]);
  } finally { clearTimeout(timer); }
}
