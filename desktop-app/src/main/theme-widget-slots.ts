import { randomUUID } from 'node:crypto';
import { View, WebContentsView, type WebContents, type WindowOpenHandlerResponse } from 'electron';
import type { SurfacePlacement } from './tool-surfaces-types';

export type WidgetSlotEvent = { id: string; frame: string; open: boolean };
type Slot = { frame: string; clip: View; view?: WebContentsView; placement: SurfacePlacement; factor: number };

// The theme can request geometry only. The trusted parent supplies the existing DOM
// host through an empty same-origin child, just as it does for detached chat panes.
export class ThemeWidgetSlots {
  private slots = new Map<string, Slot>();
  constructor(private owner: WebContents, private parent: View) {}

  place(placement: SurfacePlacement, factor: number) {
    const { id } = placement;
    let slot = this.slots.get(id);
    if (!slot) {
      if (!placement.visible || this.owner.isDestroyed()) return;
      const frame = 'chatter-widget-' + randomUUID();
      slot = { frame, clip: new View(), placement, factor };
      slot.clip.setVisible(false);
      this.slots.set(id, slot);
      this.owner.send('widgets:theme-slot', { id, frame, open: true } satisfies WidgetSlotEvent);
      return;
    }
    slot.placement = placement;
    slot.factor = factor;
    this.layout(slot);
  }

  open(frame: string): WindowOpenHandlerResponse | undefined {
    const slot = [...this.slots.values()].find(item => item.frame === frame);
    if (!slot || slot.view) return;
    return {
      action: 'allow',
      createWindow: options => {
        // Adopt Chromium's pending WebContents so window.open returns its actual WindowProxy.
        const view = new WebContentsView(options);
        slot.view = view;
        view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        view.webContents.on('will-navigate', event => event.preventDefault());
        view.webContents.on('before-input-event', (event, input) => {
          if (input.key === 'F5' || ((input.control || input.meta) && input.key.toLowerCase() === 'r'))
            event.preventDefault();
        });
        slot.clip.addChildView(view);
        this.parent.addChildView(slot.clip);
        this.layout(slot);
        return view.webContents;
      },
    };
  }

  private layout({ placement, clip, view, factor }: Slot) {
    if (!view || view.webContents.isDestroyed()) return;
    const { bounds: b, clip: c } = placement;
    const visible = placement.visible && c.width > 0 && c.height > 0;
    if (visible) {
      clip.setBounds({ x: Math.round(c.x), y: Math.round(c.y), width: Math.round(c.width), height: Math.round(c.height) });
      view.setBounds({
        x: Math.round(b.x - c.x), y: Math.round(b.y - c.y),
        width: Math.max(1, Math.round(b.width)), height: Math.max(1, Math.round(b.height)),
      });
      if (view.webContents.getZoomFactor() !== factor) view.webContents.setZoomFactor(factor);
    }
    clip.setVisible(visible);
  }

  release(id?: string) {
    for (const [key, slot] of this.slots) {
      if (id !== undefined && key !== id) continue;
      this.slots.delete(key);
      if (!this.owner.isDestroyed())
        this.owner.send('widgets:theme-slot', { id: key, frame: slot.frame, open: false } satisfies WidgetSlotEvent);
      if (slot.view) {
        this.parent.removeChildView(slot.clip);
        if (!slot.view.webContents.isDestroyed()) slot.view.webContents.close({ waitForBeforeUnload: false });
      }
    }
  }
}
