import type { ScreenDisplay, ScreenState } from '../../main/effect-desktop';
import { WorldObjects } from './world-objects';
import type { DesktopInput } from './native-effect-interaction';

export type DesktopClient = {
  readonly controllerToken: string;
  setScreens(state?: ScreenState): void;
};
export type DesktopSurface = { display: ScreenDisplay; host: HTMLElement };

// A workspace owns the session. A client only owns its content inside a surface.
export class DesktopRuntime {
  readonly objects = new WorldObjects();
  readonly input: DesktopInput = {};
  private clients = new Map<DesktopClient, boolean>();
  private listeners = new Set<() => void>();
  private surfaces: DesktopSurface[] = [];
  private signature = '[]';
  private token = '';
  private unsubscribe?: () => void;
  private state?: ScreenState;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  snapshot = () => this.surfaces;

  connect(client: DesktopClient, desktop: boolean) {
    const api = window.electronAPI;
    if (!api?.effectScreenSession) return;
    if (!this.clients.size) {
      this.token = crypto.randomUUID();
      this.unsubscribe = api.onEffectScreens(this.receive);
    }
    this.clients.set(client, desktop);
    this.sync();
    if (this.state) client.setScreens(this.project(this.state, desktop));
    return () => {
      this.clients.delete(client);
      client.setScreens();
      this.sync();
    };
  }

  private sync() {
    const api = window.electronAPI;
    if (!this.clients.size) {
      this.unsubscribe?.();
      this.unsubscribe = undefined;
      this.state = undefined;
      this.input.windows = undefined;
      this.updateDisplays([]);
      void api.effectScreenSession(this.token, 'stop');
      this.token = '';
      return;
    }
    const controllers: string[] = [];
    for (const [client, desktop] of this.clients) if (desktop) controllers.push(client.controllerToken);
    if (!controllers.length && this.state?.desktop) {
      this.state = this.project(this.state, false);
      this.input.windows = this.state.windows;
      this.updateDisplays([]);
    }
    void api.effectScreenSession(this.token, controllers.length ? 'desktop' : 'workspace', controllers);
  }

  private project(state: ScreenState, desktop: boolean): ScreenState {
    if (desktop || !state.desktop) return state;
    // A neighbouring desktop client must not expand an in-app client's access.
    const windows = state.windows.filter(w => w.kind === 'main' || w.kind === 'chat').map(w => ({ ...w, z: 0 }));
    return { ...state, desktop: false, tracking: false, windows, widgets: {} };
  }

  private receive = (state: ScreenState) => {
    if (!this.token || state.token !== this.token) return;
    // A final desktop frame can arrive after the last desktop client detached.
    if (state.desktop && ![...this.clients.values()].includes(true)) return;
    this.state = state;
    this.input.windows = state.windows;
    this.input.checkHover?.();
    for (const [client, desktop] of this.clients) client.setScreens(this.project(state, desktop));
    this.updateDisplays(state.desktop ? state.displays : []);
  };

  openSurface(kind: 'effect' | 'widget', display: ScreenDisplay) {
    if (!this.token) return;
    const name = 'chatter-' + kind + '-display-' + this.token + '-' + display.id;
    const child = window.open('about:blank', name, 'popup');
    if (!child) return;
    child.name = name;
    child.document.body.style.cssText = 'background:transparent;margin:0;height:100vh;overflow:hidden';
    return child;
  }

  updateWidgets(child: Window, items: import('../../main/widget-native-tools-types').DesktopWidgetRect[]) {
    return window.electronAPI.desktopWidgetRects(this.token, child.name, items);
  }

  private updateDisplays(displays: ScreenDisplay[]) {
    const signature = JSON.stringify(displays);
    if (signature === this.signature) return;
    this.signature = signature;
    const previous = new Map(this.surfaces.map(s => [s.display.id, s.host]));
    const next: DesktopSurface[] = [];
    for (const display of displays) {
      let host = previous.get(display.id);
      if (!host || host.ownerDocument.defaultView?.closed) {
        const child = this.openSurface('effect', display);
        if (!child) continue;
        host = child.document.body;
      }
      previous.delete(display.id);
      next.push({ display, host });
    }
    for (const host of previous.values()) {
      const child = host.ownerDocument.defaultView;
      if (child && !child.closed) child.close();
    }
    this.surfaces = next;
    this.listeners.forEach(listener => listener());
  }
}
