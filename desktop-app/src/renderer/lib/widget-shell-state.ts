import {
  APPEARANCE_LABEL_KEYS,
  appearanceConversation,
  type AppearanceShellState,
} from '../../main/appearance-shell-types';
import type { WidgetInstance } from '../../main/widgets';
export function widgetShellState(
  scope: string,
  instance: Pick<WidgetInstance, 'id' | 'projectId' | 'sizing' | 'shape'> & { placement: WidgetInstance['placement'] | 'workspace' },
  measured: { width: number; height: number },
  palette: Record<string, string>,
  workspace?: AppearanceShellState,
  notifications?: AppearanceShellState['notifications'],
): AppearanceShellState {
  const desktop = instance.placement === 'desktop';
  const base: AppearanceShellState = (!desktop && workspace) || {
    chats: [],
    folders: [],
    sections: [],
    messages: [],
    view: 'home',
    activeChatId: null,
    speech: { messageId: null, status: 'idle' },
    confirmations: [],
    messagesLoading: false,
    hasOlderMessages: false,
    olderMessagesLoading: false,
    sending: false,
    canSend: false,
    attachmentCount: 0,
    composer: {
      busy: false,
      error: null,
      items: [],
      limits: {
        maxImageCount: 0,
        maxImageBytes: 0,
        maxDocumentBytes: 0,
        imageFormats: [],
        documentExtensions: [],
      },
    },
    query: '',
    loading: false,
    locale: 'ru',
    dark: document.documentElement.dataset.theme === 'dark',
    palette: {
      background: palette['--bg-primary'] ?? '',
      text: palette['--text-primary'] ?? '',
      accent: palette['--accent'] ?? '',
      surface: palette['--bg-primary'] ?? '',
    },
    labels: Object.fromEntries(
      APPEARANCE_LABEL_KEYS.map((key) => [key, key]),
    ) as AppearanceShellState['labels'],
  };
  if (desktop && workspace) {
    const conversation = appearanceConversation(workspace);
    if (conversation.chatId !== null) {
      base.activeChatId = conversation.chatId;
      base.conversation = { chatId: conversation.chatId, viewId: conversation.viewId };
      base.speech = { messageId: workspace.speech.messageId, status: workspace.speech.status, canControl: false };
      if (workspace.dice) base.dice = { ...workspace.dice, canControl: false };
    }
  }
  return {
    ...base,
    scopeId: JSON.stringify([scope, instance.id, workspace?.scopeId]),
    notifications: desktop ? undefined : notifications,
    widget: {
      instanceId: instance.id,
      projectId: instance.projectId,
      layout: {
        placement: instance.placement,
        ...measured,
        shape: instance.shape ?? 'auto',
        sizing: 'fixed',
      },
      palette,
    },
  };
}

// Computed font shorthand can be empty when CSS sets independent font properties.
export function widgetFont(): string {
  const style = getComputedStyle(document.body);
  return `${style.fontWeight} ${style.fontSize}/${style.lineHeight} ${style.fontFamily}`;
}

export function widgetPalette() {
  const css = getComputedStyle(document.documentElement);
  const names = ['--bg-primary', '--bg-secondary', '--bg-input', '--bg-modal-hover', '--text-primary', '--text-secondary', '--text-muted', '--border-light', '--border-input', '--border-medium', '--accent', '--accent-icon', '--accent-contrast', '--appearance-radius', '--appearance-ui-scale', '--appearance-density'];
  return { ...Object.fromEntries(names.map(key => [key, css.getPropertyValue(key)])), '--font-ui': widgetFont() };
}
