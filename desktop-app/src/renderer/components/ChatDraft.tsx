import { useSyncExternalStore, type ComponentPropsWithRef, type ReactNode } from 'react';
import type { DesktopChatAtom } from '../lib/desktop-chat-view';

type Draft = DesktopChatAtom<string>;

/** Subscribe only the field and the controls that depend on the current text. */
export function ChatDraft({ draft, children }: { draft: Draft; children: (text: string) => ReactNode }) {
  const text = useSyncExternalStore(draft.subscribe, draft.read);
  return children(text);
}

export function ChatDraftInput({ draft, ...props }: Omit<ComponentPropsWithRef<'input'>, 'value' | 'defaultValue'> & { draft: Draft }) {
  const text = useSyncExternalStore(draft.subscribe, draft.read);
  return <input {...props} value={text} onChange={event => {
    draft.set(event.target.value);
    props.onChange?.(event);
  }} />;
}
