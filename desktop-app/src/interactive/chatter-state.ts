import { useRef, useLayoutEffect, useCallback } from 'react';
import { useSyncExternalStoreWithSelector } from 'use-sync-external-store/with-selector';
import { replaceEqualDeep } from '@tanstack/react-query';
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
    const next = state.conversation ? state : { ...state, conversation: { viewId: 'main', chatId: state.activeChatId } };
    // IPC clones even unchanged records. Share them once across all selectors.
    // Keep a fresh root for legacy subscribers and media-ready events.
    const previousState = snapshot;
    const shared = replaceEqualDeep(previousState, next);
    snapshot = shared === previousState ? { ...shared } : shared;
    updateChatState(snapshot);
    if (!previousState || previousState.settings !== snapshot.settings) updateSettingsScope(snapshot.settings);
    for (const listener of listeners) listener.notify();
  }, options);
  subscribedOptions = options;
  previous?.();
}
function subscribe(notify: () => void, options: { current: ChatterStateOptions }) {
  const listener = { notify, options };
  listeners.add(listener);
  const usesCapabilities = () => options.current.navigation || options.current.confirmations || options.current.notifications;
  if (!unsubscribe || usesCapabilities()) updateSubscription();
  return () => {
    if (listeners.delete(listener) && (!listeners.size || usesCapabilities())) updateSubscription();
  };
}
// Selectors return a value or a flat record of values from the immutable snapshot.
export function sameSelection<T>(a: T, b: T) {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object'
      || Object.getPrototypeOf(a) !== Object.prototype || Object.getPrototypeOf(b) !== Object.prototype) return false;
  const keys = Object.keys(a) as (keyof T)[];
  return keys.length === Object.keys(b).length &&
    keys.every(key => Object.prototype.hasOwnProperty.call(b, key) && Object.is(a[key], b[key]));
}

export function useChatterState<T>(options: ChatterStateOptions & { select: (state: AppearanceShellState) => T }): T | undefined;
export function useChatterState(options?: ChatterStateOptions): AppearanceShellState | undefined;
export function useChatterState<T>({
  select,
  navigation = false,
  confirmations = false,
  notifications = false,
}: ChatterStateOptions & { select?: (state: AppearanceShellState) => T } = {}) {
  const options = useRef({ navigation, confirmations, notifications });
  useLayoutEffect(() => {
    const previous = options.current;
    if (previous.navigation === navigation && previous.confirmations === confirmations && previous.notifications === notifications) return;
    options.current = { navigation, confirmations, notifications };
    updateSubscription();
  }, [navigation, confirmations, notifications]);
  const subscribeWithOptions = useCallback((notify: () => void) => subscribe(notify, options), []);
  return useSyncExternalStoreWithSelector(
    subscribeWithOptions, getChatterSnapshot, undefined,
    state => state && select ? select(state) : state,
    select ? sameSelection : Object.is,
  );
}

export const getChatterSnapshot = () => snapshot;
