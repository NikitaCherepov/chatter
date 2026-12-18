import { useEffect, useMemo, useState, useSyncExternalStore, type SetStateAction } from 'react';
export type DesktopChatAtom<T> = {
  read: () => T;
  subscribe: (notify: () => void) => () => void;
  set: (next: SetStateAction<T>) => void;
};

// A field can share a draft with its submit action without subscribing the whole page.
export function createChatAtom<T>(value: T, isActive = () => true, cleanup?: (value: T) => void) {
  let retired = false;
  const listeners = new Set<() => void>();
  return {
    read: () => value,
    subscribe: (notify: () => void) => {
      listeners.add(notify);
      return () => { listeners.delete(notify); };
    },
    set: (next: SetStateAction<T>) => {
      if (retired || !isActive()) return;
      const result = typeof next === 'function' ? (next as (previous: T) => T)(value) : next;
      if (Object.is(result, value)) return;
      value = result;
      for (const notify of listeners) notify();
    },
    dispose: () => {
      if (retired) return;
      retired = true;
      cleanup?.(value);
      listeners.clear();
    },
  };
}

export function useChatDraft(initial = ''): DesktopChatAtom<string> {
  const [draft] = useState(() => createChatAtom(initial));
  return draft;
}

export type DesktopChatViewState = { viewId: string; chatId: number | null; initialized: boolean };
const mountedViews = new Set<DesktopChatView>();
let focusedView: DesktopChatView | undefined;
/** Navigation belongs to a desktop view, never to the user's Telegram selection. */
export class DesktopChatView {
  private state: DesktopChatViewState;
  private listeners = new Set<() => void>();
  private disposed = false;
  private values = new Map<
    string,
    { atom: unknown; dispose: () => void; chatId?: number | null; retain?: boolean }
  >();
  activate = () => {
    this.disposed = false;
    mountedViews.add(this);
    if (!focusedView) focusedView = this;
  };
  focus = () => {
    if (!this.disposed && mountedViews.has(this)) focusedView = this;
  };
  isFocused = () => !this.disposed && focusedView === this;
  isWorkspaceFocused = () => this.isFocused() || (!this.disposed && focusedView?.owner === this);
  value<T>(
    key: string,
    initial: () => T,
    cleanup?: (value: T) => void,
    options: { chatId?: number | null; retain?: boolean } = {},
  ) {
    if (!this.values.has(key)) {
      const atom = createChatAtom(initial(), () => !this.disposed, cleanup);
      this.values.set(key, { atom, ...options, dispose: atom.dispose });
    }
    return this.values.get(key)!.atom as DesktopChatAtom<T>;
  }
  constructor(
    readonly scope: string,
    readonly viewId: string,
    private storage?: Pick<Storage, 'getItem' | 'setItem'>,
    initialChatId?: number,
    readonly owner?: DesktopChatView,
  ) {
    let chatId: number | null = null,
      initialized = false;
    try {
      const raw = JSON.parse(storage?.getItem(this.key) ?? 'null');
      if (
        raw &&
        'chatId' in raw &&
        (raw.chatId === null || (Number.isSafeInteger(raw.chatId) && raw.chatId > 0))
      ) {
        chatId = raw.chatId;
        initialized = true;
      }
    } catch {}
    this.state = initialChatId === undefined ? { viewId, chatId, initialized }
      : { viewId, chatId: initialChatId, initialized: true };
  }
  private get key() {
    return 'chatter_chat_view:' + JSON.stringify([this.scope, this.viewId]);
  }
  getSnapshot = () => this.state;
  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => {
      this.listeners.delete(notify);
    };
  };
  select = (chatId: number | null) => {
    if (this.disposed || (chatId !== null && (!Number.isSafeInteger(chatId) || chatId <= 0)))
      return false;
    if (this.state.initialized && this.state.chatId === chatId) return true;
    this.state = { ...this.state, chatId, initialized: true };
    // History and transient state already have the shared query cache/stream buffers. Keep only drafts here.
    for (const [key, value] of this.values)
      if (value.chatId !== undefined && value.chatId !== chatId && !value.retain) {
        value.dispose();
        this.values.delete(key);
      }
    try {
      this.storage?.setItem(this.key, JSON.stringify({ chatId }));
    } catch {}
    for (const notify of this.listeners) notify();
    return true;
  };
  initialize = (chatId: number | null) => {
    if (!this.state.initialized) this.select(chatId);
  };
  capture = () => {
    const target = this.state.chatId;
    return {
      viewId: this.viewId,
      chatId: target,
      scope: this.scope,
      current: () => !this.disposed,
    };
  };
  dispose = () => {
    this.disposed = true;
    mountedViews.delete(this);
    if (focusedView === this) focusedView = mountedViews.values().next().value;
    this.listeners.clear();
    queueMicrotask(() => {
      if (this.disposed) this.release();
    });
  };
  release = () => {
    for (const value of this.values.values()) value.dispose();
    this.values.clear();
  };
}
export function useDesktopChatView(scope: string, viewId = 'main', initialChatId?: number, owner?: DesktopChatView) {
  const controller = useMemo(
    () => new DesktopChatView(scope, viewId, initialChatId === undefined ? localStorage : undefined, initialChatId, owner),
    [scope, viewId, initialChatId, owner],
  );
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  useEffect(() => {
    controller.activate();
    return () => {
      controller.dispose();
    };
  }, [controller]);
  return {
    ...state,
    controller,
    scope,
    select: controller.select,
    initialize: controller.initialize,
    capture: controller.capture,
    focus: controller.focus,
    isFocused: controller.isFocused,
    isWorkspaceFocused: controller.isWorkspaceFocused,
  };
}

/** Text and attachments follow their chat within the workspace. Transient state stays local. */
export function useDesktopChatAtom<T>(
  view: ReturnType<typeof useDesktopChatView>,
  key: string,
  initial: () => T,
  cleanup?: (value: T) => void,
  retainOnNavigate = false,
) {
  const controller = retainOnNavigate && view.controller.owner ? view.controller.owner : view.controller;
  return useMemo(
    () =>
      controller.value(JSON.stringify([view.chatId, key]), initial, cleanup, {
        chatId: view.chatId,
        retain: retainOnNavigate,
      }),
    [controller, view.chatId, key, retainOnNavigate],
  );
}

export function useDesktopChatValue<T>(
  view: ReturnType<typeof useDesktopChatView>,
  key: string,
  initial: () => T,
  cleanup?: (value: T) => void,
  retainOnNavigate = false,
) {
  const atom = useDesktopChatAtom(view, key, initial, cleanup, retainOnNavigate);
  const value = useSyncExternalStore(atom.subscribe, atom.read);
  return [value, atom.set] as const;
}
