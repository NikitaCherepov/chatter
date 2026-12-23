import { DEFAULT_WIDGET_SIZE } from '../../main/widget-shape';
import { widgetPalette, widgetShellState } from './widget-shell-state';

// Capture only on an explicit upload. Sample mode uses disposable storage and simulated tools.
export async function widgetCover(scope: string, projectId: string, version: string, installedOnly: boolean) {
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
