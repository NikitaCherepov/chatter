// The display is a portal into a separate wallpaper window. Keep the live
// element in place until its own compositor frame is ready. A late capture
// must never cover a resumed or replaced wallpaper.
export function holdWallpaperFrame(element: HTMLElement) {
  const doc = element.ownerDocument;
  const view = doc.defaultView!;
  const canvas = doc.createElement('canvas');
  const visibility = element.style.visibility;
  let released = false;
  async function capture() {
    if (released || !element.isConnected) return;
    const image = await window.electronAPI.wallpaperFrame(view.name);
    if (!image || released || !element.isConnected) return;
    const { width, height, pixels } = image;
    if (pixels.byteLength !== width * height * 4) return;
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return;
    // NativeImage on Windows uses premultiplied BGRA. Use the original
    // pixels at the monitor's resolution, without encoding a PNG in main.
    const data = context.createImageData(width, height);
    const rgba = data.data;
    for (let i = 0; i < pixels.length; i += 4) {
      const a = pixels[i + 3];
      const scale = a && a !== 255 ? 255 / a : 1;
      rgba[i] = pixels[i + 2] * scale;
      rgba[i + 1] = pixels[i + 1] * scale;
      rgba[i + 2] = pixels[i] * scale;
      rgba[i + 3] = a;
    }
    context.putImageData(data, 0, 0);
    canvas.dataset.wallpaperStill = '';
    Object.assign(canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none' });
    doc.body.append(canvas);
    element.style.visibility = 'hidden';
  }
  // load and the iframe's pause acknowledgement precede paint. Let the
  // wallpaper window present the new source before reading its compositor.
  let paint = view.requestAnimationFrame(() => {
    paint = view.requestAnimationFrame(() => {
      void capture().catch(() => { /* Leave the paused source visible. */ });
    });
  });
  return () => {
    released = true;
    view.cancelAnimationFrame(paint);
    if (canvas.parentNode) {
      element.style.visibility = visibility;
      canvas.remove();
      canvas.width = canvas.height = 0;
    }
  };
}
