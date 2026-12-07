import {
  APPEARANCE_LABEL_KEYS,
  type AppearanceShellState,
} from '../../main/appearance-shell-types';
import type { WidgetInstance } from '../../main/widgets';
export function widgetShellState(
  scope: string,
  instance: Pick<WidgetInstance, 'id' | 'projectId' | 'placement' | 'sizing' | 'shape'>,
  measured: { width: number; height: number },
  palette: Record<string, string>,
  workspace?: AppearanceShellState,
  notifications?: AppearanceShellState['notifications'],
): AppearanceShellState {
  const base: AppearanceShellState = workspace ?? {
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
  return {
    ...base,
    scopeId: JSON.stringify([scope, instance.id, workspace?.scopeId]),
    notifications,
    widget: {
      instanceId: instance.id,
      projectId: instance.projectId,
      layout: {
        placement: instance.placement,
        ...measured,
        shape: instance.shape ?? 'auto',
        sizing: (!instance.shape || instance.shape === 'auto') && ['floating', 'panel', 'desktop', 'taskbar', 'tray'].includes(instance.placement)
          ? instance.sizing ?? 'content' : 'fixed',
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
