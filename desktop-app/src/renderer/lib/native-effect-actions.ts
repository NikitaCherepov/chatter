import { createContext } from 'react';
import { parseAppearanceShellAction, type AppearanceShellAction } from '../../main/appearance-shell-types';
import { createWidgetNativeTools } from './widget-native-tools';

export const NativeEffectActions = createContext<{
  scope: string;
  handle: (action: AppearanceShellAction) => void;
} | null>(null);

// The untrusted layer can request navigation once per actual click, never
// arbitrary shell commands. Reuse the same target validation as native widgets.
export function effectNavigation(raw: unknown) {
  const action = parseAppearanceShellAction(raw);
  if (action?.type === 'openSettings' || action?.type === 'openLibrary' || action?.type === 'openConversation') return action;
  return null;
}

export function connectEffectTools(port: MessagePort, scope: string) {
  const token = 'effect:' + crypto.randomUUID();
  const api = window.electronAPI;
  const bridge = createWidgetNativeTools(token, (channel, value) => {
    if (channel === 'appearance-shell:custom-tool-call' || channel === 'appearance-shell:custom-tool-cancel')
      port.postMessage({ toolCall: value });
  });
  void api.setEffectTools(token, scope).catch(error => console.warn('Effect tools unavailable', error));
  return {
    register: (value: unknown) => bridge.send('appearance-shell:custom-tools', value),
    complete: (value: unknown) => bridge.send('appearance-shell:custom-tool-result', value),
    dispose() {
      bridge.dispose();
      void api.setEffectTools(token, null).catch(() => {});
    },
  };
}
