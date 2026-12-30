import { DEFAULT_WIDGET_SIZE } from '../../main/widget-shape';
import { widgetPalette, widgetShellState } from './widget-shell-state';

// Capture only on an explicit upload. Sample mode uses disposable storage and simulated tools.
export async function widgetCover(scope: string, projectId: string, version: string, installedOnly: boolean, icon?: string) {
  if (icon) {
    try {
      const image = new Image();
      image.crossOrigin = 'anonymous';
      image.src = icon;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 216;
      const scale = 216 / Math.max(image.naturalWidth, image.naturalHeight);
      const w = image.naturalWidth * scale, h = image.naturalHeight * scale;
      canvas.getContext('2d')!.drawImage(image, (216 - w) / 2, (216 - h) / 2, w, h);
      return canvas.toDataURL('image/webp', 0.9);
    } catch { /* A missing or corrupt icon falls back to the sample capture. */ }
  }
  const id = crypto.randomUUID();
  const { width, height, shape, id: screenshots } = DEFAULT_WIDGET_SIZE;
  const state = widgetShellState(scope, { id, projectId, shape, placement: 'floating' }, { width, height }, widgetPalette());
  try {
    const { captures } = await window.electronAPI.localWidgets({
      action: 'capture', id, scope, projectId, installedOnly, version, screenshots, state, sample: true, waitMs: 200,
    });
    const image = new Image();
    image.src = 'data:image/png;base64,' + captures[0].screenshot_base64;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d')!.drawImage(image, 0, 0);
    return canvas.toDataURL('image/webp', 0.85);
  } catch (error) {
    // A missing thumbnail must not prevent a private backup.
    console.warn('Widget cover unavailable', error);
  }
}
