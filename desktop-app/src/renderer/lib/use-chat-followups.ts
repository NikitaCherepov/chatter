import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { toast } from 'sonner';
import type { ChatFollowupQueue } from '../components/ChatFollowupQueue';
import type { ConfirmationComposer } from '../components/ConfirmationCard';
import { getAvatarManifest } from '../components/PixelAvatar';
import * as api from './api';
import type { ImageItem, DocumentItem } from './attachment-files';
import { createChatAtom, type DesktopChatAtom } from './desktop-chat-view';
import type { RoomStreamState } from './room-stream-state';
import type { ChatComposerOptions } from './use-chat-send';

type FollowupOptions = Omit<ChatComposerOptions, 'roomCreated'> & {
  isPersonalChat: boolean;
  composerScopeRef: RefObject<{ epoch: number }>;
  composerMountedRef: RefObject<boolean>;
  confirmationComposer: ConfirmationComposer;
  activeReply: ReturnType<RoomStreamState['snapshot']> | null;
  handleSend: () => Promise<boolean | undefined>;
};

export function useChatFollowups({
  t,
  desktopView,
  userId,
  inputDraft,
  attachments,
  manualVoiceRef,
  textareaRef,
  isPersonalChat,
  preferredModel,
  diceMode,
  currentAvatarStateRef,
  notifyIfUpdating,
  composerScopeRef,
  composerMountedRef,
  confirmationComposer,
  activeReply,
  sending,
  handleSend,
}: FollowupOptions) {
  const viewChatId = desktopView.chatId;
  const {
    attachedImages,
    attachedDocuments,
    setAttachedImages,
    setAttachedDocuments,
    hasAttachments,
    composerBusyRef,
    prepareComposerAttachments,
  } = attachments;
  const [followupState, setFollowupState] = useState<{
    epoch: number;
    items: api.ChatFollowup[];
  }>();
  const [followupEdit, setFollowupEdit] = useState<{
    epoch: number;
    id: string;
    originalText: string;
    draft: DesktopChatAtom<string>;
    unavailable?: boolean;
  }>();
  const [followupBusyEpoch, setFollowupBusyEpoch] = useState<number>();
  const followupOperation = useRef<number>(undefined);
  const followupFetch = useRef(0);
  const retryFollowup = useRef<{
    epoch: number;
    text: string;
    streamId: string;
    mode: 'next' | 'interrupt';
    id: string;
    images: ImageItem[];
    documents: DocumentItem[];
  }>(undefined);
  const composerEpoch = composerScopeRef.current.epoch;
  const queuedFollowups = isPersonalChat && followupState?.epoch === composerEpoch ? followupState.items : [];
  const editingFollowup = isPersonalChat && followupEdit?.epoch === composerEpoch ? followupEdit : undefined;
  const editedFollowup =
    editingFollowup && queuedFollowups.find((item) => item.id === editingFollowup.id);
  const canSaveFollowup =
    !!editedFollowup &&
    !editingFollowup?.unavailable &&
    editedFollowup.text === editingFollowup?.originalText;
  const displayFollowups =
    editingFollowup && !editedFollowup
      ? [{ ...editingFollowup, text: editingFollowup.originalText }, ...queuedFollowups]
      : queuedFollowups;
  const followupBusy = followupBusyEpoch === composerEpoch;
  const canFollowUp = isPersonalChat && !confirmationComposer.comment && sending;
  const canQueue = canFollowUp && activeReply?.can_queue_messages === true;
  const isCurrentComposer = () =>
    composerScopeRef.current.epoch === composerEpoch && composerMountedRef.current;
  const focusComposer = () => {
    if (isCurrentComposer()) textareaRef.current?.focus();
  };
  const closeFollowupEditor = () => {
    setFollowupEdit(undefined);
    focusComposer();
  };

  const refreshFollowups = useCallback(async () => {
    if (!viewChatId || !userId || !isPersonalChat) return;
    const fetch = ++followupFetch.current;
    try {
      const items = await api.getChatFollowup(viewChatId);
      if (
        !composerMountedRef.current ||
        composerScopeRef.current.epoch !== composerEpoch ||
        followupFetch.current !== fetch
      )
        return;
      setFollowupState({ epoch: composerEpoch, items });
      setFollowupEdit((edit) =>
        edit?.epoch === composerEpoch &&
        edit.draft.read() === edit.originalText &&
        !items.some((item) => item.id === edit.id && item.text === edit.originalText)
          ? undefined
          : edit,
      );
    } catch (error) {
      if (!(error instanceof api.ApiError && error.status === 404))
        console.debug('Failed to load queued chat messages:', error);
    }
  }, [composerEpoch, composerMountedRef, composerScopeRef, isPersonalChat, userId, viewChatId]);

  useEffect(() => {
    if (!viewChatId || !isPersonalChat || !userId) return;
    const unsubscribeUpdates = api.subscribeChatFollowup(({ chat_id }) => {
      if (chat_id === viewChatId) void refreshFollowups();
    });
    const unsubscribeConnect = api.onWebSocketConnect(() => {
      void refreshFollowups();
    });
    void refreshFollowups();
    return () => {
      ++followupFetch.current;
      unsubscribeUpdates();
      unsubscribeConnect();
    };
  }, [refreshFollowups, isPersonalChat, userId, viewChatId]);

  const runFollowupAction = async (action: () => Promise<void>, conflict: string) => {
    if (followupOperation.current === composerEpoch) return;
    followupOperation.current = composerEpoch;
    setFollowupBusyEpoch(composerEpoch);
    try {
      await action();
    } catch (error) {
      if (isCurrentComposer()) {
        toast.error(
          error instanceof api.ApiError && error.status === 409
            ? conflict
            : t('chat.connectionLostBeforeSend'),
        );
      }
    } finally {
      if (followupOperation.current === composerEpoch) followupOperation.current = undefined;
      if (isCurrentComposer()) {
        setFollowupBusyEpoch(undefined);
        void refreshFollowups();
      }
    }
  };

  const sendFollowup = async (mode: 'next' | 'interrupt') => {
    const input = inputDraft.read();
    const text = input.trim();
    if (
      !canFollowUp ||
      !viewChatId ||
      (!text && !hasAttachments) ||
      followupBusy ||
      manualVoiceRef.current.pending ||
      composerBusyRef.current
    )
      return;
    if (notifyIfUpdating()) return;
    const files = prepareComposerAttachments();
    if (!files) return;
    const conflict = t(
      mode === 'interrupt' ? 'chat.composer.interruptUnavailable' : 'chat.composer.queueNotReady',
    );
    if (!activeReply || !canQueue) {
      toast.message(conflict);
      return;
    }
    await runFollowupAction(async () => {
      const streamId = activeReply.stream_id;
      const previous = retryFollowup.current;
      const id =
        previous?.epoch === composerEpoch &&
        previous.text === text &&
        previous.mode === mode &&
        previous.streamId === streamId &&
        previous.images === attachedImages &&
        previous.documents === attachedDocuments
          ? previous.id
          : crypto.randomUUID();
      retryFollowup.current = {
        epoch: composerEpoch,
        text,
        streamId,
        mode,
        id,
        images: attachedImages,
        documents: attachedDocuments,
      };
      await api.createChatFollowup({
        requestId: id,
        streamId,
        mode,
        text: text || ' ',
        chatId: viewChatId,
        viewId: desktopView.viewId,
        ...files,
        preferredModel,
        displayManifest: getAvatarManifest(),
        currentDisplayState: currentAvatarStateRef.current,
        dice_mode: diceMode,
      });
      if (retryFollowup.current?.id === id) retryFollowup.current = undefined;
      if (isCurrentComposer()) {
        inputDraft.set((current) => (current === input ? '' : current));
        if (attachedImages.length)
          setAttachedImages((current) =>
            current.filter((image) => !attachedImages.includes(image)),
          );
        if (attachedDocuments.length)
          setAttachedDocuments((current) =>
            current.filter((document) => !attachedDocuments.includes(document)),
          );
      }
    }, conflict);
  };

  const saveFollowupEdit = () => {
    const text = editingFollowup?.draft.read().trim();
    if (!viewChatId || !editingFollowup || !canSaveFollowup || !text) return;
    void runFollowupAction(async () => {
      try {
        await api.editChatFollowup(
          viewChatId,
          editingFollowup.id,
          text,
          editingFollowup.originalText,
        );
        setFollowupEdit((edit) => (edit === editingFollowup ? undefined : edit));
        focusComposer();
      } catch (error) {
        if (
          error instanceof api.ApiError &&
          ['pending_message_changed', 'pending_message_not_found'].includes(error.code)
        ) {
          setFollowupEdit((edit) =>
            edit === editingFollowup ? { ...edit, unavailable: true } : edit,
          );
        }
        throw error;
      }
    }, t('chat.composer.queueEditUnavailable'));
  };

  const submitComposer = () => {
    if (confirmationComposer.comment) void confirmationComposer.submit();
    else if (canFollowUp) void sendFollowup('interrupt');
    else if (!followupBusy) void handleSend();
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (confirmationComposer.comment && e.key === 'Escape') {
      e.preventDefault();
      confirmationComposer.cancel();
      return;
    }
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    if (e.repeat) return;
    submitComposer();
  };

  const queueProps: Omit<
    ComponentProps<typeof ChatFollowupQueue>,
    'turns' | 'onRetryTurn' | 'onDismissTurn'
  > = {
    items: displayFollowups,
    editing: editingFollowup,
    busy: followupBusy,
    canSave: canSaveFollowup,
    canPromote: canQueue,
    onEdit: (item) =>
      setFollowupEdit({
        epoch: composerEpoch,
        id: item.id,
        originalText: item.text,
        draft: createChatAtom(item.text),
      }),
    onSave: saveFollowupEdit,
    onClose: closeFollowupEditor,
    onPromote: (id) => {
      if (!viewChatId || !activeReply || !canQueue) return;
      void runFollowupAction(async () => {
        await api.promoteChatFollowup(viewChatId, id, activeReply.stream_id);
        focusComposer();
      }, t('chat.composer.queueUnavailable'));
    },
    onRemove: (id) => {
      if (!viewChatId) return;
      void runFollowupAction(async () => {
        await api.cancelChatFollowup(viewChatId, id);
        focusComposer();
      }, t('chat.composer.queueUnavailable'));
    },
  };
  return {
    queueProps,
    canFollowUp,
    canQueue: canQueue && !followupBusy,
    handleKeyDown,
    sendFollowup,
    submitComposer,
    focusComposer,
  };
}
