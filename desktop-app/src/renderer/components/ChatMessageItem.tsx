import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, animate as animateValue } from 'framer-motion';
import type * as api from '../lib/api';
import type { ChatPageMessage } from '../lib/chat-message-events';
import type { DesktopChatAtom } from '../lib/desktop-chat-view';
import type { MessageLink } from '../lib/message-links';
import { fullMessageDate, messageClock } from '../lib/message-dates';
import { messageImageAttachments } from '../lib/message-media';
import { splitWorkContent } from '../lib/work-log-content';
import { IntuitionDisclosure } from './IntuitionDisclosure';
import { MarkdownRenderer } from './MarkdownRenderer';
import { MessageAvatar } from './MessageAvatar';
import { MessageEditor, RegenerationHint } from './MessageEditors';
import { MessageSpeechActions } from './MessageSpeechActions';
import type { SetDisplayStatePayload } from './PixelAvatar';
import { PopoverSurface } from './PopoverSurface';
import { QuestionnaireResult, type QuestionnaireContextValue } from './Questionnaire';
import { ReasoningDisclosure } from './ReasoningDisclosure';
import { WorkLog } from './WorkLog';
import s from '../pages/ChatPage.module.scss';

const splitTextUnits = (value: string): string[] => {
  const Segmenter = (Intl as typeof Intl & {
    Segmenter?: new (locale?: string | string[], options?: { granularity: 'grapheme' }) => {
      segment: (input: string) => Iterable<{ segment: string }>;
    };
  }).Segmenter;

  if (Segmenter) {
    const segmenter = new Segmenter(undefined, { granularity: 'grapheme' });
    return Array.from(segmenter.segment(value), ({ segment }) => segment);
  }

  return Array.from(value);
};

const interpolateVariantText = (from: string[], to: string[], progress: number): string => {
  if (progress >= 1) return to.join('');

  const overlapLength = Math.min(from.length, to.length);
  const replacedLength = Math.floor(overlapLength * progress);
  const sharedPart = [
    ...to.slice(0, replacedLength),
    ...from.slice(replacedLength, overlapLength),
  ];

  if (from.length > overlapLength) {
    const remainingOldTailLength = Math.ceil((from.length - overlapLength) * (1 - progress));
    return [
      ...sharedPart,
      ...from.slice(overlapLength, overlapLength + remainingOldTailLength),
    ].join('');
  }

  const visibleNewTailLength = Math.floor((to.length - overlapLength) * progress);
  return [
    ...sharedPart,
    ...to.slice(overlapLength, overlapLength + visibleNewTailLength),
  ].join('');
};


type MessageItemProps = {
  questionnaires?: Omit<QuestionnaireContextValue, 'messageId' | 'variantIndex' | 'content'>;
  msg: ChatPageMessage;
  authorName?: string;
  isOwnUser: boolean;
  userPersonaImageUrl?: string | null;
  isLastAssistant: boolean;
  showAvatar?: boolean;
  isLiveAvatar: boolean;
  avatarState: SetDisplayStatePayload | null;
  chatId: number | null;
  /** False for foreign private agents: regeneration is rejected server-side
   *  and the optimistic UI would remove the message. */
  canRegenerate: boolean;
  isTtsPlaying: boolean;
  isReasoningOpen: boolean;
  isToolCallsOpen: boolean;
  isGenerating: boolean;
  isRegenHintOpen: boolean;
  isEditing: boolean;
  isRegenerating: boolean;
  searchHighlightQuery: string;
  streamingState: 'idle' | 'reasoning' | 'content' | 'done';
  editingDraft: DesktopChatAtom<string>;
  editingWidth?: number;
  sending: boolean;
  showTokens: boolean;
  resolveImageUrl: (url: string, thumbnailWidth?: number) => string;
  onSetMessages: React.Dispatch<React.SetStateAction<api.Message[]>>;
  onMessageLink: (link: MessageLink) => void;
  onSetViewerImageSrc: (src: string, messageId?: number, url?: string) => void;
  onOpenAttachment: (attachment: api.MessageAttachment) => void;
  onDownloadImage: (src: string, fileName?: string) => void;
  onToggleReasoning: (messageId: number) => void;
  onToggleToolCalls: (messageId: number) => void;
  onRegenerate: (messageId: number) => void;
  onCopyMessage: (messageId: number) => void;
  onOpenRegenHint: (messageId: number) => void;
  onCloseRegenHint: () => void;
  onRegenerateWithHint: (messageId: number, hint: string) => void;
  onActivateVariant: (messageId: number, variantIndex: number) => void;
  variantSwitching: boolean;
  onMsgKebabClick: (e: React.MouseEvent, messageId: number) => void;
  onSaveEdit: (messageId: number) => void;
  onCancelEdit: () => void;
  onDeleteAttachment: (messageId: number, filename: string) => void;
  onDeleteImage: (messageId: number, url: string) => void;
};

const renderHighlightedPlainText = (content: string, query: string): React.ReactNode => {
  const terms = [...new Set(
    query.normalize('NFKC').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean),
  )].sort((left, right) => right.length - left.length);
  if (!terms.length) return content;

  const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const matcher = new RegExp(`(${terms.map(escapeRegExp).join('|')})`, 'giu');
  return content.split(matcher).map((part, index) => index % 2 === 1
    ? <mark key={`${index}-${part}`} className={s.messageSearchMark}>{part}</mark>
    : part);
};

export const MessageItem = React.memo(function MessageItem({
  questionnaires,
  msg,
  authorName,
  isOwnUser,
  userPersonaImageUrl,
  isLastAssistant,
  showAvatar = true,
  isLiveAvatar,
  avatarState,
  chatId,
  canRegenerate,
  isTtsPlaying,
  isReasoningOpen,
  isToolCallsOpen,
  isGenerating,
  isRegenHintOpen,
  isEditing,
  isRegenerating,
  searchHighlightQuery,
  streamingState,
  editingDraft,
  editingWidth,
  sending,
  showTokens,
  resolveImageUrl,
  onSetMessages,
  onMessageLink,
  onSetViewerImageSrc,
  onOpenAttachment,
  onDownloadImage,
  onToggleReasoning,
  onToggleToolCalls,
  onRegenerate,
  onCopyMessage,
  onOpenRegenHint,
  onCloseRegenHint,
  onRegenerateWithHint,
  onActivateVariant,
  variantSwitching,
  onMsgKebabClick,
  onSaveEdit,
  onCancelEdit,
  onDeleteAttachment,
  onDeleteImage,
}: MessageItemProps) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || i18n.language;
  const intuition = msg.streamingIntuition ?? msg.usage?.intuition;
  const reasoningOpen = isReasoningOpen;
  const hasReasoning = msg.role === 'assistant' && Boolean(msg.reasoning_content?.trim());
  const isStreamingReasoning = streamingState === 'reasoning';
  const exactAssistantTokens = msg.role === 'assistant'
    ? msg.usage?.aggregate?.completion_tokens
    : undefined;
  const displayedTokenCount = exactAssistantTokens && exactAssistantTokens > 0
    ? exactAssistantTokens
    : msg.token_count;
  const promptImageSrc = msg.role === 'assistant' && msg.prompt_image_url
    ? resolveImageUrl(msg.prompt_image_url, 128)
    : msg.role === 'user' && isOwnUser && userPersonaImageUrl
      ? resolveImageUrl(userPersonaImageUrl, 128)
      : null;
  const activeVariantIndex = msg.variant_index ?? 0;
  const previousVariantIndexRef = useRef(activeVariantIndex);
  const displayedVariantContentRef = useRef(msg.content);
  const [displayedVariantContent, setDisplayedVariantContent] = useState(msg.content);

  useLayoutEffect(() => {
    const variantChanged = previousVariantIndexRef.current !== activeVariantIndex;
    previousVariantIndexRef.current = activeVariantIndex;

    if (msg.role === 'assistant' && isRegenerating) {
      const fromText = displayedVariantContentRef.current;
      const fromUnits = splitTextUnits(fromText);
      let lastRenderedText = fromText;

      const animation = animateValue(0, 1, {
        duration: Math.min(0.65, Math.max(0.28, fromUnits.length / 1200)),
        ease: 'linear',
        onUpdate: (progress) => {
          const nextText = interpolateVariantText(fromUnits, [], progress);
          if (nextText === lastRenderedText) return;
          lastRenderedText = nextText;
          displayedVariantContentRef.current = nextText;
          setDisplayedVariantContent(nextText);
        },
        onComplete: () => {
          displayedVariantContentRef.current = '';
          setDisplayedVariantContent('');
        },
      });

      return () => animation.stop();
    }

    if (msg.role !== 'assistant' || !variantChanged) {
      displayedVariantContentRef.current = msg.content;
      // Stream directly and sync the final text before the first non-streaming paint.
      if (!isGenerating) setDisplayedVariantContent(msg.content);
      return;
    }

    const fromText = displayedVariantContentRef.current;
    const fromUnits = splitTextUnits(fromText);
    const toUnits = splitTextUnits(msg.content);
    const longestTextLength = Math.max(fromUnits.length, toUnits.length);
    const duration = Math.min(0.65, Math.max(0.24, longestTextLength / 1200));
    let lastRenderedText = fromText;

    const animation = animateValue(0, 1, {
      duration,
      ease: 'linear',
      onUpdate: (progress) => {
        const nextText = interpolateVariantText(fromUnits, toUnits, progress);
        if (nextText === lastRenderedText) return;
        lastRenderedText = nextText;
        displayedVariantContentRef.current = nextText;
        setDisplayedVariantContent(nextText);
      },
      onComplete: () => {
        displayedVariantContentRef.current = msg.content;
        setDisplayedVariantContent(msg.content);
      },
    });

    return () => animation.stop();
  }, [activeVariantIndex, isRegenerating, isGenerating, msg.content, msg.role]);

  const speakAction = <MessageSpeechActions message={msg} playing={isTtsPlaying}
    disabled={msg.id <= 0 || isGenerating} className={s.playBtn} playingClassName={s.playBtnPlaying}
    onGenerated={(id, audio) => onSetMessages(previous => previous.map(item => item.id === id
      && (item.variant_index ?? 0) === (msg.variant_index ?? 0) ? { ...item, audio } : item))}/>;
  const regenerateActions = (<>
{isLastAssistant && canRegenerate && (
          <>
            <button className={s.playBtn} onClick={(e) => { e.stopPropagation(); onRegenerate(msg.id); }} title={t('chat.message.regenerate')} disabled={sending}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="23 4 23 10 17 10" />
                <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
              </svg>
            </button>
              <button
                className={`${s.playBtn} ${isRegenHintOpen ? s.regenHintActive : ''}`}
                aria-expanded={isRegenHintOpen}
                onClick={(e) => { e.stopPropagation(); if (isRegenHintOpen) onCloseRegenHint(); else onOpenRegenHint(msg.id); }}
                title={t('chat.message.regenerateWithHint')}
                disabled={sending}
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" />
                </svg>
              </button>
          </>
        )}
  </>);
  const usageStats = (
<span className={s.messageUsageMeta}>
            {showTokens && typeof displayedTokenCount === 'number' && displayedTokenCount > 0 && (
              <span
                className={s.tokenBadge}
                title={exactAssistantTokens && exactAssistantTokens > 0
                  ? t('chat.message.providerTokenUsage')
                  : t('chat.message.localTokenEstimate')}
              >
                {displayedTokenCount} tk
              </span>
            )}
            {showTokens && msg.role === 'assistant' && (msg.usage?.perf?.tokens_per_second ?? 0) > 0 && (
              <>
                <span
                  className={s.tokenBadge}
                  title={t('chat.message.firstTokenLatency', { latency: msg.usage!.perf!.first_token_latency_ms })}
                >
                  {msg.usage!.perf!.first_token_latency_ms > 1000
                    ? `${(msg.usage!.perf!.first_token_latency_ms / 1000).toFixed(1)}s`
                    : `${msg.usage!.perf!.first_token_latency_ms} ms`}
                </span>
                <span
                  className={s.tokenBadge}
                  title={t('chat.message.generationPerf', {
                    latency: msg.usage!.perf!.first_token_latency_ms > 1000
                      ? `${(msg.usage!.perf!.first_token_latency_ms / 1000).toFixed(1)}s`
                      : `${msg.usage!.perf!.first_token_latency_ms} ms`,
                    gen: msg.usage!.perf!.generation_ms > 1000
                      ? `${(msg.usage!.perf!.generation_ms / 1000).toFixed(1)}s`
                      : `${msg.usage!.perf!.generation_ms} ms`,
                    total: msg.usage!.perf!.total_ms > 1000
                      ? `${(msg.usage!.perf!.total_ms / 1000).toFixed(1)}s`
                      : `${msg.usage!.perf!.total_ms} ms`,
                    tps: msg.usage!.perf!.tokens_per_second,
                  })}
                >
                  {msg.usage!.perf!.tokens_per_second} tk/s
                </span>
              </>
            )}
          </span>
  );
  const usageDetails = (
    <div className={s.metaRowRight}>
      {(msg.model_name || (showTokens && ((displayedTokenCount ?? 0) > 0 || (msg.usage?.perf?.tokens_per_second ?? 0) > 0))) && (
        msg.role === 'assistant' ? <div className={s.answerModelStats} title={msg.provider_name || undefined}>
          {msg.model_name && <span className={s.answerModelName}>{msg.model_name}</span>}
          {usageStats}
        </div> : <details className={s.messageUsageDetails}>
          <summary>{displayedTokenCount} tk</summary>
          {usageStats}
        </details>
      )}
    </div>
  );
  const interruption = msg.stream_error || (msg.usage?.generation_interrupted
    ? t('chat.composer.generationInterrupted')
    : msg.usage?.conversation_interrupted && t('chat.composer.conversationInterrupted'));
  const questionnaire = useMemo(() => questionnaires && ({
    ...questionnaires,
    messageId: msg.id,
    variantIndex: msg.variant_index ?? 0,
    content: msg.content,
    disabled: questionnaires.disabled || msg.id <= 0,
  }), [questionnaires, msg.id, msg.variant_index, msg.content]);
  const visibleContent = isGenerating ? msg.content : displayedVariantContent;
  const workContent = splitWorkContent(visibleContent, msg.intermediate_messages);
  const answer = workContent.answer;
  // Use the committed variant, not the partial Markdown shown during the switch animation.
  const topImages = useMemo(() => {
    if (!msg.images?.length) return [];
    const content = isEditing ? '' : splitWorkContent(msg.content, msg.intermediate_messages).answer;
    return messageImageAttachments(msg.images, msg.role, content);
  }, [msg.images, msg.role, msg.content, msg.intermediate_messages, isEditing]);
  const openAnswerImage = useCallback((src: string) => {
    const image = msg.images?.find(item => resolveImageUrl(item.url) === src);
    onSetViewerImageSrc(src, image ? msg.id : undefined, image?.url);
  }, [msg.images, msg.id, resolveImageUrl, onSetViewerImageSrc]);
  const hasAnswerBody = Boolean(answer.trim() || msg.images?.length || msg.attachments?.length || isEditing);
  const showReasoningDots = (isStreamingReasoning || isRegenerating) && !visibleContent && !msg.tool_status;

  return (
    <div
      className={`${s.messageGroup} ${msg.role === 'user' && isOwnUser ? s.messageGroupUser : msg.role === 'assistant' ? s.messageGroupAssistant : ''} ${reasoningOpen || isToolCallsOpen || isRegenHintOpen ? s.messageGroupRaised : ''} ${msg.archived ? s.messageArchived : ''}`}
      data-editing={isEditing || undefined}
      data-last-assistant={isLastAssistant || undefined}
      style={msg.role === 'user' && isOwnUser && isEditing ? { width: editingWidth } : undefined}
      data-message-id={msg.id}
    >
      <div className={s.messageLayout} data-message-layout>
        {showAvatar && <MessageAvatar
          visible={msg.role === 'assistant' || Boolean(promptImageSrc)}
          imageUrl={promptImageSrc}
          pixelated={!promptImageSrc}
          live={msg.role === 'assistant' && isLiveAvatar}
          thinking={msg.role === 'assistant' && isLiveAvatar && sending && !promptImageSrc}
          chatId={chatId}
          state={avatarState}
          alt={msg.role === 'user' ? (authorName ?? t('chat.message.you')) : (msg.prompt_name || 'Chatter')}
        />}
        <div className={s.messageColumn}>
          {interruption && <div className={s.interruptedMessage} role="status">{interruption}</div>}
      <div className={s.metaRow}>
        <div className={s.metaRowLeft}>
        <span className={s.messageIdentity}><span className={s.assistantName} data-appearance-part="message-name">{msg.role === 'user' ? (authorName ?? t('chat.message.you')) : (msg.prompt_name || 'Chatter')}</span><time data-appearance-part="message-time" dateTime={new Date(msg.created_at * 1000).toISOString()} title={fullMessageDate(msg.created_at, locale)}>{messageClock(msg.created_at, locale)}</time>{msg.archived ? t('chat.message.archivedSuffix') : ''}</span>
        </div>
        <button className={s.msgKebabBtn} onClick={(e) => onMsgKebabClick(e, msg.id)} title={t('common.actions')}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
            <circle cx="8" cy="3" r="1.5" />
            <circle cx="8" cy="8" r="1.5" />
            <circle cx="8" cy="13" r="1.5" />
          </svg>
        </button>
      </div>
      {msg.role === 'assistant' && intuition && <IntuitionDisclosure snapshot={intuition} />}
      {(hasReasoning || isStreamingReasoning) && <ReasoningDisclosure
        content={msg.reasoning_content || ''}
        streaming={isStreamingReasoning}
        open={reasoningOpen}
        onToggle={() => onToggleReasoning(msg.id)}
        tokens={showTokens ? msg.reasoning_tokens : undefined}
        onImageClick={onSetViewerImageSrc}
      />}
      {msg.role === 'assistant' && <WorkLog
        chatId={chatId} messageId={msg.id}
        key={`${msg.streamRenderKey ?? msg.id}:${activeVariantIndex}`}
        messages={workContent.messages}
        entries={msg.work_log}
        calls={msg.tool_calls}
        subagents={msg.subagents}
        showTokens={showTokens}
        current={msg.tool_status}
        generating={isGenerating}
        answering={hasAnswerBody}
        onImageClick={onSetViewerImageSrc}
      />}
      <div className={s.bubbleWrap} data-empty-answer={msg.role === 'assistant' && !hasAnswerBody && !showReasoningDots || undefined}>
        <div
          className={msg.role === 'user' && isOwnUser ? s.bubbleUser : s.bubble}
          data-appearance-part={isEditing ? undefined : msg.role === 'user' ? 'message-user'
            : msg.role === 'assistant' && hasAnswerBody ? (isGenerating ? 'message-streaming' : 'message-assistant') : undefined}
          data-sent-text={msg.role === 'user' && isOwnUser && !isEditing && !msg.images?.length && !msg.attachments?.length && !msg.questionnaire_response || undefined}
          data-answer-bubble={msg.role === 'assistant' && hasAnswerBody || undefined}
        >
          {topImages.length > 0 && (
            <div className={s.messageImages}>
              {topImages.map((img, i) => {
                const fullSrc = resolveImageUrl(img.url);
                const thumbSrc = resolveImageUrl(img.url, 560);
                return (
                  <div key={i} className={s.messageImageWrap}>
                    <img data-effect-image className={`${s.messageImage} ${img.type !== 'user_photo' ? s.generatedMessageImage : ''}`} src={thumbSrc} alt={img.type === 'user_photo' ? t('chat.image.photoAlt') : t('chat.image.generatedAlt')} loading="lazy" onClick={() => onSetViewerImageSrc(fullSrc, msg.id, img.url)} />
                    {msg.id > 0 && <button className={s.messageImageDelete} onClick={(e) => { e.stopPropagation(); onDeleteImage(msg.id, img.url); }} title={t('common.delete')}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="3 6 5 6 21 6" />
                        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                      </svg>
                    </button>}
                    <button className={s.messageImageDownload} onClick={(e) => { e.stopPropagation(); onDownloadImage(fullSrc); }} title={t('common.download')}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                        <polyline points="7 10 12 15 17 10" />
                        <line x1="12" y1="15" x2="12" y2="3" />
                      </svg>
                    </button>
                  </div>
                );
              })}
            </div>
          )}
          {msg.attachments && msg.attachments.length > 0 && (
            <div className={s.messageImages}>
              {msg.attachments.map((att, i) => {
                const downloadUrl = att.url ? resolveImageUrl(att.url) : null;
                return (
                  <div
                    key={i}
                    className={s.attachmentCard}
                    role="button"
                    tabIndex={0}
                    onClick={() => onOpenAttachment(att)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        onOpenAttachment(att);
                      }
                    }}
                  >
                    <div className={s.attachmentIcon}>
                      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                        <polyline points="14 2 14 8 20 8" />
                      </svg>
                    </div>
                    <div className={s.attachmentInfo}>
                      <span className={s.attachmentName}>{att.name}</span>
                      <span className={s.attachmentSize}>{att.size_bytes < 1024 * 1024 ? `${(att.size_bytes / 1024).toFixed(1)} KB` : `${(att.size_bytes / (1024 * 1024)).toFixed(1)} MB`}</span>
                    </div>
                    {downloadUrl && (
                      <button className={s.attachmentDownload} onClick={(e) => { e.stopPropagation(); onDownloadImage(downloadUrl, att.name); }} title={t('common.download')}>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                          <polyline points="7 10 12 15 17 10" />
                          <line x1="12" y1="15" x2="12" y2="3" />
                        </svg>
                      </button>
                    )}
                    {msg.id > 0 && att.filename && (
                      <button className={s.attachmentDelete} onClick={(e) => { e.stopPropagation(); onDeleteAttachment(msg.id, att.filename); }} title={t('common.delete')}>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <polyline points="3 6 5 6 21 6" />
                          <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                        </svg>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {isEditing ? (
            <MessageEditor draft={editingDraft} onSave={() => onSaveEdit(msg.id)} onCancel={onCancelEdit} />
          ) : (
            msg.role === 'assistant'
              ? (
                showReasoningDots ? (
                  <div className={`${s.typingDots} ${isStreamingReasoning ? s.typingDotsStreaming : ''}`}>
                    <span className={s.dot} />
                    <span className={s.dot} />
                    <span className={s.dot} />
                  </div>
                ) : (
                  <div className={s.bubbleText} data-assistant-answer><MarkdownRenderer content={answer} highlightQuery={searchHighlightQuery} onImageClick={openAnswerImage} questionnaire={questionnaire} onMessageLink={onMessageLink} deferOffscreen={!isGenerating} /></div>
                )
              )
              : msg.questionnaire_response ? <QuestionnaireResult response={msg.questionnaire_response} onImageClick={onSetViewerImageSrc} />
                : msg.attachments?.length && msg.content === '[Document]' ? null
                : <div className={s.bubbleTextPlain} data-effect-text>{renderHighlightedPlainText(msg.content, searchHighlightQuery)}</div>
          )}
        </div>
      </div>
      {(msg.role === 'assistant' || msg.role === 'user') && !isEditing && <div
        className={`${s.answerToolbar} ${isLastAssistant || isRegenHintOpen || isTtsPlaying ? s.answerToolbarVisible : ''}`}
        data-answer-toolbar
      >
        {!isGenerating && !isRegenerating && msg.id > 0 && <>
          <button type="button" className={s.playBtn} onClick={() => onCopyMessage(msg.id)} title={t('common.copy')}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
            </svg>
          </button>
          {speakAction}
          {msg.role === 'assistant' && regenerateActions}
          {msg.role === 'assistant' && usageDetails}
        </>}
        {/* Keep the popup mounted while the toolbar buttons disappear on submit. */}
        {msg.role === 'assistant' && isLastAssistant && canRegenerate && (
          <>
            {isRegenHintOpen && <div className={s.regenHintOverlay} onClick={onCloseRegenHint} />}
            <AnimatePresence>
              {isRegenHintOpen && (
                <PopoverSurface className={s.regenHintPopup}>
                  <RegenerationHint sending={sending} onClose={onCloseRegenHint}
                    onSubmit={hint => onRegenerateWithHint(msg.id, hint)} />
                </PopoverSurface>
              )}
            </AnimatePresence>
          </>
        )}
      </div>}
      {isLastAssistant && !isRegenerating && (msg.variant_count ?? 1) > 1 && (
        <div className={s.messageVariants} aria-label={t('chat.message.variants')}>
          <button
            type="button"
            className={s.messageVariantButton}
            onClick={() => onActivateVariant(msg.id, (msg.variant_index ?? 0) - 1)}
            disabled={variantSwitching || (msg.variant_index ?? 0) <= 0}
            title={t('chat.message.previousVariant')}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="15 18 9 12 15 6" />
            </svg>
          </button>
          <span>{(msg.variant_index ?? 0) + 1} / {msg.variant_count}</span>
          <button
            type="button"
            className={s.messageVariantButton}
            onClick={() => onActivateVariant(msg.id, (msg.variant_index ?? 0) + 1)}
            disabled={variantSwitching || (msg.variant_index ?? 0) >= (msg.variant_count ?? 1) - 1}
            title={t('chat.message.nextVariant')}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </button>
        </div>
      )}
        </div>
      </div>
    </div>
  );
});
