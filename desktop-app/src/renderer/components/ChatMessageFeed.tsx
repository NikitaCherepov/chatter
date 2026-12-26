import { Loader } from './Loader';
import { ChatVideoWallpaper } from './VideoWallpaper';
import { AnimatePresence } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import * as api from '../lib/api';
import { canEditChatMessage } from '../lib/appearance-message-actions';
import { startsMessageDay, messageDate, fullMessageDate } from '../lib/message-dates';
import type { useChatDelivery } from '../lib/use-chat-delivery';
import type { useChatHistory } from '../lib/use-chat-history';
import type { useChatMessageActions } from '../lib/use-chat-message-actions';
import type { useChatSend } from '../lib/use-chat-send';
import type { useChatRoom } from '../lib/useChatRoom';
import { MessageActionsMenu, type useChatContextMenus } from './ChatContextMenus';
import type { useChatDialogs } from './ChatDialogs';
import { MessageItem } from './ChatMessageItem';
import { ChatMessagesScroll } from './ChatMessagesScroll';
import { MessageAvatar } from './MessageAvatar';
import type { SetDisplayStatePayload } from './PixelAvatar';
import { VirtualMessage } from './VirtualMessage';
import s from '../pages/ChatPage.module.scss';

type MacroSuggestion = { title: string; description?: string; commands: string[] };

type FeedProps = {
  chatId: number;
  user: Pick<api.AuthResponse['user'], 'id' | 'telegram_linked'> | null;
  locale: string;
  showTokens: boolean;
  history: ReturnType<typeof useChatHistory>;
  delivery: Pick<ReturnType<typeof useChatDelivery>, 'showTyping' | 'typingIdentity' | 'streamingMsgId' | 'streamingState'>;
  sending: boolean;
  regeneratingId?: number;
  ttsPlayingId: number | null;
  avatar: { state: SetDisplayStatePayload | null; personaImageUrl: string | null };
  roomState: Pick<ReturnType<typeof useChatRoom>, 'sidebar' | 'otherRoomHumans' | 'canRegenerateMessage'>;
  menus: Pick<ReturnType<typeof useChatContextMenus>, 'messageAnchor' | 'closeMsgMenu' | 'handleMsgKebabClick'>;
  dialogs: Pick<ReturnType<typeof useChatDialogs>, 'openMessageImage' | 'openAttachment' | 'requestImageDelete'>;
  messageActions: ReturnType<typeof useChatMessageActions>;
  send: Omit<ReturnType<typeof useChatSend>, 'handleSend'>;
  macros: { items: MacroSuggestion[]; onDismiss: (index: number) => void };
};

export function ChatMessageFeed({
  chatId, user, locale, showTokens, history, delivery, sending, regeneratingId, ttsPlayingId,
  avatar, roomState, menus, dialogs, messageActions, send, macros,
}: FeedProps) {
  const { t } = useTranslation();
  const {
    messages, visibleMessages, setMessages, messagesScrollRef, historyReady, loadingMessages,
    loadingOlderMessages, olderMessagesError, loadOlderMessages, hiddenMessagesCount, hasMoreMessages,
    showMoreHidden, contextSummary, contextSummaryInsertMessageId, chatFind, highlightedMessageId,
    highlightedMessageQuery, openMessageLink,
  } = history;
  const { showTyping, typingIdentity, streamingMsgId, streamingState } = delivery;
  const { canRegenerateMessage, otherRoomHumans } = roomState;
  const roomMembers = roomState.sidebar.room.members;
  const { messageAnchor, closeMsgMenu, handleMsgKebabClick } = menus;
  const { openMessageImage, openAttachment, requestImageDelete } = dialogs;
  const { questionnaires, handleRegenerate, regenHintMsgId, handleOpenRegenHint, handleCloseRegenHint } = send;
  const {
    editingMsgId, editingDraft, editingWidth, openReasoningId, openToolCallsId,
    switchingVariantId, forking,
    handleDeleteMessage, handleStartEdit, handleSaveEdit, handleCancelEdit,
    handleForkFromMessage, handleActivateVariant, handleCopyMessage, handleDownloadDocx, handleSendToTelegram,
    handleDeleteAttachment, handleDownloadImage, handleToggleReasoning, handleToggleToolCalls,
  } = messageActions;

  const last = messages.at(-1);
  const lastAssistantId = last?.role === 'assistant' ? last.id : null;
  const liveAvatarMessageId = messages.findLast(message => message.role === 'assistant')?.id ?? null;
  const msgMenuId = messageAnchor?.id ?? null;
  const menuMessage = msgMenuId === null ? undefined : messages.find((message) => message.id === msgMenuId);
  const canEditMenuMessage = canEditChatMessage(menuMessage, user?.id);

  return (
    <>
      <div className={s.messageViewport}>
      <ChatVideoWallpaper chatId={chatId} />
      <ChatMessagesScroll
        ref={messagesScrollRef}
        className={s.messages}
        contentClassName={s.messagesContent}
        decoration={<div data-effect-content="" aria-hidden="true" inert />}
        resetKey={chatId}
        virtualize
        onReachStart={!loadingMessages && !loadingOlderMessages && !olderMessagesError
          && (hiddenMessagesCount > 0 || hasMoreMessages) ? showMoreHidden : undefined}
        positionScope={`${api.API_BASE}:${user?.id ?? ''}`}
        ready={historyReady}
      >
        {loadingMessages && (
          <div className={s.loadingRow}><Loader inline>{t('chat.messages.loading')}</Loader></div>
        )}
        {!loadingMessages && (loadingOlderMessages || olderMessagesError) && (
          <div className={`${s.loadingRow} ${s.historyStatus}`} role={olderMessagesError ? 'alert' : undefined}>
            {olderMessagesError ? <>
              <span>{t('chat.messages.loadOlderFailed')}</span>
              <button className={s.loadOlderBtn} onClick={() => { void loadOlderMessages(); }}>
                {t('common.tryAgain')}
              </button>
            </> : <Loader inline>{t('chat.messages.loading')}</Loader>}
          </div>
        )}
        {visibleMessages.map((msg, index) => (
          <VirtualMessage
            key={msg.streamRenderKey ?? msg.id}
            id={msg.id}
            revision={msg}
            keepMounted={msg.id === streamingMsgId || msg.id === liveAvatarMessageId || msg.id === editingMsgId
              || msg.id === regenHintMsgId || msg.id === msgMenuId
              || msg.id === openReasoningId || msg.id === openToolCallsId
              || msg.id === switchingVariantId || msg.id === ttsPlayingId
              || Boolean(msg.images?.length || msg.attachments?.length || msg.questionnaire_response)
              || /(?:`{3,}|~{3,})[ \t]*(?:interactive|jsx|tsx|html|questionnaire|chart|diagram)\b/i.test(msg.content)}
          >
            {startsMessageDay(msg.created_at, visibleMessages[index - 1]?.created_at) && (
              <div className={s.messageDay} role="separator" aria-label={messageDate(msg.created_at, locale)}>
                <time dateTime={new Date(msg.created_at * 1000).toISOString()} title={fullMessageDate(msg.created_at, locale)}>{messageDate(msg.created_at, locale)}</time>
              </div>
            )}
            {contextSummary && msg.id === contextSummaryInsertMessageId && (
              <section className={s.contextSummaryCard} aria-label={t('chat.contextSummary.title')}>
                <div className={s.contextSummaryHeader}>
                  <span>{t('chat.contextSummary.title')}</span>
                  <span className={s.contextSummaryMeta}>
                    {t('chat.contextSummary.meta', {
                      count: contextSummary.source_message_count,
                      model: contextSummary.model_name || t('chat.model.automatic'),
                    })}
                  </span>
                </div>
                <div className={s.contextSummaryContent}>{contextSummary.content}</div>
              </section>
            )}
            <MessageItem
              msg={msg}
              questionnaires={msg.role === 'assistant' && msg.content?.includes('questionnaire') ? questionnaires : undefined}
              authorName={msg.role === 'user' && msg.user_id && msg.user_id !== user?.id
                ? (roomMembers.find((member) => member.user_id === msg.user_id)?.name || `#${msg.user_id}`)
                : undefined}
              isOwnUser={msg.role !== 'user' || !msg.user_id || msg.user_id === user?.id}
              userPersonaImageUrl={avatar.personaImageUrl}
              isLastAssistant={msg.id === lastAssistantId}
              isLiveAvatar={msg.id === liveAvatarMessageId}
              avatarState={avatar.state}
              chatId={chatId}
              canRegenerate={canRegenerateMessage(msg)}
              isTtsPlaying={ttsPlayingId === msg.id}
              isReasoningOpen={openReasoningId === msg.id}
              isToolCallsOpen={openToolCallsId === msg.id}
              isGenerating={msg.id === streamingMsgId && sending}
              isRegenHintOpen={regenHintMsgId === msg.id}
              isEditing={editingMsgId === msg.id}
              isRegenerating={sending && regeneratingId === msg.id}
              searchHighlightQuery={
                chatFind.messageId === msg.id
                  ? chatFind.query
                  : highlightedMessageId === msg.id
                    ? highlightedMessageQuery
                    : ''
              }
              streamingState={msg.id === streamingMsgId ? streamingState : 'idle'}
              editingDraft={editingDraft}
              editingWidth={editingMsgId === msg.id ? editingWidth : undefined}
              sending={sending}
              showTokens={showTokens}
              resolveImageUrl={api.resolveImageUrl}
              onSetMessages={setMessages}
              onMessageLink={openMessageLink}
              onSetViewerImageSrc={openMessageImage}
              onOpenAttachment={openAttachment}
              onDownloadImage={handleDownloadImage}
              onToggleReasoning={handleToggleReasoning}
              onToggleToolCalls={handleToggleToolCalls}
              onRegenerate={handleRegenerate}
              onCopyMessage={handleCopyMessage}
              onOpenRegenHint={handleOpenRegenHint}
              onCloseRegenHint={handleCloseRegenHint}
              onRegenerateWithHint={handleRegenerate}
              onActivateVariant={handleActivateVariant}
              variantSwitching={switchingVariantId === msg.id}
              onMsgKebabClick={handleMsgKebabClick}
              onSaveEdit={handleSaveEdit}
              onCancelEdit={handleCancelEdit}
              onDeleteAttachment={handleDeleteAttachment}
              onDeleteImage={requestImageDelete}
            />
          </VirtualMessage>
        ))}
        {showTyping && (
          <div className={`${s.messageGroup} ${s.messageGroupAssistant}`}>
            <div className={s.messageLayout}>
              <MessageAvatar
                visible={typingIdentity !== null}
                imageUrl={typingIdentity?.imageUrl ? api.resolveImageUrl(typingIdentity.imageUrl, 128) : null}
                pixelated={!typingIdentity?.imageUrl}
                live={liveAvatarMessageId === null}
                thinking={sending && !typingIdentity?.imageUrl}
                chatId={chatId}
                state={avatar.state}
                alt={typingIdentity?.name || 'Chatter'}
              />
              <div className={s.messageColumn}>
                <div className={s.metaRow}><span className={s.messageIdentity}><span className={s.assistantName}>{typingIdentity?.name || 'Chatter'}</span><span>{streamingState === 'reasoning' ? t('chat.message.reasoning') : t('chat.message.typing')}</span></span></div>
                <div className={s.bubble}>
                  <div className={`${s.typingDots} ${streamingState === 'reasoning' ? s.typingDotsStreaming : ''}`}>
                    <span className={s.dot} />
                    <span className={s.dot} />
                    <span className={s.dot} />
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
        {macros.items.map((macro, index) => (
          <MacroSuggestionCard key={index} macro={macro} onDismiss={() => macros.onDismiss(index)} />
        ))}
      </ChatMessagesScroll>
      </div>

      <AnimatePresence>
        {messageAnchor && menuMessage && (
          <MessageActionsMenu key={messageAnchor.id} anchor={messageAnchor}
            telegramLinked={Boolean(user?.telegram_linked)} canFork={otherRoomHumans.length === 0} forking={forking}
            canEdit={canEditMenuMessage} hasQuestionnaireResponse={!!menuMessage.questionnaire_response}
            onCopy={handleCopyMessage} onDownload={handleDownloadDocx} onSendToTelegram={handleSendToTelegram}
            onFork={handleForkFromMessage} onEdit={handleStartEdit} onDelete={handleDeleteMessage}
            onClose={closeMsgMenu} />
        )}
      </AnimatePresence>
    </>
  );
}

function MacroSuggestionCard({ macro, onDismiss }: { macro: MacroSuggestion; onDismiss: () => void }) {
  const { t } = useTranslation();

  async function save() {
    try {
      await api.apiFetch('/api/v1/macros', {
        method: 'POST',
        body: JSON.stringify({
          title: macro.title,
          description: macro.description || '',
          commands: macro.commands,
          enabled: true,
          pinned: false,
        }),
      });
      toast.success(t('chat.toasts.macroSaved'));
      onDismiss();
    } catch {
      toast.error(t('chat.toasts.macroSaveFailed'));
    }
  }

  return (
    <div className={s.suggestMacroCard}>
      <div className={s.suggestMacroHeader}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent-icon)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="16 18 22 12 16 6" />
          <polyline points="8 6 2 12 8 18" />
        </svg>
        <span className={s.suggestMacroTitle}>{t('chat.macro.title')}</span>
        <button
          className={s.suggestMacroClose}
          onClick={onDismiss}
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>
      <div className={s.suggestMacroName}>{macro.title}</div>
      {macro.description && (
        <div className={s.suggestMacroDesc}>{macro.description}</div>
      )}
      <div className={s.suggestMacroCommands}>
        {macro.commands.map((cmd, i) => (
          <code key={i} className={s.suggestMacroCmd}>{cmd}</code>
        ))}
      </div>
      <div className={s.suggestMacroActions}>
        <button className={s.suggestMacroSaveBtn} onClick={save}>
          {t('chat.macro.save')}
        </button>
        <button className={s.suggestMacroDismissBtn} onClick={onDismiss}>
          {t('common.reject')}
        </button>
      </div>
    </div>
  );
}
