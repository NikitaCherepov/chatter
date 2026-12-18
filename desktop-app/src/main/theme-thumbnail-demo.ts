import type { AppearanceShellState } from './appearance-shell-types';
import type { AppearanceProfile } from './appearance-schema';

export const demoChat = {
  titles: ['Weekly plans', 'Ideas', 'Notes'],
  user: 'You',
  question: 'Can you help me plan my week?',
  reply: 'Of course. Let’s start with your priorities.',
  placeholder: 'Type a message…',
};

const labels: AppearanceShellState['labels'] = {
  newChat: 'New chat', allChats: 'All chats', settings: 'Settings', search: 'Search', loadMore: 'Show more',
  loading: 'Loading', empty: 'No chats yet', workLog: 'Activity', reasoning: 'Reasoning', download: 'Download',
  image: 'Image', imageLoadFailed: 'Couldn’t load image', copy: 'Copy', downloadDocx: 'Download as Word',
  sendTelegram: 'Send to Telegram', save: 'Save', cancel: 'Cancel', fork: 'Branch', edit: 'Edit', delete: 'Delete',
  regenerate: 'Regenerate', regenerateHint: 'Regenerate with a hint', speak: 'Read aloud',
  regenerateSpeech: 'Regenerate speech', pauseSpeech: 'Pause', resumeSpeech: 'Resume', stopSpeech: 'Stop',
  reviewConfirmation: 'Review', previousVariant: 'Previous version', nextVariant: 'Next version',
  renameChat: 'Rename chat', moveChat: 'Move chat', hideFromBot: 'Hide from bot', showInBot: 'Show to bot',
  leaveChat: 'Leave chat', createFolder: 'Create folder', renameFolder: 'Rename folder', deleteFolder: 'Delete folder',
  unfiled: 'Chats', send: 'Send', composerPlaceholder: demoChat.placeholder,
};

export function thumbnailDemoState(profile: AppearanceProfile, mode: 'light' | 'dark'): AppearanceShellState {
  const palette = profile[mode];
  const conversation = profile.shell?.scope === 'workspace';
  const date = Date.UTC(2026, 0, 12, 10);
  const chats = demoChat.titles.map((title, index) => ({ id: index + 1, title, folderId: null, updatedAt: date - index * 60000 }));
  const common = { reasoningContent: '', workLog: [], toolStatus: null, streaming: false, hasSpeech: false,
    images: [], attachments: [], actions: [], variantIndex: 0, variantCount: 1 };
  return {
    scopeId: 'gallery', view: conversation ? 'conversation' : 'home', conversation: { viewId: 'main', chatId: conversation ? 1 : null },
    activeChatId: conversation ? 1 : null, chats, folders: [], sections: [{ folderId: null, total: chats.length, loaded: chats.length, hasMore: false, loading: false }],
    messages: conversation ? [
      { ...common, id: 1, role: 'user', isOwn: true, authorName: demoChat.user, content: demoChat.question, createdAt: date },
      { ...common, id: 2, role: 'assistant', agentName: 'Chatter', content: demoChat.reply, createdAt: date + 1000 },
    ] : [], speech: { messageId: null, status: 'idle' }, confirmations: [], sending: false, canSend: false, attachmentCount: 0, messagesLoading: false,
    olderMessagesLoading: false, hasOlderMessages: false, composer: { busy: false, error: null, items: [],
      limits: { maxImageCount: 0, maxDocumentBytes: 0, maxImageBytes: 0, imageFormats: [], documentExtensions: [] } },
    query: '', loading: false, locale: 'en', dark: mode === 'dark',
    palette: { background: palette.background, accent: palette.accent, surface: palette.surface ?? palette.background, text: palette.text }, labels,
  };
}
