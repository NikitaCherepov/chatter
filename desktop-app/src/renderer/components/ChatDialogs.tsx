import { useChatWindow } from '../lib/chat-window-context';
import { useCallback, useEffect, useState, useSyncExternalStore, type ComponentProps } from 'react';
import { AnimatePresence } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import type { MessageAttachment } from '../lib/api';
import { createChatAtom, useDesktopChatAtom, type useDesktopChatView } from '../lib/desktop-chat-view';
import type { nativeSettingsTarget } from '../lib/settings-catalog';
import { ConfirmDialog } from './ConfirmDialog';
import { lazyView } from './LazyView';

const SettingsModal = lazyView(() => import('./SettingsModal').then(m => m.SettingsModal));
const AttachModal = lazyView(() => import('./AttachModal').then(m => m.AttachModal));
const ImageViewerModal = lazyView(() => import('./ImageViewerModal').then(m => m.ImageViewerModal));
const AttachmentViewerModal = lazyView(() => import('./AttachmentViewerModal').then(m => m.AttachmentViewerModal));
const RoomInvitesModal = lazyView(() => import('./RoomInvitesModal').then(m => m.RoomInvitesModal));

export const preloadChatSettings = SettingsModal.preload;
export const preloadAttachments = AttachModal.preload;

type SettingsTarget = Partial<NonNullable<ReturnType<typeof nativeSettingsTarget>>> & { widgetProjectId?: string; layoutProfileId?: string; extensionUpdates?: boolean };
type Confirmation =
  | { kind: 'logout' }
  | { kind: 'deleteChat'; chatId: number }
  | { kind: 'deleteImage'; messageId: number; url: string };
type Viewer =
  | { kind: 'image'; src: string; messageId?: number; url?: string }
  | { kind: 'document'; attachment: MessageAttachment };

export function useChatDialogs(view: ReturnType<typeof useDesktopChatView>, shellActive: boolean) {
  const [settings] = useState(() => createChatAtom<SettingsTarget | null>(null));
  const confirm = useDesktopChatAtom<Confirmation | null>(view, 'chat-confirmation', () => null);
  const attach = useDesktopChatAtom(view, 'attach-modal', () => false);
  const viewer = useDesktopChatAtom<Viewer | null>(view, 'media-viewer', () => null);
  const invites = useDesktopChatAtom(view, 'room-invites', () => false);

  // Only an active custom shell needs to switch visibility when a native dialog opens.
  const settingsOverShell = useSyncExternalStore(settings.subscribe, () => shellActive && !!settings.read());
  const attachOverShell = useSyncExternalStore(attach.subscribe, () => shellActive && attach.read());

  const openMessageImage = useCallback((src: string, messageId?: number, url?: string) => {
    viewer.set({ kind: 'image', src, messageId, url });
  }, [viewer]);
  const openAttachment = useCallback((attachment: MessageAttachment) => {
    viewer.set({ kind: 'document', attachment });
  }, [viewer]);
  const requestImageDelete = useCallback((messageId: number, url: string) => {
    confirm.set({ kind: 'deleteImage', messageId, url });
  }, [confirm]);

  return {
    settings, attach, viewer, confirm, invites, isFocused: view.isFocused,
    openMessageImage, openAttachment, requestImageDelete,
    blocksShell: settingsOverShell || attachOverShell,
  };
}

type Props = {
  dialogs: ReturnType<typeof useChatDialogs>;
  settings: Omit<ComponentProps<typeof SettingsModal>, 'initialSection' | 'initialTarget' | 'widgetProjectId' | 'layoutProfileId'>;
  attachments: ComponentProps<typeof AttachModal>;
  roomInvites: Omit<ComponentProps<typeof RoomInvitesModal>, 'onClose'>;
  resolveImageUrl: (url: string) => string;
  onDownload: (url: string, fileName?: string) => void;
  onLogout: () => void;
  onDeleteChat: (chatId: number) => Promise<boolean>;
  onDeleteImage: (messageId: number, url: string) => Promise<boolean>;
};

export function ChatDialogs({
  dialogs, settings, attachments, roomInvites, resolveImageUrl, onDownload, onLogout, onDeleteChat, onDeleteImage,
}: Props) {
  const { t } = useTranslation();
  const window = useChatWindow();
  const { viewer, confirm, attach, invites, isFocused } = dialogs;
  const target = useSyncExternalStore(dialogs.settings.subscribe, dialogs.settings.read);
  const media = useSyncExternalStore(viewer.subscribe, viewer.read);
  const action = useSyncExternalStore(confirm.subscribe, confirm.read);
  const attaching = useSyncExternalStore(attach.subscribe, attach.read);
  const managingInvites = useSyncExternalStore(invites.subscribe, invites.read);
  const [deleting, setDeleting] = useState<Confirmation | null>(null);

  useEffect(() => {
    if (media?.kind !== 'document') return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && isFocused()) viewer.set(null);
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [media, viewer, isFocused]);

  const cancel = () => { if (confirm.read() === action) confirm.set(null); };
  const submit = async () => {
    if (!action || deleting === action || confirm.read() !== action) return;
    if (action.kind === 'logout') {
      cancel();
      onLogout();
      return;
    }
    setDeleting(action);
    try {
      const removed = action.kind === 'deleteChat'
        ? await onDeleteChat(action.chatId)
        : await onDeleteImage(action.messageId, action.url);
      if (removed) cancel();
    } finally {
      setDeleting(current => current === action ? null : current);
    }
  };

  const messageId = media?.kind === 'image' ? media.messageId : undefined;
  const url = media?.kind === 'image' ? media.url : undefined;
  const confirmation = !action ? null : action.kind === 'logout'
    ? { title: t('chat.logoutDialog.title'), text: t('chat.logoutDialog.message') }
    : action.kind === 'deleteChat'
      ? { title: t('chat.deleteChat.title'), text: t('chat.deleteChat.message') }
      : { title: t('chat.deleteImage.title'), text: t('chat.deleteImage.message') };

  return (
    <AnimatePresence>
      {target && <SettingsModal key="settings-modal" {...settings}
        initialSection={target.section} initialTarget={target.result} widgetProjectId={target.widgetProjectId}
        layoutProfileId={target.layoutProfileId} extensionUpdates={target.extensionUpdates} />}
      {managingInvites && <RoomInvitesModal key="room-invites-modal" {...roomInvites} onClose={() => invites.set(false)} />}
      {attaching && <AttachModal key="attach-modal" {...attachments} />}
      {action && confirmation && <ConfirmDialog key={action.kind} open {...confirmation}
        confirmLabel={action.kind === 'logout' ? t('chat.logoutDialog.confirm') : deleting === action ? '...' : t('common.delete')}
        confirmDisabled={deleting === action} onCancel={cancel} onConfirm={submit} />}
      {media?.kind === 'image' && <ImageViewerModal
        key="image-viewer" src={media.src}
        downloadLabel={t('common.download')} deleteLabel={t('common.delete')} closeLabel={t('common.close')}
        onClose={() => viewer.set(null)} onDownload={() => onDownload(media.src)}
        onDelete={messageId && messageId > 0 && url
          ? () => {
            viewer.set(null);
            dialogs.requestImageDelete(messageId, url);
          }
          : undefined}
      />}
      {media?.kind === 'document' && <AttachmentViewerModal
        key="attachment-viewer" attachment={media.attachment}
        src={media.attachment.url ? resolveImageUrl(media.attachment.url) : ''}
        onClose={() => viewer.set(null)} onDownload={src => onDownload(src, media.attachment.name)}
      />}
    </AnimatePresence>
  );
}
