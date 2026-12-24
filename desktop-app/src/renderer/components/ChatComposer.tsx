import { useChatWindow } from '../lib/chat-window-context';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode, type Ref } from 'react';
import { AnimatePresence, motion, useReducedMotion, useSpring, useTransform } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import type { AppearanceDiceMode, AppearanceDiceStatus } from '../../main/appearance-shell-types';
import { formatSize, type DocumentItem, type ImageItem } from '../lib/attachment-files';
import type { ChatLayout } from '../lib/chat-layout-schema';
import type { DesktopChatAtom } from '../lib/desktop-chat-view';
import { BackgroundActivityManager } from './BackgroundActivityManager';
import { ChatComposerDock, ChatComposerRow } from './ChatComposerDock';
import { preloadAttachments } from './ChatDialogs';
import { ChatDraft } from './ChatDraft';
import { FollowupAction } from './ChatFollowupQueue';
import { ConfirmationCommentInput, ConfirmationQueue, type ConfirmationComposer } from './ConfirmationCard';
import { Icon } from './Icon';
import { preloadOnIntent } from './LazyView';
import { QuotaWidget } from './QuotaWidget';
import s from '../pages/ChatPage.module.scss';

// Keep native file drops from navigating away even when no chat is selected.
export function useComposerDrop(canDropFiles: boolean, onDropFiles: (files: FileList) => void) {
  const window = useChatWindow();
  const [draggingFiles, setDraggingFiles] = useState(false);
  useEffect(() => {
    const containsFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files');
    const handleWindowDragOver = (event: DragEvent) => {
      if (!containsFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    };
    const clearWindowDrag = (event: DragEvent) => {
      if (containsFiles(event)) event.preventDefault();
      setDraggingFiles(false);
    };

    window.addEventListener('dragover', handleWindowDragOver);
    window.addEventListener('drop', clearWindowDrag);
    window.addEventListener('dragend', clearWindowDrag);
    return () => {
      window.removeEventListener('dragover', handleWindowDragOver);
      window.removeEventListener('drop', clearWindowDrag);
      window.removeEventListener('dragend', clearWindowDrag);
    };
  }, []);

  const handleFileDrag = (event: React.DragEvent) => {
    if (!canDropFiles || !event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    setDraggingFiles(true);
  };

  return {
    active: draggingFiles && canDropFiles,
    handlers: {
      onDragEnter: handleFileDrag,
      onDragOver: handleFileDrag,
      onDragLeave(event: React.DragEvent) {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDraggingFiles(false);
      },
      onDrop(event: React.DragEvent) {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        setDraggingFiles(false);
        if (canDropFiles) onDropFiles(event.dataTransfer.files);
      },
    },
  };
}

type AttachmentProps = {
  images: ImageItem[];
  documents: DocumentItem[];
  onRemoveImage: (index: number) => void;
  onClearImages: () => void;
  onRemoveDocument: (index: number) => void;
  onClearDocuments: () => void;
};

function AttachmentPreviews({ images, documents, onRemoveImage, onClearImages, onRemoveDocument, onClearDocuments }: AttachmentProps) {
  const { t } = useTranslation();
  return (
    <>
      {images.length > 0 && (
        <div className={s.imagePreviews}>
          {images.map((img, i) => (
            <div key={img.preview} className={s.imagePreviewItem}>
              <img className={s.imagePreviewImg} src={img.preview} alt="" />
              <button className={s.imagePreviewRemove} onClick={() => onRemoveImage(i)}>
                &times;
              </button>
            </div>
          ))}
          <button className={s.imageClearAll} onClick={onClearImages}>
            {t('common.clear')}
          </button>
        </div>
      )}

      {documents.length > 0 && (
        <div className={s.imagePreviews} style={{ flexDirection: 'column', alignItems: 'stretch', gap: 'calc(4px * var(--appearance-density, 1))' }}>
          {documents.map((doc, i) => (
            <div key={i} className={s.docPreviewItem} style={{ display: 'flex', alignItems: 'center', gap: 'calc(6px * var(--appearance-density, 1))', padding: 'calc(4px * var(--appearance-density, 1)) calc(8px * var(--appearance-density, 1))', borderRadius: 'var(--appearance-radius, 6px)', backgroundColor: 'var(--bg-secondary)', fontSize: 'calc(12px * var(--appearance-ui-scale, 1))' }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--accent-icon)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
              </svg>
              <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--text-primary)' }}>
                {doc.filename}
              </span>
              <span style={{ color: 'var(--text-hint)', fontSize: 'calc(11px * var(--appearance-ui-scale, 1))' }}>
                {formatSize(doc.size_bytes)}
              </span>
              <button
                style={{ border: 'none', background: 'transparent', color: 'var(--text-muted)', cursor: 'pointer', fontSize: 'calc(16px * var(--appearance-ui-scale, 1))', padding: "0 calc(4px * var(--appearance-density, 1))", lineHeight: 1 }}
                onClick={() => onRemoveDocument(i)}
                title={t('common.delete')}
              >
                &times;
              </button>
            </div>
          ))}
          <button className={s.imageClearAll} onClick={onClearDocuments}>
            {t('common.clear')}
          </button>
        </div>
      )}
    </>
  );
}

export function ChatComposer({ mode, attachments, confirmations, drop, conversationActive, children }: {
  mode: ChatLayout['composer'];
  attachments: AttachmentProps;
  confirmations: ComponentProps<typeof ConfirmationQueue>;
  drop: ReturnType<typeof useComposerDrop>;
  conversationActive: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <ChatComposerDock mode={mode}>
      <div className={s.composerWrap}>
        <AttachmentPreviews {...attachments} />
        <ChatComposerRow>
          <div className={`${s.composerBody} ${confirmations.items.length ? s.composerWithConfirmations : ''}`}>
            <div className={s.composerReview}>
              <ConfirmationQueue {...confirmations} />
              <ConfirmationCommentInput composer={confirmations.composer} />
            </div>
            <div className={s.inputArea} data-appearance-part={confirmations.items.length ? undefined : 'composer'} {...drop.handlers}>
              {drop.active && (
                <div className={s.composerDropTarget}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 5v14" />
                    <path d="m19 12-7 7-7-7" />
                  </svg>
                  <span>{t('attach.drop')}</span>
                </div>
              )}
              {children}
            </div>
          </div>
        </ChatComposerRow>
        <div className={s.composerFootnote}>
          <span>{conversationActive ? '' : t('chat.composer.keyboardHint', { defaultValue: 'Enter to send · Shift + Enter for a new line' })}</span>
          <QuotaWidget variant="caption" />
        </div>
      </div>
    </ChatComposerDock>
  );
}

function DictationPreview({ text }: { text: string }) {
  const end = useRef<HTMLSpanElement>(null);
  const target = useRef<number>(undefined);
  const reduced = useReducedMotion();
  const hidden = reduced ? { opacity: 0 } : { y: 10, rotate: -14, opacity: 0 };

  // Keep the pointer's velocity when a partial transcript replaces the previous one.
  const x = useSpring(0, { stiffness: 96, damping: 16.5, restDelta: 0.1, restSpeed: 1 });
  // Lean toward the word, then let the tail swing past the tip as the gap closes.
  const lean = useTransform(x, position => Math.max(-19, Math.min(19, ((target.current ?? position) - position) * 1.25)));
  const sway = useSpring(lean, { stiffness: 160, damping: 5.7, restDelta: 0.15, restSpeed: 1 });

  const follow = useCallback(() => {
    if (!end.current) return;
    const left = end.current.offsetLeft;
    if (reduced) x.jump(left);
    else if (target.current !== left) {
      if (target.current === undefined) x.jump(left - 18);
      x.set(left);
    }
    target.current = left;
  }, [reduced, x]);

  useLayoutEffect(follow, [follow, text]);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(follow);
    observer.observe(end.current!.parentElement!);
    return () => observer.disconnect();
  }, [follow]);

  return (
    <span>
      {text}<span ref={end} aria-hidden="true" />
      <motion.span className={s.voicePointer} style={{ x }} aria-hidden="true"
        initial={hidden}
        animate={{ y: 0, rotate: 0, opacity: 1 }}
        transition={{ duration: 0.46, ease: [0.22, 0.8, 0.28, 1], opacity: { duration: 0.3 } }}
        exit={{ ...hidden, transition: { duration: 0.36, ease: 'easeInOut' } }}>
        <motion.span style={{ display: 'block', originX: 0.4, originY: 0, rotate: reduced ? 0 : sway }}>
          <Icon name="pointer" size={16} />
        </motion.span>
      </motion.span>
    </span>
  );
}

export function ChatConversationBar({
  meterRef, captionRef, status, voicePartial, muted, micLabel, endLabel, onToggleMic, onEnd,
}: {
  meterRef: Ref<SVGSVGElement>;
  captionRef: Ref<HTMLDivElement>;
  status: string;
  voicePartial: string;
  muted: boolean;
  micLabel: string;
  endLabel: string;
  onToggleMic: () => void;
  onEnd: () => void;
}) {
  return (
    <div className={s.conversationBar}>
      <svg ref={meterRef} className={s.conversationMeter} width="22" height="22" viewBox="0 0 24 24"
        stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
        <path d="M12 2v20" />
        <path d="M7 5v14 M17 5v14" />
        <path d="M3 9v6 M21 9v6" />
      </svg>
      <div ref={captionRef} className={s.conversationCaption}>
        <strong role="status">{status}</strong>
        {voicePartial && <output>{voicePartial}</output>}
      </div>
      <FollowupAction icon={muted ? 'micOff' : 'mic'} label={micLabel} onClick={onToggleMic} />
      <FollowupAction icon="hangUp" label={endLabel} onClick={onEnd} />
    </div>
  );
}

export function ChatVoiceControls({
  conversationActive, canStartConversation, commenting, sending, voiceRequesting, isRecording, isTranscribing,
  hasRecorder, onToggleConversation, onToggleRecording,
}: {
  conversationActive: boolean;
  canStartConversation: boolean;
  commenting: boolean;
  sending: boolean;
  voiceRequesting: boolean;
  isRecording: boolean;
  isTranscribing: boolean;
  hasRecorder: boolean;
  onToggleConversation: () => void;
  onToggleRecording: () => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      {(conversationActive || (canStartConversation && !commenting)) && (
        <button
          type="button"
          className={s.conversationIcon}
          title={t('chat.composer.voiceConversation')}
          aria-label={t('chat.composer.voiceConversation')}
          aria-pressed={conversationActive}
          disabled={!conversationActive && (sending || voiceRequesting || isRecording || isTranscribing)}
          onClick={onToggleConversation}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 10v4m4-8v12m5-16v20m5-16v12m4-8v4" />
          </svg>
        </button>
      )}
      <button
        type="button"
        className={isTranscribing || voiceRequesting ? s.micIconTranscribing : isRecording ? s.micIconRecording : s.micIcon}
        aria-label={t('chat.composer.dictate')}
        title={t('chat.composer.dictate')}
        aria-pressed={isRecording}
        disabled={conversationActive || commenting || (isTranscribing && !hasRecorder)}
        onClick={onToggleRecording}
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none"
          stroke={isRecording ? 'var(--color-error)' : isTranscribing || voiceRequesting ? 'var(--accent)' : 'currentColor'}
          strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
          <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
          <path d="M12 19v4M8 23h8" />
        </svg>
      </button>
    </>
  );
}

function ComposerDice({ status, mode, rolling, value, onCycle }: {
  status: AppearanceDiceStatus;
  mode: AppearanceDiceMode;
  rolling: boolean;
  value: number | null;
  onCycle: () => void;
}) {
  const { t } = useTranslation();
  const [modifier, title] =
    status === 'rolling' ? [s.diceRolling, t('chat.dice.rolling')]
    : status === 'crit' ? [s.diceRollCrit, `Критический успех! (${value})`]
    : status === 'success' ? [s.diceRollSuccess, `Успех (${value})`]
    : status === 'fail' ? [s.diceRollFail, `Неудача (${value})`]
    : status === 'crit_fail' ? [s.diceRollCritFail, `Критический провал! (${value})`]
    : mode === 'always_one' ? [s.diceRollForceFail, t('chat.dice.alwaysOneTitle')]
    : mode === 'always_twenty' ? [s.diceRollForceCrit, t('chat.dice.alwaysTwentyTitle')]
    : [s.diceRollIdle, t('chat.dice.normalTitle')];

  return (
    <div className={`${s.diceRoll} ${modifier}`} onClick={onCycle} style={{ cursor: 'pointer' }} title={title}>
      {rolling || value !== null ? value : mode === 'always_one' ? '1' : mode === 'always_twenty' ? '20' : '🎲'}
    </div>
  );
}

export function ChatComposerTools({ chatId, dice, allowImages, onAttach }: {
  chatId: number;
  dice?: ComponentProps<typeof ComposerDice>;
  allowImages: boolean;
  onAttach: () => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      {dice && <ComposerDice {...dice} />}
      <button type="button" className={s.inputIcon} {...preloadOnIntent(preloadAttachments)} onClick={onAttach}
        aria-label={t('attach.title')} title={t('attach.title')}>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          {allowImages ? (
            <path d="M21.44 11.05l-9.19 9.19a6 6 0 01-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
          ) : (
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z M14 2v6h6 M8 13h8 M8 17h8" />
          )}
        </svg>
      </button>

      <BackgroundActivityManager chatId={chatId} />
    </>
  );
}

export function ChatComposerInput({
  draft, textareaRef, voicePreview, voicePreviewRef, confirmation, hasConfirmations, hasAttachments,
  sending, canFollowUp, canQueue, onPaste, onKeyDown, onQueue, onStop, onSubmit,
}: {
  draft: DesktopChatAtom<string>;
  textareaRef: Ref<HTMLTextAreaElement>;
  voicePreview: string;
  voicePreviewRef: Ref<HTMLOutputElement>;
  confirmation: ConfirmationComposer;
  hasConfirmations: boolean;
  hasAttachments: boolean;
  sending: boolean;
  canFollowUp: boolean;
  canQueue: boolean;
  onPaste: React.ClipboardEventHandler<HTMLTextAreaElement>;
  onKeyDown: React.KeyboardEventHandler<HTMLTextAreaElement>;
  onQueue: () => void;
  onStop: () => void;
  onSubmit: () => void;
}) {
  const { t } = useTranslation();
  const { comment, busy } = confirmation;
  const activeDraft = comment?.draft ?? draft;
  return (
    <ChatDraft draft={activeDraft}>{input => {
      const hasDraft = Boolean(input.trim() || hasAttachments);
      const sendDisabled = comment
        ? !input.trim() || busy
        : canFollowUp ? !hasDraft || !canQueue : !hasDraft;
      return <>
        <div className={s.composerInputSlot} data-preview={voicePreview ? true : undefined}>
          <textarea
            ref={textareaRef}
            data-appearance-part={hasConfirmations ? undefined : 'composer-input'}
            className={s.textarea}
            value={input}
            onChange={event => activeDraft.set(event.target.value)}
            onKeyDown={onKeyDown}
            onPaste={comment ? undefined : onPaste}
            placeholder={comment ? t('review.commentPlaceholder') : t('chat.composer.placeholder')}
            rows={1}
            disabled={!!comment && busy}
            readOnly={!comment && sending && !canFollowUp && !hasConfirmations}
          />
          <AnimatePresence>
            {voicePreview && (
              <output ref={voicePreviewRef} className={s.voicePartial} aria-live="polite">
                <DictationPreview text={voicePreview} />
              </output>
            )}
          </AnimatePresence>
        </div>

        {canFollowUp && hasDraft && <div className={s.followupComposeActions}>
          <FollowupAction icon="queue" label={t('chat.composer.queue')} showLabel disabled={!canQueue} onClick={onQueue} />
        </div>}
        {sending && !comment && (
          <button
            type="button"
            className={s.sendIcon}
            aria-label={t('chat.composer.stopResponse')}
            onClick={onStop}
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor">
              <rect x="6" y="6" width="12" height="12" rx="2" />
            </svg>
          </button>
        )}
        {(!sending || comment || canFollowUp) && (
          <button type="button" className={s.sendIcon} data-appearance-part={hasConfirmations ? undefined : 'send-button'} aria-label={t('common.send')} disabled={sendDisabled} onClick={onSubmit}>
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="22" y1="2" x2="11" y2="13" />
              <polygon points="22 2 15 22 11 13 2 9 22 2" />
            </svg>
          </button>
        )}
      </>;
    }}</ChatDraft>
  );
}
