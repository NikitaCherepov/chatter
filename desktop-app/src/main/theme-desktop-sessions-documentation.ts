export const DESKTOP_SESSIONS_GUIDE = `# Desktop conversation ownership

A desktop view owns its conversation binding: state.conversation = {viewId,chatId}.
chatId identifies server history/participants/runs; viewId identifies the desktop presentation.
useConversation() returns both. useChatLibrary().focusedChatId describes navigation only.
state.activeChatId and library.activeChatId remain read-only compatibility aliases for old themes.
They are not account-wide settings and must not be used to redirect a running operation.

Desktop navigation is stored locally per account/server/view. Opening, creating or forking a
chat on desktop does not activate it in Telegram. Refreshing folders does not select a chat.
Telegram keeps its own server-side selection. Desktop sends and stops use explicit chat IDs.
A tool's current_chat resolves from the originating AI run, not a later UI or Telegram selection.

Native ChatPage accepts viewId (main by default). Each mounted view owns its controllers and
drafts. Draft text/images/documents belong to a particular chat in that view. Switching away
retains them; account disposal releases them. Existing per-chat history cache and stream buffers
are reused. Transient history/render state is released on navigation and restored from the existing shared
cache/stream buffers; retained drafts do not keep another copy of every visited history.
A captured operation keeps its original target across navigation. Check view/scope
ownership before painting a late result; never reread focused chat to choose its destination.

Keyboard shortcuts and notification navigation use a focused view, never a global operation
target. Pointer/focus events select that view; background work does not steal focus.

The isolated shell is bound to its owner view. SDK hooks use that conversation binding; message,
attachment and voice actions carry explicit chat IDs. Other-chat room/settings operations retain
their explicit chatId parameters. This contract does not add a new window layout or automatically
open a pane: rendering multiple views is a separate presentation choice. Do not duplicate server
chat history or create extra AI conversations just to show the same chat in another view.
`;
