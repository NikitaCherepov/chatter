import { nativeImage, Tray, type Rectangle } from 'electron';
import { createHash } from 'node:crypto';

/** Small opaque tiles with a transparent gutter stay legible on both taskbar themes. */
function widgetTrayIcon(projectId: string) {
  const palette = [[60, 133, 202], [93, 137, 82], [160, 105, 170], [186, 123, 67], [64, 148, 147]];
  const [red, green, blue] = palette[createHash('sha256').update(projectId).digest()[0] % palette.length];
  const width = 32;
  const bitmap = Buffer.alloc(width * width * 4);
  for (let y = 2; y < 30; y++) {
    for (let x = 2; x < 30; x++) {
      const dx = (x - 2) % 16, dy = (y - 2) % 16;
      if (dx > 11 || dy > 11 || ((dx === 0 || dx === 11) && (dy === 0 || dy === 11))) continue;
      const edge = dx === 0 || dy === 0 || dx === 11 || dy === 11;
      const offset = (y * width + x) * 4;
      bitmap[offset] = edge ? 240 : blue;
      bitmap[offset + 1] = edge ? 240 : green;
      bitmap[offset + 2] = edge ? 240 : red;
      bitmap[offset + 3] = 255;
    }
  }
  return nativeImage.createFromBitmap(bitmap, { width, height: width });
}

export function createWidgetTrayIcon(id: string, projectId: string, open: (bounds: Rectangle, id: string) => void) {
  const icon = new Tray(widgetTrayIcon(projectId), id);
  icon.on('click', (_event, bounds) => open(bounds, id));
  return icon;
}
