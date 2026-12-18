import { createContext, useContext } from 'react';

// Portals keep Chatter's app services, but input, focus and overlays belong to their own window.
export const ChatWindowContext = createContext<{ child: Window; dock: () => void } | null>(null);
export const useChatWindow = () => useContext(ChatWindowContext)?.child ?? window;
