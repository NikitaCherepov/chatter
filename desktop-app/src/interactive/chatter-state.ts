import { useRef, useLayoutEffect, useCallback, useSyncExternalStore } from 'react';
import type { AppearanceShellState } from '../main/appearance-shell-types';
import { updateSettingsScope } from './settings-sdk';
import { updateChatState } from './chat-store';
export type ChatterStateOptions = { navigation?: boolean; confirmations?: boolean; notifications?: boolean };
let snapshot: AppearanceShellState | undefined, unsubscribe: (() => void) | undefined;
let subscribedOptions: ChatterStateOptions | undefined;
const listeners = new Set<{ notify: () => void; options: { current: ChatterStateOptions } }>();
function updateSubscription() {
  if (!listeners.size) {
    const previous = unsubscribe;
    unsubscribe = undefined;
    subscribedOptions = undefined;
    previous?.();
    return;
  }
  const options = {
    navigation: [...listeners].some((item) => item.options.current.navigation),
    confirmations: [...listeners].some((item) => item.options.current.confirmations),
    notifications: [...listeners].some((item) => item.options.current.notifications),
  };
  if (
    unsubscribe &&
    subscribedOptions?.navigation === options.navigation &&
    subscribedOptions.confirmations === options.confirmations && subscribedOptions.notifications === options.notifications
  )
    return;
  const bridge = (window as any).chatter;
  if (!bridge) return;
  const previous = unsubscribe;
  // Register the replacement first: unchanged capabilities must not briefly turn off.
  unsubscribe = bridge.subscribe((state: AppearanceShellState) => {
    snapshot = state.conversation?state:{...state,conversation:{viewId:'main',chatId:state.activeChatId}};
    updateChatState(snapshot);
    updateSettingsScope(state.settings);
    for (const listener of listeners) listener.notify();
  }, options);
  subscribedOptions = options;
  previous?.();
}
function subscribe(notify: () => void, options: { current: ChatterStateOptions }) {
  const listener = { notify, options };
  listeners.add(listener);
  updateSubscription();
  return () => {
    if (listeners.delete(listener)) updateSubscription();
  };
}
export function useChatterState({
  navigation = false,
  confirmations = false,
  notifications = false,
}: ChatterStateOptions = {}) {
  const options = useRef({ navigation, confirmations, notifications });
  useLayoutEffect(() => {
    options.current = { navigation, confirmations, notifications };
    updateSubscription();
  }, [navigation, confirmations, notifications]);
  const subscribeWithOptions = useCallback((notify: () => void) => subscribe(notify, options), []);
  return useSyncExternalStore(subscribeWithOptions, () => snapshot);
}

export const getChatterSnapshot = () => snapshot;
