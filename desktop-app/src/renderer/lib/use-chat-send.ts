import { discardUploads, storageAttachmentErrorCodes } from './attachment-upload';
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { toast } from 'sonner';
import type { TFunction } from 'i18next';
import { getAvatarManifest, type SetDisplayStatePayload } from '../components/PixelAvatar';
import * as api from './api';
import type { DesktopChatAtom, useDesktopChatView } from './desktop-chat-view';
import { questionnaireAnswerText, type QuestionnaireSubmission } from './message-questionnaires';
import type { RoomStreamState } from './room-stream-state';
import type { useChatAttachments } from './use-chat-attachments';
import type { useChatDelivery } from './use-chat-delivery';
import type { useChatDice } from './use-chat-dice';
import type { useChatHistory } from './use-chat-history';
import type { useChatLibrary } from './use-chat-library';
import type { useMessageArrival } from './use-message-arrival';

export type ChatComposerOptions = {
  t: TFunction;
  desktopView: ReturnType<typeof useDesktopChatView>;
  userId?: number;
  inputDraft: DesktopChatAtom<string>;
  attachments: ReturnType<typeof useChatAttachments>;
  manualVoiceRef: RefObject<{ pending: boolean }>;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  sending: boolean;
  roomCreated: boolean;
  preferredModel: string | null;
  diceMode: ReturnType<typeof useChatDice>['diceMode'];
  currentAvatarStateRef: RefObject<SetDisplayStatePayload | null>;
  notifyIfUpdating: () => boolean;
};

type SendOptions = ChatComposerOptions & {
  delivery: ReturnType<typeof useChatDelivery>;
  library: Pick<ReturnType<typeof useChatLibrary>, 'promoteChat' | 'rollbackActivity'>;
  history: Pick<ReturnType<typeof useChatHistory>, 'messages' | 'messagesRef'>;
  streams: RoomStreamState;
  switchingVariantId: number | null;
  composerScope: string;
  expectedTypingIdentity: ReturnType<typeof useChatDelivery>['typingIdentity'];
  captureSendOrigin: ReturnType<typeof useMessageArrival>;
  startDiceRollAnimation?: () => void;
  voicePreviewRef: RefObject<HTMLOutputElement | null>;
  conversationCaptionRef: RefObject<HTMLDivElement | null>;
  voiceRequests: RefObject<Map<number, { id: string; completed: Set<string> }>>;
  cancelVoiceReply: (chatId: number) => void;
};

export function useChatSend({
  t,
  desktopView,
  userId,
  inputDraft,
  attachments,
  manualVoiceRef,
  textareaRef,
  sending,
  roomCreated,
  preferredModel,
  diceMode,
  currentAvatarStateRef,
  notifyIfUpdating,
  delivery,
  library,
  history: { messages, messagesRef },
  streams,
  switchingVariantId,
  composerScope,
  expectedTypingIdentity,
  captureSendOrigin,
  startDiceRollAnimation,
  voicePreviewRef,
  conversationCaptionRef,
  voiceRequests,
  cancelVoiceReply,
}: SendOptions) {
  const { chatId: viewChatId, viewId } = desktopView;
  const { promoteChat, rollbackActivity } = library;
  const {
    setSending,
    setTypingIdentity,
    setShowTyping,
    beginSend,
    reconcileSend,
    armSendWatchdog,
    clearSendWatchdog,
  } = delivery;
  const {
    attachedImages,
    attachedDocuments,
    removeSent,
    restoreSent,
    prepareComposerAttachments,
    composerBusyRef,
  } = attachments;
  const typingIdentity = roomCreated ? null : expectedTypingIdentity;
  const pendingDrafts = useRef(new Map<number, () => void>());
  useEffect(() => api.subscribeRoomEvents(event => {
    if (event.type === 'chat_user_message_saved' || event.type === 'room_user_message') {
      if (event.sender_user_id && event.sender_user_id !== userId) return;
      if (!event.view_id || event.view_id === viewId) pendingDrafts.current.delete(event.chat_id);
    } else if (event.type === 'chat_agent_error' && storageAttachmentErrorCodes.includes(event.error)) {
      if (event.view_id && event.view_id !== viewId) return;
      pendingDrafts.current.get(event.chat_id)?.();
      pendingDrafts.current.delete(event.chat_id);
    }
  }), [viewId, userId]);


  const handleSend = useCallback(
    async (
      textOverride?: string,
      voice?: 'wake-word' | 'conversation',
      playback?: api.ConversationPlayback,
    ) => {
      const input = inputDraft.read();
      const text = (textOverride ?? input).trim();
      const conversation = voice === 'conversation';
      const isVoice = voice !== undefined;
      const keepDraft = conversation || (voice === 'wake-word' && !!input.trim());
      const hasImages = !keepDraft && attachedImages.length > 0;
      const hasDocuments = !keepDraft && attachedDocuments.length > 0;
      if (
        !viewChatId ||
        (!text && !hasImages && !hasDocuments) ||
        sending ||
        (!conversation && composerBusyRef.current) ||
        manualVoiceRef.current.pending
      )
        return;
      if (notifyIfUpdating()) return false;
      const prepared = keepDraft ? { documents: undefined } : prepareComposerAttachments();
      // Snapshot the outgoing text while the user types the next message.
      if (hasDocuments) inputDraft.set('');
      const files = prepared instanceof Promise ? await prepared : prepared;
      if (!files) {
        if (hasDocuments && input) inputDraft.set(next => next ? input + '\n' + next : input);
        return false;
      }

      const tempUserId = -Date.now();
      if ((textOverride === undefined || isVoice) && text && !hasImages && !hasDocuments) {
        const source = conversation
          ? conversationCaptionRef.current
          : isVoice
            ? (voicePreviewRef.current ?? textareaRef.current)
            : textareaRef.current;
        captureSendOrigin(tempUserId, source);
      }
      const restoreDraft = () => {
        if (keepDraft) return;
        discardUploads(files.documents);
        inputDraft.set(previous => input && previous ? input + '\n' + previous : input || previous);
        if (hasImages || hasDocuments) restoreSent();
      };
      if (!keepDraft && (hasImages || hasDocuments)) pendingDrafts.current.set(viewChatId, () => {
        restoreDraft();
        if (reconcileSend(viewChatId, tempUserId)) rollbackActivity(viewChatId);
      });
      if (!keepDraft) {
        if (!hasDocuments) inputDraft.set('');
        if (hasImages || hasDocuments) removeSent();
      }
      startDiceRollAnimation?.();

      const displayText =
        text || (hasImages ? '[Image]' : '') || (hasDocuments ? '[Document]' : '');
      // Build temporary images for user message (preview URLs from attached files)
      const tempUserImages: api.MessageImage[] | undefined = hasImages
        ? attachedImages.map((img) => ({ url: img.preview, type: 'user_photo' as const }))
        : undefined;
      const tempUserMsg: api.Message = {
        id: tempUserId,
        role: 'user',
        content: displayText,
        created_at: Math.floor(Date.now() / 1000),
        images: tempUserImages,
        attachments: hasDocuments
          ? attachedDocuments.map((doc) => ({
              name: doc.filename,
              size_bytes: doc.size_bytes,
              mime_type: '',
              extracted_text: '',
              url: '',
              filename: doc.filename,
            }))
          : undefined,
      };
      beginSend(viewChatId, tempUserMsg, typingIdentity);
      promoteChat(viewChatId, false);

      // Unified trigger: rooms persist user_only; single chat runs a default step.
      // Streaming is handled entirely by the onRoomEvent handler.
      const voiceRequestId = isVoice ? crypto.randomUUID() : undefined;
      if (voiceRequestId) {
        cancelVoiceReply(viewChatId);
        voiceRequests.current.set(viewChatId, { id: voiceRequestId, completed: new Set() });
      }
      let storageError: string | undefined;
      const delivered = await api
        .sendChatTrigger({
          viewId,
          voiceRequestId,
          text: text || ' ',
          chatId: viewChatId,
          ...files,
          displayManifest: getAvatarManifest(),
          currentDisplayState: currentAvatarStateRef.current,
          isVoice,
          conversation_mode: conversation,
          conversation_playback: playback,
          preferredModel,
          dice_mode: diceMode,
          userOnly: roomCreated,
        })
        .catch(error => {
          if (error instanceof api.ApiError && storageAttachmentErrorCodes.includes(error.code)) storageError = error.code;
          return false;
        });
      if (!delivered) {
        restoreDraft();
        pendingDrafts.current.delete(viewChatId);
        if (voiceRequestId && voiceRequests.current.get(viewChatId)?.id === voiceRequestId)
          cancelVoiceReply(viewChatId);
        if (reconcileSend(viewChatId, tempUserId)) {
          rollbackActivity(viewChatId);
          toast.error(t(storageError ? `attach.error.${storageError}` : 'chat.connectionLostBeforeSend'));
        }
        return false;
      }
      return true;
    },
    [
      notifyIfUpdating,
      captureSendOrigin,
      inputDraft,
      promoteChat,
      rollbackActivity,
      sending,
      viewChatId,
      viewId,
      cancelVoiceReply,
      attachedImages,
      attachedDocuments,
      prepareComposerAttachments,
      preferredModel,
      startDiceRollAnimation,
      diceMode,
      t,
      roomCreated,
      beginSend,
      reconcileSend,
      typingIdentity,
      removeSent,
      restoreSent,
      composerBusyRef,
      manualVoiceRef,
      conversationCaptionRef,
      voicePreviewRef,
      textareaRef,
      voiceRequests,
      currentAvatarStateRef,
    ],
  );

  const handleQuestionnaireSubmit = useCallback(
    async (submission: QuestionnaireSubmission) => {
      if (!viewChatId || sending) throw new Error('chat_busy');
      const chatId = viewChatId;
      const form = JSON.parse(submission.schema);
      const response = { ...submission, questionnaire: form };
      const tempId = -Date.now();
      const text = questionnaireAnswerText(form, submission.answers);
      beginSend(
        chatId,
        {
          id: tempId,
          role: 'user',
          user_id: userId,
          content: text,
          created_at: Math.floor(Date.now() / 1000),
          questionnaire_response: response,
        },
        typingIdentity,
      );
      try {
        await api.sendQuestionnaireTrigger({
          viewId,
          text,
          chatId,
          questionnaire_submission: submission,
          displayManifest: getAvatarManifest(),
          currentDisplayState: currentAvatarStateRef.current,
          preferredModel,
          userOnly: roomCreated,
        });
      } catch (error) {
        // On lost acknowledgement, reconcile with persisted history before allowing a retry.
        const saved = await api.getMessages(chatId, 100, 0).catch(() => null);
        const persisted = saved?.messages.find(
          (m) =>
            m.user_id === userId &&
            m.questionnaire_response?.source_message_id === submission.source_message_id &&
            m.questionnaire_response.source_variant_index === submission.source_variant_index &&
            m.questionnaire_response.form_id === submission.form_id &&
            m.questionnaire_response.schema === submission.schema,
        );
        reconcileSend(chatId, tempId, persisted);
        if (!persisted) throw error;
      }
    },
    [
      typingIdentity,
      viewChatId,
      viewId,
      sending,
      userId,
      preferredModel,
      roomCreated,
      beginSend,
      reconcileSend,
      currentAvatarStateRef,
    ],
  );

  // Keep the shared form data stable when unrelated UI changes.
  const questionnaireResponses = useMemo(
    () =>
      messages.flatMap((message) =>
        message.id > 0 &&
        message.role === 'user' &&
        message.user_id === userId &&
        message.questionnaire_response
          ? [message.questionnaire_response]
          : [],
      ),
    [messages, userId],
  );
  const questionnaires = useMemo(
    () => ({
      scope: composerScope,
      responses: questionnaireResponses,
      disabled: sending || switchingVariantId !== null,
      onSubmit: handleQuestionnaireSubmit,
    }),
    [composerScope, questionnaireResponses, sending, switchingVariantId, handleQuestionnaireSubmit],
  );

  const [regenHintMsgId, setRegenHintMsgId] = useState<number | null>(null);
  const handleOpenRegenHint = useCallback((messageId: number) => setRegenHintMsgId(messageId), []);
  const handleCloseRegenHint = useCallback(() => setRegenHintMsgId(null), []);
  const handleRegenerate = useCallback(
    async (assistantMsgId: number, hint?: string) => {
      if (!viewChatId || sending || (hint !== undefined && !hint.trim()) || notifyIfUpdating())
        return;
      if (hint !== undefined) handleCloseRegenHint();
      // Read on demand so streaming tokens don't replace the handler on every row.
      const current = messagesRef.current;
      const idx = current.findIndex((message) => message.id === assistantMsgId);
      if (idx < 0) return;
      const original = current[idx];
      let userText = '';
      for (let i = idx - 1; i >= 0; i--) {
        if (current[i].role === 'user') {
          userText = current[i].content;
          break;
        }
      }
      if (!userText) return;

      // The original stays in the list until the first piece of activity.
      streams.regenerating.set(viewChatId, original);
      setSending(true);
      setTypingIdentity(null);
      setShowTyping(false);
      armSendWatchdog(viewChatId);
      const delivered = await api
        .sendChatTrigger({
          viewId,
          text: userText,
          chatId: viewChatId,
          displayManifest: getAvatarManifest(),
          currentDisplayState: currentAvatarStateRef.current,
          preferredModel,
          regenerate_hint: hint?.trim(),
          skip_user_history: true,
          regenerate_from_history: true,
          regenerate_message_id: assistantMsgId,
          dice_mode: diceMode,
          agentId: original.agent_id ?? undefined,
        })
        .catch(() => false);
      if (!delivered && streams.regenerating.get(viewChatId) === original) {
        clearSendWatchdog(viewChatId);
        streams.regenerating.delete(viewChatId);
        setSending(false);
        toast.error(t('chat.connectionLostBeforeSend'));
      }
    },
    [
      streams,
      handleCloseRegenHint,
      notifyIfUpdating,
      viewChatId,
      viewId,
      sending,
      messagesRef,
      currentAvatarStateRef,
      preferredModel,
      diceMode,
      t,
      armSendWatchdog,
      clearSendWatchdog,
      setSending,
      setShowTyping,
      setTypingIdentity,
    ],
  );

  return {
    handleSend,
    questionnaires,
    handleRegenerate,
    regenHintMsgId,
    handleOpenRegenHint,
    handleCloseRegenHint,
  };
}
