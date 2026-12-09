import type { WebContents } from 'electron';

/** Hidden Windows views may return an empty first compositor frame. Capture the whole surface. */
export async function capturePreviewFrame(contents: WebContents, current = () => true) {
  const until = Date.now() + 4000;
  while (current() && !contents.isDestroyed()) {
    const image = await contents.capturePage(undefined, { stayHidden: true });
    if (!current() || contents.isDestroyed()) return null;
    if (!image.isEmpty()) return image;
    if (Date.now() >= until) return null;
    await new Promise(resolve => setTimeout(resolve, 80));
  }
  return null;
}
