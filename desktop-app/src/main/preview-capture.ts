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
