import { createContext } from 'react';
import { parseAppearanceShellAction, type AppearanceShellAction, type AppearanceShellState } from '../../main/appearance-shell-types';
import type { ThemeInspection } from '../../main/theme-inspection-preload';
import { createWidgetNativeTools } from './widget-native-tools';

export function createEffectActions(scope: string, handle: (action: AppearanceShellAction) => void, initial: AppearanceShellState,
  closeSettings: () => void, inspection?: ThemeInspection) {
  const listeners = new Set<() => void>();
  let state = initial;
  return {
    scope, handle, closeSettings, inspection,
    current: () => state,
    update(next: AppearanceShellState) {
      state = next;
      listeners.forEach(fn => fn());
    },
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

export type EffectActions = ReturnType<typeof createEffectActions>;
export const NativeEffectActions = createContext<EffectActions | null>(null);

// The untrusted layer can request navigation once per actual click, never
// arbitrary shell commands. Reuse the same target validation as native widgets.
export function effectNavigation(raw: unknown) {
  const action = parseAppearanceShellAction(raw);
  if (action?.type === 'openSettings' || action?.type === 'openLibrary' || action?.type === 'openConversation') return action;
  return null;
}

export function connectEffectTools(port: MessagePort, scope: string, token: string, instanceId?: string,
  setPeer?: (peer: string) => void) {
  const api = window.electronAPI;
  const bridge = createWidgetNativeTools(token, (channel, value) => {
    if (channel === 'appearance-shell:channel') port.postMessage({ sdk: 'channel', value });
    else if (channel === 'appearance-shell:custom-tool-call' || channel === 'appearance-shell:custom-tool-cancel')
      port.postMessage({ toolCall: value });
  });
  void api.setEffectTools(token, scope, instanceId).then(peer => {
    if (peer) setPeer?.(peer);
  }).catch(error => console.warn('Effect tools unavailable', error));
  return {
    channel: (value: unknown) => bridge.send('appearance-shell:channel', value),
    register: (value: unknown) => bridge.send('appearance-shell:custom-tools', value),
    complete: (value: unknown) => bridge.send('appearance-shell:custom-tool-result', value),
    dispose() {
      bridge.dispose();
      void api.setEffectTools(token, null).catch(() => {});
    },
  };
}
