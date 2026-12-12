import { AnimatedCollapse } from '../components/AnimatedDisclosure';
import { PopoverSurface } from '../components/PopoverSurface';
import {OPEN_WIDGET_SETTINGS_EVENT} from '../lib/widget-arrangement';
import { useNativeWidgetSpeechPublisher } from '../lib/native-widget-speech';
import { MessageSpeechActions } from '../components/MessageSpeechActions';
import {useDesktopChatView,useDesktopChatValue} from '../lib/desktop-chat-view';
import {publicChatRoom} from '../lib/theme-room-requests';
import {useThemeToolSurfaces} from '../lib/theme-tool-surfaces';
import { useChatWorkspace } from '../lib/chat-workspace';
import { ChatWorkspaceBar, ChatWorkspaceTabs } from '../components/ChatWorkspaceTabs';
import { ChatLayoutConfirmation, ChatLayoutPreviewBar, type ChatLayoutProposal } from '../components/ChatLayoutPanel';
import { useChatLayouts } from '../lib/chat-layout-service';
import { useThemeSettings } from '../lib/use-theme-settings';
import {createPortal} from 'react-dom';
import {WidgetsHost} from '../components/WidgetsHost';
import {useRendererRecovery} from '../components/RendererRecovery';
import {useWidgets} from '../lib/widgets';
import {readRuntimeRequest} from '../lib/widget-workspace';
import {useThemeEffectsBridge} from '../lib/use-theme-effects';
import { nativeSettingsTarget } from '../lib/settings-catalog';
import { CHAT_LAYOUT_SIDEBAR_WIDTH, DEFAULT_CHAT_LAYOUT, parseChatLayoutProfile, type ChatLayoutProfile } from '../lib/chat-layout-schema';
import { ChatComposerDock } from '../components/ChatComposerDock';
import { WidgetConfirmation } from '../components/WidgetConfirmation';
import type { WidgetProposal } from '../lib/widget-preview';
import { AppearanceConfirmation, type AppearanceProposal } from '../components/AppearanceConfirmation';
import { AppearanceShell, useCurrentAppearance, useAppearanceShellTheme } from '../components/AppearanceShell';
import { canRunAppearanceAction, canReadAppearanceDocument, type AppearanceBridgeRequest, type AppearanceShellAction, type AppearanceShellState } from '../../main/appearance-shell-types';
import { appearanceMessageActions, canEditChatMessage } from '../lib/appearance-message-actions';
import { parseAppearanceProfile, type AppearanceProfile } from '../lib/appearance-schema';
import { APPEARANCE_APPLIED_EVENT, getAppearancePreview, subscribeAppearancePreview } from '../lib/appearance-runtime';
import { useMessageArrival } from '../lib/use-message-arrival';
import { RUNBOOK_COMMAND_TOOLS_ENABLED } from '../lib/runbook-ui';
import { Icon } from '../components/Icon';
import React, { useEffect, useLayoutEffect, useRef, useState, useCallback, useMemo, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ChatMessageCache, withSubagentTrace } from '../lib/chat-message-cache';
import { useChatPromptKey, useChatPromptSettings } from '../lib/chat-prompt-queries';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, animate as animateValue, motion, useReducedMotion, useSpring, useTransform } from 'framer-motion';
import {
  DndContext,
  DragOverlay,
  closestCenter,
  pointerWithin,
  useDraggable,
  useDroppable,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { toast } from 'sonner';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { VirtualMessage } from '../components/VirtualMessage';
import { VirtualRow, VirtualRowsContext, useVirtualRows } from '../components/VirtualRows';
import { ChatMessagesScroll, type ChatMessagesScrollHandle } from '../components/ChatMessagesScroll';
import { useAuth } from '../lib/auth';
import { useUnreadChats } from '../lib/useUnreadChats';
import * as api from '../lib/api';
import { RoomStreamBuffer, interruptedMessage, type RoomStreamSnapshot } from '../lib/room-stream-buffer';
import { LiveVoiceReply, matchesVoiceOrigin } from '../lib/live-voice-reply';
import { promoteChatInFolder } from '../lib/chat-list-order';
import { loadChatSidebar, CHAT_LIST_PAGE_SIZE, type ChatSectionKey, type ChatSectionPaging } from '../lib/chat-sidebar-service';
import { groupChatsByActivity, activityDay, moveActivityCount, activityGroupCounts } from '../lib/chat-date-groups';
import { generateDocxBlob, generateChatDocxBlob } from '../lib/markdownToDocx';
import { IntuitionDisclosure } from '../components/IntuitionDisclosure';
import { CommandAssessment } from '../components/CommandAssessment';
import type { CommandAssessment as CommandAssessmentData } from '../lib/auto-confirmation-service';
import { MarkdownRenderer } from '../components/MarkdownRenderer';
import { parseMessageLink, type MessageLink } from '../lib/message-links';
import { QuestionnaireResult, type QuestionnaireContextValue } from '../components/Questionnaire';
import { questionnaireAnswerText, type QuestionnaireSubmission } from '../lib/message-questionnaires';
import { EmailBodyPreview } from '../components/EmailBodyPreview';
import { AttachModal, prepareAttachmentFiles } from '../components/AttachModal';
import { isPdfAttachment, isDocxAttachment, isSpreadsheetAttachment, formatTextAttachment, loadAttachmentBytes, sanitizeDocxHtml, readAttachmentPreview, renderAttachmentPage } from '../lib/attachment-preview';
import { selectedFileMime, ALLOWED_IMAGE_FORMATS, ALLOWED_DOC_EXTENSIONS, MAX_DOC_SIZE } from '../lib/attachment-files';
import { RoomInvitesModal } from '../components/RoomInvitesModal';
import {McpConfirmationCard,type McpConfirmation} from '../components/McpConfirmationCard';
import { RejectWithComment } from '../components/RejectWithComment';
import { ConfirmationCard, ConfirmationQueue, confirmationCardId, ConfirmationCommentInput, ConfirmationEmailBody, ConfirmationFileDiff } from '../components/ConfirmationCard';
import { useConfirmationComposer } from '../lib/useConfirmationComposer';
import { useConfirmationBridge } from '../lib/useConfirmationBridge';
import { FileEditDiff } from '../components/FileEditDiff/FileEditDiff';
import type { ImageItem, DocumentItem } from '../components/AttachModal';
import { Select } from '../components/Select';
import { PromptSelector, type PromptOption } from '../components/PromptSelector';
import Slider from '../components/Slider';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { SettingsModal } from '../components/SettingsModal';
import { Tooltip } from '../components/Tooltip';
import { dispatchAvatarState, getAvatarManifest } from '../components/PixelAvatar';
import { MessageAvatar } from '../components/MessageAvatar';
import { BackgroundActivityManager } from '../components/BackgroundActivityManager';
import { WorkLog } from '../components/WorkLog';
import { ReasoningDisclosure } from '../components/ReasoningDisclosure';
import { startsMessageDay, messageClock, messageDate, fullMessageDate } from '../lib/message-dates';
import { splitWorkContent, messageSpeechText } from '../lib/work-log-content';
import { appearanceMessageContent } from '../lib/appearance-message-content';
import { appearanceMessageInfo } from '../lib/appearance-message-info';
import { appearanceContextSummary } from '../lib/appearance-context';
import { appearanceContentReferences, allowedAppearanceImage } from '../lib/appearance-media';
import type { SetDisplayStatePayload } from '../components/PixelAvatar';
import { ToolsPanel, ToolsHeaderButton, ToolsToolbar } from '../components/ToolsPanel';
import { ImageViewerModal } from '../components/ImageViewerModal';
import { QuotaWidget } from '../components/QuotaWidget';
import { MemoryPopover } from '../components/MemoryPopover';
import { ModelSettingsPopover } from '../components/ModelSettingsPopover';
import { openTool, handleDesktopAction, dispatchMapData, emitSuggestMacro, setToolsPanelState } from '../lib/tools';
import { createSpeechRecorder } from '../lib/speechRecorder';
import { ConversationSession } from '../lib/conversation-session';
import { startWakeWordAudioStream, stopWakeWordAudioStream } from '../lib/wakeWordAudio';
import { getWakeWordConfig, getWakeWordEnabled } from '../lib/wakeWordToggle';
import { cleanText, createLiveSpeechPlayback, getTtsSettings, isServerSpeechModel, ttsSpeak, ttsPause, ttsResume, ttsStop, ttsSubscribe, ttsGetPlaybackState, type TtsPlaybackState, playSfx } from '../lib/tts';
import { getSpeechRecognitionLanguage, getSpeechRecognitionSource, prewarmSpeechRecognition } from '../lib/speechRecognition';
import { startStreamingDictation } from '../lib/streaming-dictation';
import { transcribeRecordedAudio } from '../lib/transcription';
import { getRenderPerfBudget, getRenderPerfStep } from '../lib/renderPerf';
import { saveImageFile } from '../lib/saveImageFile';
import {
  DEFAULT_MAX_IMAGE_ATTACHMENTS_TOTAL_BYTES,
} from '../lib/imageCompression';
import s from './ChatPage.module.scss';

function DemoDraggableChat({
  chatId,
  children,
}: {
  chatId: number;
  children: (dragHandleProps: any, isDragging: boolean) => React.ReactNode;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `demo-chat-${chatId}`,
    data: { chatId },
  });

  return (
    <div
      ref={setNodeRef}
      className={`${s.demoDraggableChat} ${isDragging ? s.demoDraggableChatDragging : ''}`}
    >
      {children({ ...attributes, ...listeners }, isDragging)}
    </div>
  );
}

function DemoDroppableFolder({
  folderId,
  children,
}: {
  folderId: number | 'unfiled';
  children: React.ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: `demo-folder-${folderId}`,
    data: { folderId },
  });

  return (
    <div
      ref={setNodeRef}
      className={`${s.demoDropTarget} ${folderId === 'unfiled' ? s.demoUnfiledTarget : ''} ${isOver ? s.demoDropTargetOver : ''}`}
    >
      {children}
    </div>
  );
}

function DemoDraggableRoomParticipant({
  participantId,
  children,
}: {
  participantId: number;
  children: (dragHandleProps: any) => React.ReactNode;
}) {
  const {
    attributes,
    listeners,
    setNodeRef: setDraggableNodeRef,
    isDragging,
  } = useDraggable({
    id: `room-participant-drag-${participantId}`,
    data: { kind: 'agent', participantId },
  });
  const {
    setNodeRef: setDroppableNodeRef,
    isOver,
  } = useDroppable({
    id: `room-participant-drop-${participantId}`,
    data: { kind: 'agent', participantId },
  });

  return (
    <div
      ref={(node) => {
        setDraggableNodeRef(node);
        setDroppableNodeRef(node);
      }}
      className={`${s.roomParticipantCard} ${isDragging ? s.roomParticipantCardDragging : ''} ${isOver && !isDragging ? s.roomParticipantCardDropTarget : ''}`}
    >
      {children({ ...attributes, ...listeners })}
    </div>
  );
}

function DemoDraggableRoomMember({
  memberId,
  children,
}: {
  memberId: number;
  children: (dragHandleProps: any) => React.ReactNode;
}) {
  const {
    attributes,
    listeners,
    setNodeRef: setDraggableNodeRef,
    isDragging,
  } = useDraggable({
    id: `room-member-drag-${memberId}`,
    data: { kind: 'member', memberId },
  });
  const {
    setNodeRef: setDroppableNodeRef,
    isOver,
  } = useDroppable({
    id: `room-member-drop-${memberId}`,
    data: { kind: 'member', memberId },
  });

  return (
    <div
      ref={(node) => {
        setDraggableNodeRef(node);
        setDroppableNodeRef(node);
      }}
      className={`${s.roomParticipantCard} ${isDragging ? s.roomParticipantCardDragging : ''} ${isOver && !isDragging ? s.roomParticipantCardDropTarget : ''}`}
    >
      {children({ ...attributes, ...listeners })}
    </div>
  );
}

const chatFolderCollisionDetection: CollisionDetection = (args) => {
  const pointerHits = pointerWithin(args);
  return pointerHits.length > 0 ? pointerHits : closestCenter(args);
};


function ChatSectionSentinel({
  disabled,
  onVisible,
}: {
  disabled: boolean;
  onVisible: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const onVisibleRef = useRef(onVisible);
  onVisibleRef.current = onVisible;

  useEffect(() => {
    const element = ref.current;
    if (!element || disabled) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) onVisibleRef.current();
    }, { rootMargin: '160px 0px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [disabled]);

  return <div ref={ref} aria-hidden="true" style={{ height: 1 }} />;
}

function FolderIcon({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M4 9C4 7.11438 4 6.17157 4.58579 5.58579C5.17157 5 6.11438 5 8 5H8.34315C9.16065 5 9.5694 5 9.93694 5.15224C10.3045 5.30448 10.5935 5.59351 11.1716 6.17157L11.8284 6.82843C12.4065 7.40649 12.6955 7.69552 13.0631 7.84776C13.4306 8 13.8394 8 14.6569 8H16C17.8856 8 18.8284 8 19.4142 8.58579C20 9.17157 20 10.1144 20 12V15C20 16.8856 20 17.8284 19.4142 18.4142C18.8284 19 17.8856 19 16 19H8C6.11438 19 5.17157 19 4.58579 18.4142C4 17.8284 4 16.8856 4 15V9Z"
        stroke="currentColor"
        strokeWidth="2"
      />
    </svg>
  );
}

function FolderAddIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M19 14V12C19 10.1144 19 9.17157 18.4142 8.58579C17.8284 8 16.8856 8 15 8H13.6569C12.8394 8 12.4306 8 12.0631 7.84776C11.6955 7.69552 11.4065 7.40649 10.8284 6.82843L10.1716 6.17157C9.59351 5.59351 9.30448 5.30448 8.93694 5.15224C8.5694 5 8.16065 5 7.34315 5H7C5.11438 5 4.17157 5 3.58579 5.58579C3 6.17157 3 7.11438 3 9V15C3 16.8856 3 17.8284 3.58579 18.4142C4.17157 19 5.11438 19 7 19H14"
        stroke="currentColor"
        strokeWidth="2"
      />
      <path d="M16 19H22M19 16V22" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

const MESSAGE_PAGE_SIZE = 50;
const MESSAGE_JUMP_PAGE_SIZE = 100;
const CHAT_PAGE_SIZE = CHAT_LIST_PAGE_SIZE;
/**
 * Minimum number of messages always shown, regardless of character budget.
 */
const MIN_VISIBLE_MESSAGES = 8;

const reasoningPanelVariants = {
  hidden: { opacity: 0, y: -16 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.2, ease: 'easeOut' as const } },
  exit: { opacity: 0, y: -16, transition: { duration: 0.15 } },
};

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

const formatMessageTime = (ts: number, locale?: string) => {
  const d = new Date(ts * 1000);
  const time = d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  // Always show the date next to the time — forked/branched chats often
  // carry history from other days. The year is added when it differs.
  const sameYear = d.getFullYear() === new Date().getFullYear();
  const date = d.toLocaleDateString(locale, sameYear
    ? { day: 'numeric', month: 'short' }
    : { day: 'numeric', month: 'short', year: 'numeric' });
  return `${date}, ${time}`;
};

const formatToolValue = (value: unknown) => {
  if (typeof value === 'string') return value;
  if (value == null) return '';
  return JSON.stringify(value, null, 2);
};

const cleanNotificationText = (value: string, maxLength = 240) => {
  const clean = value
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_~`>#-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length <= maxLength) return clean;
  return `${clean.slice(0, maxLength - 1).trimEnd()}…`;
};

type PdfAttachmentPreviewProps = {
  src: string;
  cacheKey: string;
  loadingLabel: string;
  errorLabel: string;
};

const PdfAttachmentPreview = ({ src, cacheKey, loadingLabel, errorLabel }: PdfAttachmentPreviewProps) => {
  const pagesRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    let disposed = false;
    let pdfDocument: { destroy: () => Promise<void> } | null = null;

    const renderPdf = async () => {
      setStatus('loading');
      if (pagesRef.current) pagesRef.current.replaceChildren();

      try {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
        const bytes = await loadAttachmentBytes(src, cacheKey);
        const loadingTask = pdfjs.getDocument({ data: bytes.slice() });
        const pdf = await loadingTask.promise;
        pdfDocument = pdf;
        if (disposed || !pagesRef.current) return;

        const container = pagesRef.current;
        const availableWidth = Math.max(280, container.clientWidth - 32);
        const outputScale = Math.min(window.devicePixelRatio || 1, 2);

        for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
          if (disposed) return;
          const page = await pdf.getPage(pageNumber);
          const baseViewport = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: availableWidth / baseViewport.width });
          const canvas = document.createElement('canvas');
          const context = canvas.getContext('2d');
          if (!context) throw new Error('Canvas 2D context is unavailable');

          canvas.width = Math.floor(viewport.width * outputScale);
          canvas.height = Math.floor(viewport.height * outputScale);
          canvas.style.width = `${Math.floor(viewport.width)}px`;
          canvas.style.height = `${Math.floor(viewport.height)}px`;
          canvas.className = s.documentViewerPdfPage;
          container.appendChild(canvas);

          await page.render({
            canvasContext: context,
            viewport,
            transform: outputScale === 1 ? undefined : [outputScale, 0, 0, outputScale, 0, 0],
          }).promise;
          page.cleanup();
        }

        if (!disposed) setStatus('ready');
      } catch (error) {
        console.error('Failed to render PDF attachment:', error);
        if (!disposed) setStatus('error');
      }
    };

    void renderPdf();
    return () => {
      disposed = true;
      if (pagesRef.current) pagesRef.current.replaceChildren();
      void pdfDocument?.destroy();
    };
  }, [cacheKey, src]);

  return (
    <div className={s.documentViewerPdf}>
      {status === 'loading' && <div className={s.documentViewerPdfStatus}>{loadingLabel}</div>}
      {status === 'error' && <div className={s.documentViewerPdfStatus}>{errorLabel}</div>}
      <div ref={pagesRef} className={s.documentViewerPdfPages} aria-hidden={status !== 'ready'} />
    </div>
  );
};

type DocxAttachmentPreviewProps = PdfAttachmentPreviewProps;

const DocxAttachmentPreview = ({ src, cacheKey, loadingLabel, errorLabel }: DocxAttachmentPreviewProps) => {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [html, setHtml] = useState('');

  useEffect(() => {
    let disposed = false;

    const renderDocx = async () => {
      setStatus('loading');
      setHtml('');

      try {
        const [mammothModule, bytes] = await Promise.all([
          import('mammoth'),
          loadAttachmentBytes(src, cacheKey),
        ]);
        const mammoth = mammothModule.default;
        const copiedBytes = bytes.slice();
        const result = await mammoth.convertToHtml(
          { arrayBuffer: copiedBytes.buffer as ArrayBuffer },
          { convertImage: mammoth.images.dataUri, externalFileAccess: false },
        );
        if (disposed) return;

        setHtml(sanitizeDocxHtml(result.value));
        setStatus('ready');
      } catch (error) {
        console.error('Failed to render DOCX attachment:', error);
        if (!disposed) setStatus('error');
      }
    };

    void renderDocx();
    return () => {
      disposed = true;
    };
  }, [cacheKey, src]);

  return (
    <div className={s.documentViewerDocx}>
      {status === 'loading' && <div className={s.documentViewerPdfStatus}>{loadingLabel}</div>}
      {status === 'error' && <div className={s.documentViewerPdfStatus}>{errorLabel}</div>}
      {status === 'ready' && (
        <article
          className={s.documentViewerDocxContent}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      )}
    </div>
  );
};

type ChatPageMessage = api.Message & { streamingIntuition?: api.MessageUsage['intuition'] };

type MessageItemProps = {
  questionnaire?: QuestionnaireContextValue;
  msg: ChatPageMessage;
  authorName?: string;
  isOwnUser: boolean;
  userPersonaImageUrl?: string | null;
  isLastAssistant: boolean;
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
  editingText: string;
  editingWidth?: number;
  sending: boolean;
  regenHintText: string;
  showTokens: boolean;
  resolveImageUrl: (url: string, thumbnailWidth?: number) => string;
  onSetMessages: React.Dispatch<React.SetStateAction<api.Message[]>>;
  onMessageLink: (link: MessageLink) => void;
  onSetViewerImageSrc: (src: string, messageId?: number, url?: string) => void;
  onOpenAttachment: (attachment: api.MessageAttachment) => void;
  onDownloadImage: (src: string) => void;
  onToggleReasoning: (messageId: number) => void;
  onToggleToolCalls: (messageId: number) => void;
  onRegenerate: (messageId: number) => void;
  onCopyMessage: (messageId: number) => void;
  onOpenRegenHint: (messageId: number) => void;
  onCloseRegenHint: () => void;
  onSetRegenHintText: (value: string) => void;
  onRegenerateWithHint: (messageId: number, hint: string) => void;
  onActivateVariant: (messageId: number, variantIndex: number) => void;
  variantSwitching: boolean;
  onMsgKebabClick: (e: React.MouseEvent, messageId: number) => void;
  onSetEditingText: (value: string) => void;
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

const MessageItem = React.memo(function MessageItem({
  questionnaire,
  msg,
  authorName,
  isOwnUser,
  userPersonaImageUrl,
  isLastAssistant,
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
  editingText,
  editingWidth,
  sending,
  regenHintText,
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
  onSetRegenHintText,
  onRegenerateWithHint,
  onActivateVariant,
  variantSwitching,
  onMsgKebabClick,
  onSetEditingText,
  onSaveEdit,
  onCancelEdit,
  onDeleteAttachment,
  onDeleteImage,
}: MessageItemProps) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || i18n.language;
  const editTextareaRef = useRef<HTMLTextAreaElement>(null);
  const regenHintInputRef = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    if (isRegenHintOpen) regenHintInputRef.current?.focus({ preventScroll: true });
  }, [isRegenHintOpen]);

  useLayoutEffect(() => {
    const editor = editTextareaRef.current;
    if (!editor) return;
    editor.style.height = 'auto';
    editor.style.height = `${editor.scrollHeight}px`;
  }, [isEditing, editingText]);

  useLayoutEffect(() => {
    // Focus the editor without asking Chromium to scroll the message history.
    if (isEditing) editTextareaRef.current?.focus({ preventScroll: true });
  }, [isEditing]);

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
  const [isVariantMorphing, setIsVariantMorphing] = useState(false);

  useEffect(() => {
    const variantChanged = previousVariantIndexRef.current !== activeVariantIndex;
    previousVariantIndexRef.current = activeVariantIndex;

    if (msg.role === 'assistant' && isRegenerating) {
      const fromText = displayedVariantContentRef.current;
      const fromUnits = splitTextUnits(fromText);
      let lastRenderedText = fromText;

      setIsVariantMorphing(true);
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
      setDisplayedVariantContent(msg.content);
      setIsVariantMorphing(false);
      return;
    }

    const fromText = displayedVariantContentRef.current;
    const fromUnits = splitTextUnits(fromText);
    const toUnits = splitTextUnits(msg.content);
    const longestTextLength = Math.max(fromUnits.length, toUnits.length);
    const duration = Math.min(0.65, Math.max(0.24, longestTextLength / 1200));
    let lastRenderedText = fromText;

    setIsVariantMorphing(true);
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
        setIsVariantMorphing(false);
      },
    });

    return () => animation.stop();
  }, [activeVariantIndex, isRegenerating, msg.content, msg.role]);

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
  const interruptedVoice = msg.usage?.conversation_interrupted;
  const workContent = splitWorkContent(displayedVariantContent, msg.intermediate_messages);
  const answer = isGenerating ? '' : workContent.answer;
  const hasAnswerBody = Boolean(answer.trim() || msg.images?.length || msg.attachments?.length || isEditing);
  const showReasoningDots = (isStreamingReasoning || isRegenerating) && !displayedVariantContent && !msg.tool_status;

  return (
    <div
      className={`${s.messageGroup} ${msg.role === 'user' && isOwnUser ? s.messageGroupUser : msg.role === 'assistant' ? s.messageGroupAssistant : ''} ${reasoningOpen || isToolCallsOpen || isRegenHintOpen ? s.messageGroupRaised : ''} ${msg.archived ? s.messageArchived : ''}`}
      data-editing={isEditing || undefined}
      style={msg.role === 'user' && isOwnUser && isEditing ? { width: editingWidth } : undefined}
      data-message-id={msg.id}
    >
      <div className={s.messageLayout} data-message-layout>
        <MessageAvatar
          visible={msg.role === 'assistant' || Boolean(promptImageSrc)}
          imageUrl={promptImageSrc}
          pixelated={!promptImageSrc}
          live={msg.role === 'assistant' && isLiveAvatar}
          thinking={msg.role === 'assistant' && isLiveAvatar && sending && !promptImageSrc}
          chatId={chatId}
          state={avatarState}
          alt={msg.role === 'user' ? (authorName ?? t('chat.message.you')) : (msg.prompt_name || 'Chatter')}
        />
        <div className={s.messageColumn}>
          {(msg.stream_error || interruptedVoice) && <div className={s.interruptedMessage} role="status">
            {msg.stream_error || t('chat.composer.conversationInterrupted')}
          </div>}
      <div className={s.metaRow}>
        <div className={s.metaRowLeft}>
        <span className={s.messageIdentity}><span className={s.assistantName}>{msg.role === 'user' ? (authorName ?? t('chat.message.you')) : (msg.prompt_name || 'Chatter')}</span><time dateTime={new Date(msg.created_at * 1000).toISOString()} title={fullMessageDate(msg.created_at, locale)}>{messageClock(msg.created_at, locale)}</time>{msg.archived ? t('chat.message.archivedSuffix') : ''}</span>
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
        key={`${msg.id}:${activeVariantIndex}`}
        messages={workContent.messages}
        entries={msg.work_log}
        calls={msg.tool_calls}
        subagents={msg.subagents}
        showTokens={showTokens}
        current={msg.tool_status}
        generating={isGenerating}
        draft={isGenerating ? workContent.answer : undefined}
        onImageClick={onSetViewerImageSrc}
      />}
      <div className={s.bubbleWrap} data-empty-answer={msg.role === 'assistant' && !hasAnswerBody && !showReasoningDots || undefined}>
        <motion.div
          className={msg.role === 'user' && isOwnUser ? s.bubbleUser : s.bubble}
          data-sent-text={msg.role === 'user' && isOwnUser && !isEditing && !msg.images?.length && !msg.attachments?.length && !msg.questionnaire_response || undefined}
          data-answer-bubble={msg.role === 'assistant' && hasAnswerBody || undefined}
          layout={isVariantMorphing ? 'size' : false}
          transition={{ layout: { duration: 0.12, ease: 'easeOut' } }}
        >
          {msg.images && msg.images.length > 0 && (
            <div className={s.messageImages}>
              {msg.images.map((img, i) => {
                const fullSrc = resolveImageUrl(img.url);
                const thumbSrc = resolveImageUrl(img.url, 560);
                return (
                  <div key={i} className={s.messageImageWrap}>
                    <img className={`${s.messageImage} ${img.type !== 'user_photo' ? s.generatedMessageImage : ''}`} src={thumbSrc} alt={img.type === 'user_photo' ? t('chat.image.photoAlt') : t('chat.image.generatedAlt')} loading="lazy" onClick={() => onSetViewerImageSrc(fullSrc, msg.id, img.url)} />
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
                      <button className={s.attachmentDownload} onClick={(e) => { e.stopPropagation(); onDownloadImage(downloadUrl); }} title={t('common.download')}>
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
            <div className={s.editWrap}>
              <textarea
                className={s.editTextarea}
                value={editingText}
                onChange={(e) => onSetEditingText(e.target.value)}
                ref={editTextareaRef}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    onSaveEdit(msg.id);
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    onCancelEdit();
                  }
                }}
              />
              <div className={s.editActions}>
                <button className={s.editSaveBtn} onClick={() => onSaveEdit(msg.id)}>{t('common.save')}</button>
                <button className={s.editCancelBtn} onClick={onCancelEdit}>{t('common.cancel')}</button>
              </div>
            </div>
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
                  <div className={s.bubbleText}><MarkdownRenderer content={answer} highlightQuery={searchHighlightQuery} onImageClick={onSetViewerImageSrc} questionnaire={questionnaire} onMessageLink={onMessageLink} deferOffscreen={!isGenerating} /></div>
                )
              )
              : msg.questionnaire_response ? <QuestionnaireResult response={msg.questionnaire_response} onImageClick={onSetViewerImageSrc} />
                : <div className={s.bubbleTextPlain}>{renderHighlightedPlainText(msg.content, searchHighlightQuery)}</div>
          )}
        </motion.div>
        <AnimatePresence>
        </AnimatePresence>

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
                  <input
                    className={s.regenHintInput}
                    ref={regenHintInputRef}
                    placeholder={t('chat.message.regenerateHintPlaceholder')}
                    value={regenHintText}
                    onChange={(e) => onSetRegenHintText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && regenHintText.trim()) onRegenerateWithHint(msg.id, regenHintText);
                      else if (e.key === 'Escape') onCloseRegenHint();
                    }}
                  />
                  <button
                    className={s.regenHintSend}
                    onClick={() => { if (regenHintText.trim()) onRegenerateWithHint(msg.id, regenHintText); }}
                    disabled={!regenHintText.trim() || sending}
                    title={t('common.send')}
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                      <polygon points="5 3 19 12 5 21 5 3" />
                    </svg>
                  </button>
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

function DictationPreview({ text }: { text: string }) {
  const end = useRef<HTMLSpanElement>(null);
  const target = useRef<number>();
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

function FollowupAction({ icon, label, showLabel, disabled, onClick }: {
  icon: string; label: string; showLabel?: boolean; disabled?: boolean; onClick: () => void;
}) {
  return (
    <Tooltip content={label}>
      <button type="button" className={`${s.iconBtn} ${s.followupAction}${showLabel ? ' ' + s.followupLabeledAction : ''}`}
        data-icon={icon} aria-label={label} disabled={disabled} onClick={onClick}>
        <Icon name={icon} size={16} />
        {showLabel && <span>{label}</span>}
      </button>
    </Tooltip>
  );
}

export function ChatPage({viewId='main'}:{viewId?:string}={}) {
  const {user}=useAuth();
  return <DesktopChatPage key={JSON.stringify([api.API_BASE,user?.id??null,viewId])} viewId={viewId}/>;
}
function DesktopChatPage({viewId}:{viewId:string}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || i18n.language;
  const connection = useSyncExternalStore(api.onWebSocketConnectionState, api.getWebSocketConnectionState);
  useEffect(() => {
    const id = 'desktop-websocket-reconnect';
    if (connection.status === 'reconnecting') {
      toast.loading(t('chat.desktopConnection.waiting', { attempt: connection.attempt, total: connection.maxAttempts }), { id, duration: Infinity });
    } else if (connection.status === 'failed') {
      toast.error(t('chat.desktopConnection.failed'), { id, duration: Infinity,
        action: { label: t('chat.desktopConnection.retry'), onClick: api.reconnectWebSocket } });
    } else { toast.dismiss(id); }
  }, [connection, t]);
  const { user, setUser, logout } = useAuth();
  const appearanceProfile = useCurrentAppearance();
  const appearancePreview = useSyncExternalStore(subscribeAppearancePreview, getAppearancePreview);
  const appearanceTheme = useAppearanceShellTheme();
  const appearanceShell = appearanceProfile?.shell;
  const recovery = useRendererRecovery();
  const widgets = useWidgets(recovery.ready && !recovery.safeMode);
  const hasWidgets = recovery.ready && !recovery.safeMode && !!widgets.data?.instances.length;
  const workspaceContent = appearanceShell?.scope === 'workspace' || hasWidgets;
  const [shellOpen, setShellOpen] = useState(Boolean(appearanceShell));
  const [shellHandlesConfirmations, setShellHandlesConfirmations] = useState(false);
  const [shellConfirmationRequest, setShellConfirmationRequest] = useState<{ id: string } | null>(null);
  const confirmationBridge = useConfirmationBridge();
  const [shellView, setShellView] = useState<'home' | 'conversation'>('home');
  const shellSendPending = useRef(false);
  const shellMessageActionsPending = useRef(new Set<string>());
  const [appearanceEditorDraft, setAppearanceEditorDraft] = useState<AppearanceProfile>();
  useEffect(() => {
    const done = (event: Event) => {
      setAppearanceEditorDraft(undefined);
      const { id, revision } = (event as CustomEvent).detail;
      // A previewed proposal is temporarily absent from the queue, so its card
      // cannot receive the applied event. Resolve it here while it is suspended.
      setAppearanceProposals(items => items.filter(item => item.profile.id !== id || item.profile.revision !== revision));
    };
    window.addEventListener(APPEARANCE_APPLIED_EVENT, done);
    return () => window.removeEventListener(APPEARANCE_APPLIED_EVENT, done);
  }, []);
  useEffect(() => setAppearanceEditorDraft(undefined), [user?.id, api.API_BASE]);
  useEffect(() => {
    setShellOpen(Boolean(appearanceShell));
    setShellView('home');
  }, [appearanceShell?.entry, appearanceShell?.files, appearanceShell?.language, appearanceShell?.scope, user?.id, api.API_BASE]);
  const navigate = useNavigate();
  const layouts = useChatLayouts();
  const [layoutPreview, setLayoutPreview] = useState<{ profile: ChatLayoutProfile; proposalId?: string }>();
  const themeSettings = useThemeSettings(appearanceShell ? appearanceProfile?.id ?? 'preview' : null, () => {
    setShowSettings(false); logout(); navigate('/login', { replace: true });
  },(chatId,open)=>{
    const scope=libraryScopeRef.current,epoch=libraryEpochRef.current;
    void (async()=>{
      await loadChats();if(scope!==libraryScopeRef.current||epoch!==libraryEpochRef.current)return;
      if(open!==false)await selectChat(chatId);
    })().catch(error=>{if(scope===libraryScopeRef.current&&epoch===libraryEpochRef.current)toast.error(error.message);});
  },profile=>setLayoutPreview(profile?{profile}:undefined));
  const [layoutEditorDraft, setLayoutEditorDraft] = useState<ChatLayoutProfile>();
  const activeLayout = layouts.state?.profiles.find(profile => profile.id === layouts.state?.activeId);
  const layout = layoutPreview?.profile ?? activeLayout ?? DEFAULT_CHAT_LAYOUT;
  const sidebarWidth = layoutPreview?.profile.sidebarWidth ?? activeLayout?.sidebarWidth ?? CHAT_LAYOUT_SIDEBAR_WIDTH.default;
  useEffect(() => {
    setLayoutPreview(undefined);
    setLayoutEditorDraft(undefined);
  }, [user?.id, api.API_BASE]);
  const showTokens = user?.ui_settings?.show_tokens !== false;
  const diceRollEnabled = Boolean(user?.ui_settings?.dice_roll_enabled);
  const chatMainRef = useRef<HTMLElement>(null);
  const [compactTopBar, setCompactTopBar] = useState(false);
  const [compactComposer, setCompactComposer] = useState(false);
  useLayoutEffect(() => {
    const main = chatMainRef.current;
    if (!main) return;
    const update = () => {
      setCompactTopBar(main.clientWidth < 850);
      setCompactComposer(main.clientWidth < 640);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(main);
    return () => observer.disconnect();
  }, []);

  // ── Token-streaming infrastructure ──
  // Глобальный буфер для стрим-токенов. Переиспользуется между обычной отправкой,
  // regenerate и regenerate-with-hint. Каждая новая генерация вызывает
  // streamAppenderRef.current.reset() перед началом.
  //
  // rAF-троттлинг группирует множество setState-обновлений в одно на кадр,
  // чтобы избежать дребезга при ~20 FPS потока токенов от бэкенда.
  const streamAppenderRef = useRef({
    textBuffer: '',
    reasoningBuffer: '',
    rafScheduled: false,
    tempAssistantId: 0,
    assistantMsgCreated: false,
    setShowTyping: ((_v: boolean) => {}) as (v: boolean) => void,
    setMessages: ((_updater: (prev: api.Message[]) => api.Message[]) => []) as React.Dispatch<React.SetStateAction<api.Message[]>>,
    rafId: 0 as number | null,

    reset(tempAssistantId: number, setShowTypingFn: (v: boolean) => void, setMessagesFn: React.Dispatch<React.SetStateAction<api.Message[]>>) {
      // Если был запланирован rAF — сбрасываем, иначе старый flush может запуститься после reset
      if (this.rafId !== null) cancelAnimationFrame(this.rafId);
      this.textBuffer = '';
      this.reasoningBuffer = '';
      this.rafScheduled = false;
      this.tempAssistantId = tempAssistantId;
      this.assistantMsgCreated = false;
      this.setShowTyping = setShowTypingFn;
      this.setMessages = setMessagesFn;
      this.rafId = null;
    },

    flush() {
      this.rafScheduled = false;
      this.rafId = null;
      const text = this.textBuffer;
      const reasoning = this.reasoningBuffer;
      this.textBuffer = '';
      this.reasoningBuffer = '';
      if (!text && !reasoning) return;

      if (!this.assistantMsgCreated) {
        this.assistantMsgCreated = true;
        this.setShowTyping(false);
        const initText = text;
        const initReasoning = reasoning || undefined;
        this.setMessages((prev) => [...prev, {
          id: this.tempAssistantId,
          role: 'assistant' as const,
          content: initText,
          reasoning_content: initReasoning ?? null,
          created_at: Math.floor(Date.now() / 1000),
        }]);
        return;
      }

      const tid = this.tempAssistantId;
      const dt = text;
      const dr = reasoning;
      this.setMessages((prev) => prev.map(m => {
        if (m.id !== tid) return m;
        const next: api.Message = { ...m };
        if (dt) next.content = (m.content || '') + dt;
        if (dr) next.reasoning_content = (m.reasoning_content || '') + dr;
        return next;
      }));
    },

    scheduleFlush() {
      if (this.rafScheduled) return;
      this.rafScheduled = true;
      this.rafId = requestAnimationFrame(() => this.flush());
    },

    appendText(text: string) {
      if (!text) return;
      this.textBuffer += text;
      this.scheduleFlush();
    },

    appendReasoning(text: string) {
      if (!text) return;
      this.reasoningBuffer += text;
      this.scheduleFlush();
    },

    /** Принудительный синхронный flush — вызвать перед onDone/onError. */
    flushNow() {
      if (this.rafId !== null) cancelAnimationFrame(this.rafId);
      this.rafId = null;
      this.rafScheduled = false;
      this.flush();
    },
  });

  const [chats, setChats] = useState<api.ChatInfo[]>([]);
  const chatsRef = useRef(chats);
  chatsRef.current = chats;
  const [activityDays, setActivityDays] = useState<Record<string, number> | undefined>();
  const activityRevisionRef = useRef(0);
  const pendingActivityRef = useRef(new Map<number, api.ChatInfo>());
  const [activityRefresh, setActivityRefresh] = useState(0);
  const promoteChat = useCallback((chatId: number, confirmed = true) => {
    const now = Math.floor(Date.now() / 1000);
    const chat = chatsRef.current.find(item => item.id === chatId);
    if (!chat) return;
    if (confirmed) {
      pendingActivityRef.current.delete(chatId);
      setActivityRefresh(value => value + 1);
    } else if (!pendingActivityRef.current.has(chatId)) pendingActivityRef.current.set(chatId, chat);
    activityRevisionRef.current++;
    if (chat.folder_id === null) {
      const from = activityDay(chat.updated_at || chat.created_at);
      const to = activityDay(now);
      setActivityDays(current => current ? moveActivityCount(current, from, to) : current);
    }
    const next = promoteChatInFolder(chatsRef.current.map(item => item.id === chatId
      ? { ...item, updated_at: Math.max(item.updated_at || 0, now) } : item), chatId);
    chatsRef.current = next;
    setChats(next);
  }, []);
  const desktopView=useDesktopChatView(JSON.stringify([api.API_BASE,user?.id??null]),viewId);
  const viewChatId=desktopView.chatId,setViewChatId=desktopView.select;
  const tabsEnabled = layout.chatSide === 'top';
  const workspace = useChatWorkspace(JSON.stringify(viewId==='main'?[api.API_BASE,user?.id??null]:[api.API_BASE,user?.id??null,viewId]), viewChatId, chats, tabsEnabled);
  const viewChatTitle = chats.find(chat => chat.id === viewChatId)?.title
    || (tabsEnabled ? workspace.tabs.find(tab => tab.id === viewChatId)?.title : undefined);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const chatSidebarRef = useRef<HTMLElement>(null);
  const libraryTrigger = useRef<HTMLButtonElement>(null);
  const librarySearch = useRef<HTMLInputElement>(null);
  const closeChatLibrary = () => {
    setLibraryOpen(false);
    if (tabsEnabled) libraryTrigger.current?.focus({ preventScroll: true });
  };
  const returnToAppearanceShell = () => {
    setLibraryOpen(false);
    setShellView('home');
    setShellOpen(true);
  };
  useEffect(() => {
    if (!tabsEnabled) setLibraryOpen(false);
  }, [tabsEnabled]);
  useLayoutEffect(() => {
    const panel = chatSidebarRef.current;
    if (panel) panel.inert = tabsEnabled && !libraryOpen;
    if (libraryOpen && tabsEnabled) librarySearch.current?.focus({ preventScroll: true });
  }, [libraryOpen, tabsEnabled]);
  const [effectivePersonaImageUrl, setEffectivePersonaImageUrl] = useState<string | null>(null);
  const viewChatIdRef = useRef<number | null>(viewChatId);
  viewChatIdRef.current = viewChatId;
  const chatSelectionVersionRef = useRef(0);

  // Chats with a server-side room queue currently running (used to keep the
  // composer blocked when switching away and back).
  const roomStreamChatIdsRef = useRef(new Set<number>());
  const roomStreamBuffersRef = useRef(new Map<number, RoomStreamBuffer>());
  const roomStreamRevisionRef = useRef(new Map<number, number>());
  // Optimistic temp user-message id per chat, replaced when the server acks
  // the persisted message via chat_user_message_saved.
  const pendingUserMessageIdByChatRef = useRef(new Map<number, number>());
  // Original active response hidden only while its replacement streams.
  const regeneratingMessageRef = useRef<{ chatId: number; message: api.Message } | null>(null);
  // Watchdog timers per chat: if the server never picks up a send (no ack /
  // start / queue events), roll the optimistic UI back so the composer does
  // not hang in `sending` forever.
  const voiceRequests = useRef(new Map<number, { id: string; completed: Set<string> }>());
  const liveVoice = useRef<{ chatId: number; reply: LiveVoiceReply; finished: boolean }>();
  const audibleVoice = useRef<{ chatId: number; reply: LiveVoiceReply }>();
  const legacyVoiceMessage = useRef<{ chatId: number; messageId: number }>();
  const cancelVoiceReply = useCallback((chatId?: number) => {
    if (chatId === undefined) voiceRequests.current.clear();
    else voiceRequests.current.delete(chatId);
    const current = liveVoice.current;
    const audible = audibleVoice.current;
    if (current && (chatId === undefined || current.chatId === chatId)) {
      current.reply.stop();
      liveVoice.current = undefined;
    }
    if (audible && (chatId === undefined || audible.chatId === chatId)) {
      if (audible.reply !== current?.reply) audible.reply.stop();
      audibleVoice.current = undefined;
    }
    const legacy = legacyVoiceMessage.current;
    if (legacy && (chatId === undefined || chatId === legacy.chatId)) {
      if (ttsGetPlaybackState().messageId === legacy.messageId) void ttsStop();
      legacyVoiceMessage.current = undefined;
    }
  }, []);
  useEffect(() => () => cancelVoiceReply(), [api.API_BASE, user?.id, desktopView.viewId, viewChatId, cancelVoiceReply]);
  const createVoiceReply = useCallback((chatId: number, streamId: string) => {
    const reply = new LiveVoiceReply(streamId, id => {
      audibleVoice.current = { chatId, reply };
      return createLiveSpeechPlayback(id, () => toast.error(t('chat.message.speechFailed')));
    }, cleanText);
    if (conversationRef.current?.chatId === chatId) conversationRef.current.holdIfSpeaking(reply);
    return reply;
  }, [t]);
  const syncLiveVoice = useCallback((chatId: number, snapshot: RoomStreamSnapshot | null | undefined) => {
    if (!snapshot || typeof snapshot.speech_text !== 'string' || viewChatIdRef.current !== chatId) return;
    const request = voiceRequests.current.get(chatId);
    if (!matchesVoiceOrigin(snapshot, user?.id, desktopView.viewId, request?.id)
      || request?.completed.has(snapshot.stream_id)) return;
    let active = liveVoice.current;
    if (active?.reply.streamId !== snapshot.stream_id) {
      if (active && !active.finished) active.reply.stop();
      active = { chatId, reply: createVoiceReply(chatId, snapshot.stream_id), finished: false };
      liveVoice.current = active;
    }
    active.reply.update({ ...snapshot, speech_text: snapshot.speech_text });
  }, [createVoiceReply, desktopView.viewId, user?.id]);
  const sendWatchdogTimersRef = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const clearSendWatchdog = useCallback((chatId: number) => {
    const timer = sendWatchdogTimersRef.current.get(chatId);
    if (timer) {
      clearTimeout(timer);
      sendWatchdogTimersRef.current.delete(chatId);
    }
  }, []);
  const { unreadByChat, incrementUnread, markAsRead, getUnread } = useUnreadChats();
  const [messages, setMessages] = useDesktopChatValue<ChatPageMessage[]>(desktopView,"messages",()=>([]));
  const messagesRef = useRef<api.Message[]>(messages);
  messagesRef.current = messages;
  const [switchingVariantId, setSwitchingVariantId] = useDesktopChatValue<number | null>(desktopView,"switchingVariantId",()=>(null));
  const queryClient = useQueryClient();
  const chatPromptKey = useChatPromptKey(viewChatId);
  const { data: cachedPromptSettings } = useChatPromptSettings(viewChatId);
  const expectedPrompt = !cachedPromptSettings?.settings.room_enabled
    ? cachedPromptSettings?.settings.effective_prompt : null;
  const expectedTypingIdentity = useMemo(() => expectedPrompt
    ? { name: expectedPrompt.name, imageUrl: expectedPrompt.image_url } : null, [expectedPrompt]);
  useEffect(() => {
    if (!expectedPrompt?.image_url) return;
    const image = new Image();
    image.src = api.resolveAuthenticatedAssetUrl(expectedPrompt.image_url, { width: 128 });
  }, [expectedPrompt?.image_url]);
  const messageCache = useMemo(() => new ChatMessageCache(queryClient, [api.API_BASE, user?.id ?? null]), [queryClient, api.API_BASE, user?.id]);
  const messageCacheRef = useRef(messageCache);
  messageCacheRef.current = messageCache;
  const messagesChatIdRef = useRef<number | null>(null);
  const variantSwitchBusyRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const loadPersona = async () => {
      if (!viewChatId) {
        setEffectivePersonaImageUrl(null);
        return;
      }
      try {
        const result = await api.apiFetch<{ persona: { image_url: string | null } }>(`/api/v1/chats/${viewChatId}/persona`);
        if (!cancelled) setEffectivePersonaImageUrl(result.persona.image_url || null);
      } catch {
        if (!cancelled) setEffectivePersonaImageUrl(null);
      }
    };
    void loadPersona();
    const refresh = (event?: Event) => {
      const changedChatId = (event as CustomEvent<{ chatId?: number }> | undefined)?.detail?.chatId;
      if (changedChatId === undefined || changedChatId === viewChatId) void loadPersona();
    };
    window.addEventListener('chatter:personas-changed', refresh);
    window.addEventListener('chatter:chat-persona-changed', refresh);
    return () => {
      cancelled = true;
      window.removeEventListener('chatter:personas-changed', refresh);
      window.removeEventListener('chatter:chat-persona-changed', refresh);
    };
  }, [viewChatId]);
  const [input, setInput] = useDesktopChatValue(desktopView,'input',()=> '',undefined,true);
  const [sending, setSending] = useDesktopChatValue(desktopView,"sending",()=>(false));
  const [showTyping, setShowTyping] = useDesktopChatValue(desktopView,"showTyping",()=>(false));
  const [typingIdentity, setTypingIdentity] = useDesktopChatValue<{ name: string; imageUrl: string | null } | null>(desktopView,"typingIdentity",()=>(null));
  /**
   * Стриминг-стейт. Храним и в ref (для чтения в колбеках без stale closure),
   * и в state (для ре-рендера UI).
   */
  const streamingStateRef = useRef<'idle' | 'reasoning' | 'content' | 'done'>('idle');
  const streamingMsgIdRef = useRef<number | null>(null);
  const [streamingState, setStreamingStateRaw] = useDesktopChatValue<'idle' | 'reasoning' | 'content' | 'done'>(desktopView,"streamingState",()=>('idle'));
  const [streamingMsgId, setStreamingMsgIdRaw] = useDesktopChatValue<number | null>(desktopView,"streamingMsgId",()=>(null));

  const setStreamingState = useCallback((s: 'idle' | 'reasoning' | 'content' | 'done' | ((prev: 'idle' | 'reasoning' | 'content' | 'done') => 'idle' | 'reasoning' | 'content' | 'done')) => {
    if (typeof s === 'function') {
      setStreamingStateRaw((prev) => {
        const next = s(prev);
        if(viewChatIdRef.current===viewChatId) streamingStateRef.current = next;
        return next;
      });
    } else {
      if(viewChatIdRef.current===viewChatId) streamingStateRef.current = s;
      setStreamingStateRaw(s);
    }
  }, [setStreamingStateRaw]);

  const setStreamingMsgId = useCallback((id: number | null) => {
    if(viewChatIdRef.current===viewChatId) streamingMsgIdRef.current = id;
    setStreamingMsgIdRaw(id);
  }, [setStreamingMsgIdRaw]);
  const armSendWatchdog = useCallback((chatId: number) => {
    clearSendWatchdog(chatId);
    sendWatchdogTimersRef.current.set(chatId, setTimeout(() => {
      sendWatchdogTimersRef.current.delete(chatId);
      if (['reconnecting', 'connecting'].includes(api.getWebSocketConnectionState().status)) { armSendWatchdog(chatId); return; }
      // Queued behind an active run for this chat — wait another cycle.
      if (roomEventAgentMsgIds.current.has(chatId) || roomStreamChatIdsRef.current.has(chatId)) {
        armSendWatchdog(chatId);
        return;
      }
      cancelVoiceReply(chatId);
      const pendingTempId = pendingUserMessageIdByChatRef.current.get(chatId);
      pendingUserMessageIdByChatRef.current.delete(chatId);
      roomStreamChatIdsRef.current.delete(chatId);
      if(viewChatIdRef.current!==chatId)return;
      if (pendingTempId !== undefined) {
        setMessages((prev) => prev.filter((message) => message.id !== pendingTempId));
      }
      setSending(false);
      setShowTyping(false);
      setStreamingMsgId(null);
      setStreamingState('done');
      const regeneration = regeneratingMessageRef.current;
      if (regeneration?.chatId === chatId) {
        setMessages((prev) => prev.some((message) => message.id === regeneration.message.id)
          ? prev
          : [...prev, regeneration.message]);
        regeneratingMessageRef.current = null;
      }
      toast.error(t('chat.connectionLostBeforeSend'));
    }, 25000));
  }, [cancelVoiceReply, clearSendWatchdog, t, setMessages, setSending, setShowTyping, setStreamingMsgId, setStreamingState]);
  useEffect(() => {
    if (connection.status !== 'failed' || viewChatId === null) return;
    cancelVoiceReply(viewChatId);
    clearSendWatchdog(viewChatId);
    const stream = roomEventAgentMsgIds.current.get(viewChatId);
    if (!stream && !roomStreamChatIdsRef.current.has(viewChatId)) return;
    if (stream) setMessages(previous => previous.map(message => message.id === stream.tempId
      ? interruptedMessage(message, t('chat.desktopConnection.failed')) : message));
    setSending(false); setShowTyping(false); setStreamingMsgId(null); setStreamingState('done');
  }, [connection.status, viewChatId, t, cancelVoiceReply, clearSendWatchdog, setMessages, setSending, setShowTyping, setStreamingMsgId, setStreamingState]);
  const [loadingMessages, setLoadingMessages] = useDesktopChatValue(desktopView,"loadingMessages",()=>(false));
  const historyReady = viewChatId !== null && messagesChatIdRef.current === viewChatId && !loadingMessages;
  const captureSendOrigin = useMessageArrival(messages, viewChatId, historyReady);
  const [loadingOlderMessages, setLoadingOlderMessages] = useDesktopChatValue(desktopView,"loadingOlderMessages",()=>(false));
  const [olderMessagesError, setOlderMessagesError] = useDesktopChatValue(desktopView,"olderMessagesError",()=>(false));
  const olderMessagesRequestRef = useRef<object | null>(null);
  useLayoutEffect(() => {
    olderMessagesRequestRef.current = null;
    setLoadingOlderMessages(false);
    setOlderMessagesError(false);
    return () => { olderMessagesRequestRef.current = null; };
  }, [viewChatId, setLoadingOlderMessages, setOlderMessagesError]);
  const [hasMoreMessages, setHasMoreMessages] = useDesktopChatValue(desktopView,"hasMoreMessages",()=>(false));
  /**
   * Бюджет символов для ленивого рендеринга ленты.
   * Базовое значение берётся из настроек (low / medium / high).
   * При прокрутке к началу бюджет увеличивается порциями.
   * Сбрасывается при смене чата.
   */
  const [charBudget, setCharBudget] = useDesktopChatValue(desktopView,"charBudget",() => getRenderPerfBudget());
  const [loadingChats, setLoadingChats] = useState(false);
  const [sectionPaging, setSectionPaging] = useState<Record<ChatSectionKey, ChatSectionPaging>>({} as Record<ChatSectionKey, ChatSectionPaging>);
  const sectionPagingRef = useRef<Record<ChatSectionKey, ChatSectionPaging>>({} as Record<ChatSectionKey, ChatSectionPaging>);
  const chatListGenerationRef = useRef(0);
  const chatListScopeRef = useRef<string | null>(null);
  const [showAttachModal, setShowAttachModal] = useDesktopChatValue(desktopView,'attach-modal',()=>false);
  const [attachedImages, setAttachedImages] = useDesktopChatValue<ImageItem[]>(desktopView,'images',()=>[],items=>items.forEach(image=>URL.revokeObjectURL(image.preview)),true);
  const [attachedDocuments, setAttachedDocuments] = useDesktopChatValue<DocumentItem[]>(desktopView,'documents',()=>[],undefined,true);
  const [preparingAttachments, setPreparingAttachments] = useState(false);
  const [attachmentError, setAttachmentError] = useDesktopChatValue<string|null>(desktopView,'attachment-error',()=>null,undefined,true);
  const composerBusyRef = useRef(false);
  const composerMountedRef = useRef(true);
  const pendingAttachmentIds = useRef(new WeakMap<object, string>());
  const pendingAttachmentId = useCallback((item: object) => {
    let id = pendingAttachmentIds.current.get(item);
    if (!id) { id = crypto.randomUUID(); pendingAttachmentIds.current.set(item, id); }
    return id;
  }, []);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [contextMenuChatId, setContextMenuChatId] = useState<number | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const voiceInputActive = isRecording || isTranscribing;
  useEffect(() => {
    if (!voiceInputActive) return;
    const source = getSpeechRecognitionSource();
    const mark = (active: boolean) => { void window.electronAPI?.setWhisperRecording?.(active, source).catch(error => console.warn('[speech] recording:', error)); };
    mark(true);
    return () => mark(false);
  }, [voiceInputActive]);
  const [voiceRequesting, setVoiceRequesting] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [voiceTranscript, setVoiceTranscript] = useState<{ id: number; text: string; epoch: number } | null>(null);
  const [voicePartial, setVoicePartial] = useState('');
  const voicePreviewRef = useRef<HTMLOutputElement>(null);
  const conversationCaptionRef = useRef<HTMLDivElement>(null);
  const conversationMeterRef = useRef<SVGSVGElement>(null);
  const voiceStreamRef = useRef<ReturnType<typeof startStreamingDictation>>();
  const manualVoiceRef = useRef({ id: 0, pending: false });
  const recordingStreamRef = useRef<MediaStream | null>(null);
  const speechRecorderRef = useRef<ReturnType<typeof createSpeechRecorder> | null>(null);
  const wakeVoiceSessionRef = useRef(0);
  const [conversationActive, setConversationActive] = useState(false);
  const conversationRef = useRef<ConversationSession>();
  const [conversationMuted, setConversationMuted] = useState(false);
  const [conversationTurns, setConversationTurns] = useState<Array<{ id: string; text: string; streamId?: string; playback?: api.ConversationPlayback; failed?: boolean }>>([]);
  const [workerReady, setWorkerReady] = useState<string[]>([]);
  const voiceBusyRef = useRef({ isRecording, isTranscribing, sending, voiceRequesting });
  voiceBusyRef.current = { isRecording, isTranscribing, sending, voiceRequesting };
  // ── Dice Roll Mode (d20) ──
  const [diceRolling, setDiceRolling] = useState(false);
  const [diceValue, setDiceValue] = useState<number | null>(null);
  const [diceStatus, setDiceStatus] = useState<'idle' | 'rolling' | 'success' | 'crit' | 'fail' | 'crit_fail'>('idle');
  const [diceMode, setDiceMode] = useState<'normal' | 'always_one' | 'always_twenty'>(() => {
    try {
      const saved = localStorage.getItem('chatter_dice_mode');
      if (saved === 'always_one' || saved === 'always_twenty') return saved;
    } catch { /* ignore */ }
    return 'normal';
  });
  const diceAnimTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const [contextMenuPos, setContextMenuPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [sideCollapsed, setSidebarCollapsed] = useState(false);
  const sidebarCollapsed = !tabsEnabled && sideCollapsed;
  const [demoFiltersOpen, setDemoFiltersOpen] = useState(false);
  const [demoFolderCreatorOpen, setDemoFolderCreatorOpen] = useState(false);
  const [demoFolderName, setDemoFolderName] = useState(() => t('chat.sidebar.folders.new'));
  const [chatFolders, setChatFolders] = useState<api.ChatFolder[]>([]);
  const [unfiledChatCount, setUnfiledChatCount] = useState(0);
  const [demoFolderMenuId, setDemoFolderMenuId] = useState<number | null>(null);
  const [demoFolderMenuPos, setDemoFolderMenuPos] = useState({ x: 0, y: 0 });
  const [demoRenamingFolderId, setDemoRenamingFolderId] = useState<number | null>(null);
  const [demoRenamingFolderName, setDemoRenamingFolderName] = useState('');
  const [demoExpandedFolders, setDemoExpandedFolders] = useState<Record<number, boolean>>(() => {
    try {
      const raw = localStorage.getItem('chatter_expanded_folders');
      return raw ? JSON.parse(raw) as Record<number, boolean> : {};
    } catch { return {}; }
  });
  const [demoDraggingChatId, setDemoDraggingChatId] = useState<number | null>(null);
  const [demoDraggingChatSize, setDemoDraggingChatSize] = useState<{ width: number; height: number } | null>(null);
  const [demoMoveMenuOpen, setDemoMoveMenuOpen] = useState(false);
  const [demoPromptFilter, setDemoPromptFilter] = useState('all');
  const [demoModelFilter, setDemoModelFilter] = useState('all');
  const [demoFilesFilter, setDemoFilesFilter] = useState(false);
  const [demoImagesFilter, setDemoImagesFilter] = useState(false);
  const [roomOpen, setRoomOpen] = useState(false);
  const [roomCreated, setRoomCreated] = useDesktopChatValue(desktopView,"roomCreated",()=>(false));
  const [roomLoading, setRoomLoading] = useDesktopChatValue(desktopView,"roomLoading",()=>(false));
  const [roomSaving, setRoomSaving] = useDesktopChatValue(desktopView,"roomSaving",()=>(false));
  const [roomMode, setRoomMode] = useDesktopChatValue<'manual' | 'round'>(desktopView,"roomMode",()=>('manual'));
  const [nextRoomParticipant, setNextRoomParticipant] = useDesktopChatValue<number | null>(desktopView,"nextRoomParticipant",()=>(null));
  const [roomAutoRespond, setRoomAutoRespond] = useDesktopChatValue(desktopView,"roomAutoRespond",()=>(true));
  const [draggingRoomParticipantId, setDraggingRoomParticipantId] = useState<number | null>(null);
  const [draggingRoomMemberId, setDraggingRoomMemberId] = useState<number | null>(null);
  const [draggingRoomParticipantSize, setDraggingRoomParticipantSize] = useState<{ width: number; height: number } | null>(null);
  const [roomParticipantMenuId, setRoomParticipantMenuId] = useState<number | null>(null);
  const [changingRoomParticipantPromptId, setChangingRoomParticipantPromptId] = useState<number | null>(null);
  const [renamingRoomParticipantId, setRenamingRoomParticipantId] = useState<number | null>(null);
  const [renamingRoomParticipantName, setRenamingRoomParticipantName] = useState('');
  const [roomCharacters, setRoomCharacters] = useDesktopChatValue<api.ChatAgent[]>(desktopView,"roomCharacters",()=>([]));
  const [roomMembers, setRoomMembers] = useDesktopChatValue<api.ChatMember[]>(desktopView,"roomMembers",()=>([]));
  const [addParticipantKind, setAddParticipantKind] = useState<'choose' | 'bot' | 'human' | null>(null);
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [inviteCopied, setInviteCopied] = useState(false);
  const [roomMemberMenuId, setRoomMemberMenuId] = useState<number | null>(null);
  const [roomInvitesOpen, setRoomInvitesOpen] = useState(false);
  const [roomInvites, setRoomInvites] = useState<api.RoomInvite[]>([]);
  const [roomInvitesLoading, setRoomInvitesLoading] = useState(false);
  const [joinRoomOpen, setJoinRoomOpen] = useState(false);
  const [joinRoomLink, setJoinRoomLink] = useState('');
  const [joinRoomBusy, setJoinRoomBusy] = useState(false);
  const [roomPrompts, setRoomPrompts] = useState<PromptOption[]>([]);
  const [chatFilterOptions, setChatFilterOptions] = useState<{ prompts: Array<{ id: number; name: string }>; models: string[] }>({ prompts: [], models: [] });
  const [msgMenuId, setMsgMenuId] = useState<number | null>(null);
  const [msgMenuPos, setMsgMenuPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const msgMenuTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [editingMsgId, setEditingMsgId] = useState<number | null>(null);
  const [editingText, setEditingText] = useState('');
  const [editingWidth, setEditingWidth] = useState<number>();
  const [renamingChatId, setRenamingChatId] = useState<number | null>(null);
  const [renamingTitle, setRenamingTitle] = useState('');
  const [deletingChatId, setDeletingChatId] = useState<number | null>(null);

  useEffect(() => {
    if (!demoFolderMenuId) return;
    const closeFolderMenu = () => setDemoFolderMenuId(null);
    window.addEventListener('click', closeFolderMenu);
    return () => window.removeEventListener('click', closeFolderMenu);
  }, [demoFolderMenuId]);
  useEffect(() => {
    if (!roomParticipantMenuId) return;
    const closeParticipantMenu = () => setRoomParticipantMenuId(null);
    window.addEventListener('click', closeParticipantMenu);
    return () => window.removeEventListener('click', closeParticipantMenu);
  }, [roomParticipantMenuId]);
  useEffect(() => {
    if (!roomMemberMenuId) return;
    const closeMemberMenu = () => setRoomMemberMenuId(null);
    window.addEventListener('click', closeMemberMenu);
    return () => window.removeEventListener('click', closeMemberMenu);
  }, [roomMemberMenuId]);
  useEffect(() => {
    if (addParticipantKind === null && inviteLink === null && changingRoomParticipantPromptId === null) return;
    const closePromptPicker = () => {
      setAddParticipantKind(null);
      setChangingRoomParticipantPromptId(null);
    };
    window.addEventListener('click', closePromptPicker);
    return () => window.removeEventListener('click', closePromptPicker);
  }, [addParticipantKind, inviteLink, changingRoomParticipantPromptId]);
  const applyRoom = useCallback((room: api.ChatRoom) => {
    setRoomCreated(room.enabled);
    setRoomMode(room.response_mode);
    setRoomAutoRespond(room.auto_respond);
    setRoomCharacters(room.agents);
    setRoomMembers(room.members ?? []);
    setNextRoomParticipant(room.next_agent_id ?? room.agents[0]?.id ?? null);
  }, [setRoomCreated, setRoomMode, setNextRoomParticipant, setRoomAutoRespond, setRoomCharacters, setRoomMembers]);
  useEffect(() => {
    const changed=(event:Event)=>{const detail=(event as CustomEvent<{chatId:number;room?:api.ChatRoom;left?:boolean;membershipChanged?:boolean}>).detail;
      if(detail?.membershipChanged)void libraryReloadRef.current?.();
      if(detail?.chatId===viewChatIdRef.current){
        if(detail.left){setViewChatId(null);setMessages([]);setRoomOpen(false);}
        else if(detail.room)applyRoom(detail.room);
      }};
    window.addEventListener('chatter:chat-room-changed',changed);
    return ()=>window.removeEventListener('chatter:chat-room-changed',changed);
  },[applyRoom, user?.id, api.API_BASE, setViewChatId, setMessages]);
  useEffect(() => {
    let cancelled = false;
    setAddParticipantKind(null);
    setChangingRoomParticipantPromptId(null);
    setRoomParticipantMenuId(null);
    setRenamingRoomParticipantId(null);
    setRenamingRoomParticipantName('');
    setRoomSaving(false);
    if (!viewChatId) {
      applyRoom({ enabled: false, response_mode: 'manual', auto_respond: true, next_agent_id: null, agents: [], members: [] });
      return () => { cancelled = true; };
    }
    applyRoom({ enabled: false, response_mode: 'manual', auto_respond: true, next_agent_id: null, agents: [], members: [] });
    setRoomLoading(true);
    void api.getChatRoom(viewChatId)
      .then(({ room }) => {
        if (!cancelled) applyRoom(room);
      })
      .catch((error) => {
        console.error('Failed to load chat room:', error);
        if (!cancelled) applyRoom({ enabled: false, response_mode: 'manual', auto_respond: true, next_agent_id: null, agents: [], members: [] });
      })
      .finally(() => {
        if (!cancelled) setRoomLoading(false);
      });
    return () => { cancelled = true; };
  }, [viewChatId, applyRoom, setRoomLoading, setRoomSaving]);
  useEffect(() => {
    if ((addParticipantKind !== 'bot' && changingRoomParticipantPromptId === null) || roomPrompts.length > 0) return;
    let cancelled = false;
    void api.getPrompts()
      .then((result) => {
        if (cancelled) return;
        setRoomPrompts([
          ...result.prompts.map(({ id, name, description }) => ({ id, name, description, kind: 'default' as const })),
          ...result.custom_prompts.map(({ id, name, description }) => ({ id, name, description, kind: 'custom' as const })),
        ]);
      })
      .catch((error) => console.error('Failed to load room prompts:', error));
    return () => { cancelled = true; };
  }, [addParticipantKind, changingRoomParticipantPromptId, roomPrompts.length]);
  const sidebarScrollRef = useRef<HTMLDivElement>(null);
  const sidebarViewport = useVirtualRows(sidebarScrollRef, `${api.API_BASE}:${user?.id ?? ''}:sidebar`, true);
  const messagesScrollRef = useRef<ChatMessagesScrollHandle>(null);
  const pendingMessageJumpRef = useRef<{ chatId: number; messageId: number; query?: string; onMissing?: () => void } | null>(null);
  const suppressNextMessageAutoScrollRef = useRef(false);
  const searchHighlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [highlightedMessageId, setHighlightedMessageId] = useState<number | null>(null);
  const [highlightedMessageQuery, setHighlightedMessageQuery] = useState('');
  const [messageJumpVersion, setMessageJumpVersion] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const confirmationComposer = useConfirmationComposer(viewChatId);
  const confirmationArrivalRef = useRef(new Map<string, number>());
  const [appearanceProposals,setAppearanceProposals]=useState<AppearanceProposal[]>([]);
  const [widgetProposals, setWidgetProposals] = useState<WidgetProposal[]>([]);
  const [layoutProposals, setLayoutProposals] = useState<ChatLayoutProposal[]>([]);
  useEffect(() => {
    setAppearanceProposals([]);
    setWidgetProposals([]);
    setLayoutProposals([]);
  }, [viewChatId, user?.id]);

  const resolveLayoutProposal = (id: string) => {
    setLayoutProposals(items => items.filter(item => item.proposal_id !== id));
    setLayoutPreview(preview => preview?.proposalId === id ? undefined : preview);
  };
  useEffect(() => { if (confirmationComposer.comment && !document.querySelector('[data-confirmation-expanded]')) textareaRef.current?.focus(); }, [confirmationComposer.comment?.id]);

  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchRequestRef=useRef<{sequence:number;abort?:AbortController}>({sequence:0});
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<api.ChatSearchResult[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const chatFindInputRef = useRef<HTMLInputElement>(null);
  const chatFindDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chatFindRequestRef = useRef(0);
  const [chatFindOpen, setChatFindOpen] = useState(false);
  const [chatFindQuery, setChatFindQuery] = useState('');
  const [chatFindResults, setChatFindResults] = useState<api.CurrentChatMessageSearchResult[]>([]);
  const [chatFindIndex, setChatFindIndex] = useState(-1);
  const [chatFindLoading, setChatFindLoading] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  useEffect(() => {
    if (!appearancePreview) return;
    setShowSettings(false);
    setLibraryOpen(false);
    setShellView('home');
    setShellOpen(Boolean(appearancePreview.shell));
  }, [appearancePreview?.id, Boolean(appearancePreview)]);
  const [settingsTarget, setSettingsTarget] = useState<(NonNullable<ReturnType<typeof nativeSettingsTarget>> & {widgetProjectId?: string}) | null>(null);
  useEffect(() => { if (!showSettings) setSettingsTarget(null); }, [showSettings]);
  useEffect(() => {
    const open = (event: Event) => {
      if (!desktopView.isFocused()) return;
      const target = nativeSettingsTarget('widgets', undefined, user?.is_admin === 1 || user?.role === 'admin', t);
      if (!target) return;
      setSettingsTarget({ ...target, widgetProjectId: (event as CustomEvent<{projectId?: string}>).detail?.projectId });
      setShowSettings(true);
    };
    window.addEventListener(OPEN_WIDGET_SETTINGS_EVENT, open);
    return () => window.removeEventListener(OPEN_WIDGET_SETTINGS_EVENT, open);
  }, [desktopView.focus, user?.is_admin, user?.role, t]);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [notificationsEnabled, setNotificationsEnabledState] = useState(true);
  const [viewerImageSrc, setViewerImageSrc] = useState<string | null>(null);
  const [viewerAttachment, setViewerAttachment] = useState<api.MessageAttachment | null>(null);
  const [viewerImageMsgId, setViewerImageMsgId] = useState<number | null>(null);
  const [viewerImageUrl, setViewerImageUrl] = useState<string | null>(null);
  const openMarkdownImage = useCallback((src: string) => {
    setViewerImageSrc(src);
    setViewerImageMsgId(null);
    setViewerImageUrl(null);
  }, []);
  const [imageDeleteTarget, setImageDeleteTarget] = useState<{ messageId: number; url: string } | null>(null);
  const [deletingImage, setDeletingImage] = useState(false);
  const openMessageImage = useCallback((src: string, messageId?: number, url?: string) => {
    setViewerImageSrc(src);
    setViewerImageMsgId(messageId ?? null);
    setViewerImageUrl(url ?? null);
  }, []);
  const requestImageDelete = useCallback((messageId: number, url: string) => {
    setImageDeleteTarget({ messageId, url });
  }, []);
  const [ttsPlayingId, setTtsPlayingId] = useState<number | null>(null);
  const [ttsPlayback, setTtsPlayback] = useState<TtsPlaybackState>(ttsGetPlaybackState);
  const [pendingMacros, setPendingMacros] = useState<Array<{ title: string; description?: string; commands: string[] }>>([]);
  const [pendingChatLinks, setPendingChatLinks] = useState<Array<{ chat_id: number; title: string }>>([]);
  const [devopsConfirmations, setDevopsConfirmations] = useState<Array<{ confirmation_id: string; server_name: string; server_id: number; host: string; command: string; description?: string; assessment?: CommandAssessmentData | null; needs_sudo_password?: boolean; sudo_password?: string; save_sudo_password?: boolean; needs_new_password?: boolean; new_password?: string; new_username?: string; _reviewing?: boolean; _verdict?: string }>>([]);
  const [pendingRunbooks, setPendingRunbooks] = useState<Array<{ id: string; title: string; content: string; commands: string[]; _reviewing?: boolean; _verdict?: string }>>([]);
  const [pendingCredsUpdates, setPendingCredsUpdates] = useState<Array<{ confirmation_id?: string; server_id: number; server_name: string; current_username: string; new_username: string; reason: string; use_ssh_key: boolean; remove_password: boolean }>>([]);
  const [mcpConfirmations,setMcpConfirmations]=useState<McpConfirmation[]>([]);
  const [pcCommandConfirmations, setPcCommandConfirmations] = useState<Array<{ confirmation_id: string; command: string; description?: string; assessment?: CommandAssessmentData | null; _reviewing?: boolean; _verdict?: string }>>([]);
  const [browserActionConfirmations, setBrowserActionConfirmations] = useState<Array<{ confirmation_id: string; action_type: 'open' | 'close_tab' | 'click' | 'fill' | 'press_key'; description: string; url?: string; text?: string; key?: 'Enter' | 'Space'; origin?: string; target_element?: { tag?: string; role?: string; text?: string; href?: string; inputType?: string; placeholder?: string; sensitive?: boolean } }>>([]);
  const [browserDownloadConfirmations, setBrowserDownloadConfirmations] = useState<Array<{ confirmation_id: string; download_id: string; filename: string; url: string; mime_type?: string; total_bytes?: number; origin?: string | null }>>([]);
  const confirmationSubmissionsRef = useRef(new Set<string>());
  const [submittingConfirmationIds, setSubmittingConfirmationIds] = useState<Set<string>>(new Set());
  const [fileActionConfirmations, setFileActionConfirmations] = useState<Array<{ confirmation_id: string; action_type: 'read' | 'write'; file_path: string; mode?: string; size_bytes?: number; content_preview?: string; start_line?: number; max_lines?: number }>>([]);
  const [editFileLinesConfirmations, setEditFileLinesConfirmations] = useState<Array<{ confirmation_id: string; file_path: string; start_line: number; end_line: number; old_content_preview?: string; new_content_preview?: string }>>([]);
  const autoApprovingFileIdsRef = useRef(new Set<string>());
  const autoApprovedFileIdsRef = useRef(new Set<string>());
  const [webcamCaptureConfirmations, setWebcamCaptureConfirmations] = useState<Array<{ confirmation_id: string; purpose: string; camera_name: string; capture_type?: 'screen'; display_id?: string }>>([]);
  const [emailConfirmations, setEmailConfirmations] = useState<Array<{
    confirmation_id: string;
    from: string;
    to: string;
    subject: string;
    body: string;
    attachments: Array<{ url: string; name: string; mime_type: string; size_bytes: number }>;
  }>>([]);
  const [modelsCatalog, setModelsCatalog] = useState<api.ModelCatalogEntry[]>([]);
  const [modelsLoading, setModelsLoading] = useState(true);
  const [modelBusy, setModelBusy] = useState(false);
  const [modelError, setModelError] = useState<string | null>(null);
  const modelOperationRef = useRef<{ epoch: number } | null>(null);
  const modelSelectionVersionRef = useRef(0);
  const modelCatalogEpochRef = useRef(-1);
  const modelScope = JSON.stringify([api.API_BASE, user?.id]);
  const modelScopeRef = useRef({ scope: modelScope, epoch: 0 });
  if (modelScopeRef.current.scope !== modelScope) modelScopeRef.current = { scope: modelScope, epoch: modelScopeRef.current.epoch + 1 };
  const [preferredModel, setPreferredModel] = useState<string | null>(null);
  const [selectedContextLimit, setSelectedContextLimit] = useState<number | null>(null);
  const [reasoningLevel, setReasoningLevel] = useState<api.ReasoningLevel | null>(null);
  const savedReasoningLevelRef = useRef<api.ReasoningLevel | null>(null);
  const modelConfigurationVersionRef = useRef(0);
  const [autoReasoningLevels, setAutoReasoningLevels] = useState<api.ReasoningLevel[]>(['none', 'minimal', 'low', 'medium', 'high', 'xhigh']);
  const [autoSupportsVision, setAutoSupportsVision] = useState<{ pro: boolean; lite: boolean }>({ pro: false, lite: false });
  const [regenHintMsgId, setRegenHintMsgId] = useState<number | null>(null);
  const [regenHintText, setRegenHintText] = useState('');
  const [openReasoningId, setOpenReasoningId] = useState<number | null>(null);
  const [openToolCallsId, setOpenToolCallsId] = useState<number | null>(null);
  const [contextTokens, setContextTokens] = useDesktopChatValue<api.ChatContextTokens | null>(desktopView,"contextTokens",()=>(null));
  const contextTokensEpochRef = useRef<number | null>(null);
  const cachePercent = contextTokens && contextTokens.latest_prompt_tokens > 0
    ? Math.max(0, Math.min(100, Math.round(contextTokens.latest_cache_hit_tokens / contextTokens.latest_prompt_tokens * 100)))
    : null;

  const [contextSummary, setContextSummary] = useState<api.ContextSummary | null>(null);

  // Subscribe to TTS state
  useEffect(() => {
    return ttsSubscribe((id, state) => { setTtsPlayingId(id); setTtsPlayback(state); });
  }, []);

  const loadModelConfiguration = useCallback(async () => {
    const epoch = modelScopeRef.current.epoch, selection = modelSelectionVersionRef.current;
    const version = ++modelConfigurationVersionRef.current;
    const current = () => composerMountedRef.current && epoch === modelScopeRef.current.epoch && version === modelConfigurationVersionRef.current;
    setModelsLoading(true);
    try {
      const res = await api.getModels();
      if (!current()) return;
      setModelError(null);
      modelCatalogEpochRef.current = epoch;
      setModelsCatalog(res.models);
      if (selection === modelSelectionVersionRef.current && modelOperationRef.current?.epoch !== epoch) setPreferredModel(res.preferred_model);
      if (res.model_selection_reset && res.model_selection_reset_notice) {
        toast.info(res.model_selection_reset_notice);
        void window.electronAPI.showDesktopNotification({
          id: 'model-selection-reset:catalog',
          title: 'Chatter',
          body: res.model_selection_reset_notice,
        }).catch(() => undefined);
      }
      if (res.auto_reasoning_levels) setAutoReasoningLevels(res.auto_reasoning_levels);
      if (res.auto_supports_vision) setAutoSupportsVision(res.auto_supports_vision);
    } catch { if (current()) { modelCatalogEpochRef.current = epoch; setModelError(t('chat.toasts.modelChangeFailed')); } }
    try {
      const res = await api.getReasoningLevel();
      if (!current()) return;
      if (selection === modelSelectionVersionRef.current && modelOperationRef.current?.epoch !== epoch) {
        savedReasoningLevelRef.current = res.reasoning_level;
        setReasoningLevel(res.reasoning_level);
      }
    } catch { if (current()) setModelError(t('chat.toasts.reasoningChangeFailed')); }
    try {
      const res = await api.getContextTokenLimit();
      if (!current()) return;
      setSelectedContextLimit(res.max_context_tokens);
    } catch {}
    if (current()) setModelsLoading(false);
  }, [modelScope, t]);

  const selectPreferredModel = useCallback(async (modelId: string | null) => {
    const epoch = modelScopeRef.current.epoch;
    if (modelCatalogEpochRef.current !== epoch || modelOperationRef.current?.epoch === epoch || modelId !== null && !modelsCatalog.some(model => model.id === modelId)) return;
    const operation = { epoch }; modelOperationRef.current = operation; modelSelectionVersionRef.current++;
    const current = () => composerMountedRef.current && modelScopeRef.current.epoch === epoch;
    setModelBusy(true); setModelError(null);
    try {
      await api.setPreferredModel(modelId);
      if (!current()) return;
      setPreferredModel(modelId);
      let currentContextLimit = selectedContextLimit;
      try { const limit = await api.getContextTokenLimit(); if (!current()) return;
        currentContextLimit = limit.max_context_tokens; setSelectedContextLimit(currentContextLimit); } catch {}
      const modelContext = modelId ? modelsCatalog.find(model => model.id === modelId)?.context_length : null;
      if (current() && modelContext && currentContextLimit && currentContextLimit > modelContext)
        toast.info(t('chat.toasts.modelContextLimited', { selected: Math.round(currentContextLimit / 1000), model: Math.round(modelContext / 1000) }));
    } catch { if (current()) { const error = t('chat.toasts.modelChangeFailed'); setModelError(error); toast.error(error); } }
    finally { if (modelOperationRef.current === operation) modelOperationRef.current = null; if (current()) setModelBusy(false); }
  }, [modelsCatalog, selectedContextLimit, t]);

  // Load models catalog + reasoning level
  useEffect(() => {
    setModelsCatalog([]); setPreferredModel(null); setSelectedContextLimit(null); setModelBusy(false); setModelError(null);
    setReasoningLevel(null); savedReasoningLevelRef.current = null;
  }, [modelScope]);
  useEffect(() => {
    void loadModelConfiguration();
  }, [loadModelConfiguration]);

  useEffect(() => {
    const refreshModels = () => { void loadModelConfiguration(); };
    const unsubscribeConnect = api.onWebSocketConnect(refreshModels);
    const unsubscribeCatalog = api.onModelCatalogUpdated(refreshModels);
    return () => {
      unsubscribeConnect();
      unsubscribeCatalog();
    };
  }, [loadModelConfiguration]);

  const currentAvatarStateRef = useRef<SetDisplayStatePayload | null>(null);

  const beginConfirmationSubmission = useCallback((confirmationId: string) => {
    if (confirmationSubmissionsRef.current.has(confirmationId)) return false;
    confirmationSubmissionsRef.current.add(confirmationId);
    setSubmittingConfirmationIds(new Set(confirmationSubmissionsRef.current));
    return true;
  }, []);

  const finishConfirmationSubmission = useCallback((confirmationId: string) => {
    confirmationSubmissionsRef.current.delete(confirmationId);
    setSubmittingConfirmationIds(new Set(confirmationSubmissionsRef.current));
  }, []);

  const notificationActions = useMemo(() => ({
    open: t('chat.desktopNotifications.open'),
    allow: t('chat.desktopNotifications.allow'),
    decline: t('chat.desktopNotifications.decline'),
  }), [t]);

  const showNativeNotification = useCallback((payload: {
    id: string;
    title: string;
    body: string;
    chatId?: number;
    confirmationId?: string;
    sensitive?: boolean;
    reviewOnly?: boolean;
    actions?: { open: string; allow: string; decline: string };
  }) => {
    void window.electronAPI.showDesktopNotification(payload).catch((error) => {
      console.warn('[notifications] failed to show:', error);
    });
  }, []);

  const notifyAssistantResponse = useCallback((messageId: number, chatId: number, text: string) => {
    const body = cleanNotificationText(text);
    if (!body || messageId <= 0) return;
    showNativeNotification({ id: `message:${messageId}`, title: 'Chatter', body, chatId });
  }, [showNativeNotification]);

  useEffect(() => {
    void window.electronAPI.getNotificationsEnabled().then(setNotificationsEnabledState).catch(() => undefined);
    void window.electronAPI.setNotificationLabels({
      open: t('chat.desktopNotifications.openChatter'),
      notifications: t('chat.desktopNotifications.notifications'),
      quit: t('chat.desktopNotifications.quit'),
      searchVerification: t('chat.desktopNotifications.searchVerification'),
    });
    const removeEnabled = window.electronAPI.onNotificationsEnabledChanged(setNotificationsEnabledState);
    const removeOpenChat = window.electronAPI.onNotificationOpenChat(({ chatId }) => {
      if (!Number.isFinite(chatId)||!desktopView.isFocused()) return;
      setViewChatId(chatId);

    });
    return () => {
      removeEnabled();
      removeOpenChat();
    };
  }, [t, setViewChatId]);

  const applyAvatarState = useCallback((state: SetDisplayStatePayload) => {
    currentAvatarStateRef.current = {
      ...(currentAvatarStateRef.current || {}),
      ...state,
      ...(state.clear_loop ? { loop_reaction: undefined } : {}),
    };
    dispatchAvatarState(state);
  }, []);

  // Доступные уровни reasoning: для ручной модели — по её capability, для auto — все
  const availableLevels = useMemo<(api.ReasoningLevel | null)[]>(() => {
    if (preferredModel) {
      const model = modelsCatalog.find(m => m.id === preferredModel);
      if (model?.reasoning_levels) return [null, ...model.reasoning_levels];
      return [null]; // модель не поддерживает reasoning
    }
    return [null, ...autoReasoningLevels];
  }, [preferredModel, modelsCatalog, autoReasoningLevels]);

  const selectReasoningLevel = useCallback(async (level: api.ReasoningLevel | null) => {
    const epoch = modelScopeRef.current.epoch;
    if (modelsLoading || modelCatalogEpochRef.current !== epoch || modelOperationRef.current?.epoch === epoch || !availableLevels.includes(level)) return;
    const operation = { epoch }; modelOperationRef.current = operation; modelSelectionVersionRef.current++;
    const current = () => composerMountedRef.current && modelScopeRef.current.epoch === epoch;
    setModelBusy(true); setModelError(null);
    try {
      await api.setReasoningLevel(level);
      if (current()) { savedReasoningLevelRef.current = level; setReasoningLevel(level); }
    } catch {
      if (current()) { setReasoningLevel(savedReasoningLevelRef.current); const error = t('chat.toasts.reasoningChangeFailed'); setModelError(error); toast.error(error); }
    } finally { if (modelOperationRef.current === operation) modelOperationRef.current = null; if (current()) setModelBusy(false); }
  }, [modelsLoading, availableLevels, t]);

  const LEVEL_LABELS: Record<string, string> = {
    'null': t('chat.reasoning.auto'), 'none': t('chat.reasoning.off'), 'minimal': t('chat.reasoning.minimalShort'), 'low': t('chat.reasoning.lowShort'), 'medium': t('chat.reasoning.mediumShort'), 'high': t('chat.reasoning.highShort'), 'xhigh': t('chat.reasoning.maxShort'),
  };

  const maxImageBytes = user?.image_attachments_allowed
    ? Math.max(
        0,
        Math.floor(
          user.max_image_attachments_total_bytes
          || DEFAULT_MAX_IMAGE_ATTACHMENTS_TOTAL_BYTES,
        ),
      )
    : 0;
  const maxImageCount = user?.image_attachments_allowed
    ? Math.max(0, Math.floor(user.max_image_attachments_per_request || 50))
    : 0;
  const attachedImageBytes = useMemo(
    () => attachedImages.reduce((total, image) => total + image.size_bytes, 0),
    [attachedImages],
  );
  const composerScopeRef = useRef({ key: '', epoch: 0 });
  const composerScope = JSON.stringify([api.API_BASE, user?.id, viewChatId]);
  if (composerScopeRef.current.key !== composerScope) composerScopeRef.current = { key: composerScope, epoch: composerScopeRef.current.epoch + 1 };
  const activeReply = viewChatId ? roomStreamBuffersRef.current.get(viewChatId)?.read() : null;
  const attachmentsBlocked = sending && (roomCreated || activeReply?.can_queue_messages !== true);
  const composerContextRef = useRef<{ chatId: number | null; epoch: number; attachmentsBlocked: boolean; images: ImageItem[]; documents: DocumentItem[]; maxImageCount: number; maxImageBytes: number } | null>(null);
  composerContextRef.current = { chatId: viewChatId, epoch: composerScopeRef.current.epoch, attachmentsBlocked, images: attachedImages, documents: attachedDocuments, maxImageCount, maxImageBytes };
  useEffect(() => { composerMountedRef.current = true; return () => { composerMountedRef.current = false; }; }, []);

  const libraryScope = JSON.stringify([api.API_BASE, user?.id, demoPromptFilter, demoModelFilter, demoFilesFilter, demoImagesFilter]);
  const libraryScopeRef = useRef<string | null>(libraryScope);
  const libraryMountedRef = useRef(true);
  const libraryEpochRef = useRef(0);
  if (libraryScopeRef.current !== libraryScope) libraryEpochRef.current++;
  libraryScopeRef.current = libraryScope;
  const libraryPending = useRef<{ scope: string; epoch: number; operation: string } | null>(null);
  const [libraryStatus, setLibraryStatus] = useState<{ scope: string; epoch: number; busy: boolean; operation: string | null; error: string | null }>({ scope: libraryScope, epoch: 0, busy: false, operation: null, error: null });
  const libraryReadyRef = useRef(false);
  const libraryReloadRef = useRef<(() => Promise<void>) | null>(null);
  useEffect(() => { libraryMountedRef.current = true; return () => { libraryEpochRef.current++; libraryMountedRef.current = false; }; }, []);
  const runLibraryMutation = async (operation: string, perform: (current: () => boolean) => Promise<void | boolean>, failure = t('auth.error.generic')) => {
    const scope = libraryScopeRef.current;
    if (!scope || !libraryMountedRef.current || !libraryReadyRef.current || libraryPending.current) return false;
    const token = { scope, epoch: libraryEpochRef.current, operation };
    libraryPending.current = token;
    setLibraryStatus({ ...token, busy: true, error: null });
    const current = () => libraryMountedRef.current && libraryScopeRef.current === scope && libraryEpochRef.current === token.epoch && libraryPending.current === token;
    let error: string | null = null;
    try { const result = await perform(current); return current() && result !== false; }
    catch (reason) {
      if (current()) { error = reason instanceof Error && reason.message === 'chat_empty' ? t('chat.toasts.emptyChat') : failure; toast.error(error); }
      return false;
    } finally {
      const sameScope = current();
      if (libraryPending.current === token) {
        libraryPending.current = null;
        if (libraryMountedRef.current && libraryScopeRef.current !== null) setLibraryStatus({ scope: libraryScopeRef.current, epoch: libraryEpochRef.current,
          busy: false, operation: sameScope ? operation : null, error: sameScope ? error : null });
        // A mutation may finish after the user changed filters/accounts. Reconcile using
        // the current loader; never replay the obsolete callback's filters or credentials.
        if (!sameScope && libraryMountedRef.current) void libraryReloadRef.current?.();
      }
    }
  };

  const updateSectionPaging = useCallback((next: Record<ChatSectionKey, ChatSectionPaging>) => {
    sectionPagingRef.current = next;
    setSectionPaging(next);
  }, []);

  const getCurrentChatFilters = useCallback((): api.ChatListFilters => ({
    promptId: demoPromptFilter === 'all' ? undefined : Number(demoPromptFilter),
    model: demoModelFilter === 'all' ? undefined : demoModelFilter,
    hasFiles: demoFilesFilter,
    hasImages: demoImagesFilter,
  }), [demoPromptFilter, demoModelFilter, demoFilesFilter, demoImagesFilter]);
  libraryReadyRef.current = !loadingChats && !Object.values(sectionPaging).some(section => section.loading)
    && chatListScopeRef.current === JSON.stringify([api.API_BASE, user?.id ?? null, getCurrentChatFilters()]);
  const libraryBusy = !libraryReadyRef.current || Boolean(libraryPending.current);

  const loadChats = useCallback(async () => {
    const generation = ++chatListGenerationRef.current;
    const selectionVersion = chatSelectionVersionRef.current;
    const filters = getCurrentChatFilters();
    const scope = JSON.stringify([api.API_BASE, user?.id ?? null, filters]);
    const sameScope = chatListScopeRef.current === scope;
    const previous = sameScope ? sectionPagingRef.current : {};
    chatListScopeRef.current = scope;
    if (!sameScope) {
      setChats([]);
      setChatFolders([]);
      setUnfiledChatCount(0);
      setActivityDays(undefined);
      updateSectionPaging({} as Record<ChatSectionKey, ChatSectionPaging>);
    } else {
      // Pause section pagination while its loaded prefix is being refreshed.
      const refreshing = { ...sectionPagingRef.current };
      for (const key of Object.keys(refreshing) as ChatSectionKey[])
        refreshing[key] = { ...refreshing[key], loading: true };
      updateSectionPaging(refreshing as Record<ChatSectionKey, ChatSectionPaging>);
    }
    setLoadingChats(true);
    try {
      const activityRevision = activityRevisionRef.current;
      const [snapshot, filterOptions] = await Promise.all([
        loadChatSidebar(api, filters, previous, () => generation === chatListGenerationRef.current,viewChatIdRef.current),
        api.getChatFilterOptions().catch(() => null),
      ]);
      if (!snapshot || generation !== chatListGenerationRef.current) return;
      setChats(snapshot.chats);
      setChatFolders(snapshot.folders);
      setUnfiledChatCount(snapshot.unfiled_count);
      if (activityRevision === activityRevisionRef.current && pendingActivityRef.current.size === 0)
        setActivityDays(snapshot.unfiled_activity_days);
      if (filterOptions) setChatFilterOptions(filterOptions);
      updateSectionPaging(snapshot.paging as Record<ChatSectionKey, ChatSectionPaging>);
      if (selectionVersion === chatSelectionVersionRef.current) desktopView.initialize(snapshot.chats[0]?.id??null);
    } catch (err) {
      console.error('Failed to load chats:', err);
      if (generation === chatListGenerationRef.current) {
        // Old section requests were invalidated by this refresh; let them be retried.
        const paging = { ...sectionPagingRef.current };
        for (const key of Object.keys(paging) as ChatSectionKey[])
          paging[key] = { ...paging[key], loading: false };
        updateSectionPaging(paging);
      }
    } finally {
      if (generation === chatListGenerationRef.current) setLoadingChats(false);
    }
  }, [getCurrentChatFilters, updateSectionPaging, user?.id, desktopView.initialize]);
  libraryReloadRef.current = loadChats;

  const loadChatSection = useCallback(async (folderId: number | null) => {
    if (searchQuery.trim().length >= 3 || libraryPending.current) return;
    const key: ChatSectionKey = folderId === null ? 'unfiled' : `folder:${folderId}`;
    const current = sectionPagingRef.current[key];
    if (!current || current.loading || !current.hasMore) return;
    const generation = chatListGenerationRef.current;
    const requestOffset = current.offset;
    updateSectionPaging({
      ...sectionPagingRef.current,
      [key]: { ...current, loading: true },
    });
    try {
      const res = await api.getChats(CHAT_PAGE_SIZE, requestOffset, {
        ...getCurrentChatFilters(),
        folderId,
      });
      if (generation !== chatListGenerationRef.current) return;
      if (res.chats.length > 0) {
        setChats(prev => {
          const seen = new Set(prev.map(chat => chat.id));
          const next = res.chats
            .filter(chat => !seen.has(chat.id))
            .map((chat) => ({ ...chat, folder_id: chat.folder_id ?? null }));
          return [...prev, ...next];
        });
      }
      const nextOffset = requestOffset + res.chats.length;
      const total = Number.isFinite(res.total) ? res.total : current.total;
      updateSectionPaging({
        ...sectionPagingRef.current,
        [key]: {
          offset: nextOffset,
          total,
          hasMore: Number.isFinite(res.total) ? nextOffset < total : res.chats.length === CHAT_PAGE_SIZE,
          loading: false,
        },
      });
    } catch (err) {
      console.error('Failed to load chat folder:', err);
      if (generation === chatListGenerationRef.current) {
        const latest = sectionPagingRef.current[key];
        if (latest) updateSectionPaging({ ...sectionPagingRef.current, [key]: { ...latest, loading: false } });
      }
    }
  }, [getCurrentChatFilters, searchQuery, updateSectionPaging]);

  const refreshChatListMetadata = useCallback(async () => {
    const generation = chatListGenerationRef.current;
    try {
      const activityRevision = activityRevisionRef.current;
      const folderRes = await api.getChatFolders(getCurrentChatFilters());
      if (generation !== chatListGenerationRef.current) return;
      if (activityRevision === activityRevisionRef.current && pendingActivityRef.current.size === 0)
        setActivityDays(folderRes.unfiled_activity_days);
      setChatFolders(folderRes.folders.map((folder) => ({
        ...folder,
        chat_count: Number.isFinite(folder.chat_count) ? folder.chat_count : 0,
      })));
      setUnfiledChatCount(Number.isFinite(folderRes.unfiled_count) ? folderRes.unfiled_count : 0);

      const nextPaging = { ...sectionPagingRef.current };
      const knownKeys = new Set<ChatSectionKey>(['unfiled']);
      for (const folder of folderRes.folders) {
        const key: ChatSectionKey = `folder:${folder.id}`;
        knownKeys.add(key);
        const total = Math.max(0, Number(folder.chat_count) || 0);
        const current = nextPaging[key] ?? { offset: 0, total, hasMore: total > 0, loading: false };
        nextPaging[key] = { ...current, total, hasMore: current.offset < total };
      }
      for (const key of Object.keys(nextPaging) as ChatSectionKey[]) {
        if (!knownKeys.has(key)) delete nextPaging[key];
      }
      const unfiledTotal = Math.max(0, Number(folderRes.unfiled_count) || 0);
      const currentUnfiled = nextPaging.unfiled ?? { offset: 0, total: unfiledTotal, hasMore: unfiledTotal > 0, loading: false };
      nextPaging.unfiled = { ...currentUnfiled, total: unfiledTotal, hasMore: currentUnfiled.offset < unfiledTotal };
      updateSectionPaging(nextPaging);
    } catch (err) {
      console.error('Failed to refresh chat list metadata:', err);
    }
  }, [getCurrentChatFilters, updateSectionPaging]);

  useEffect(() => {
    void loadChats();
    return () => { chatListGenerationRef.current++; };
  }, [loadChats]);
  useEffect(() => {
    if (activityRefresh > 0) void refreshChatListMetadata();
  }, [activityRefresh, refreshChatListMetadata]);

  useEffect(() => { messagesChatIdRef.current = null; }, [messageCache]);

  useEffect(() => {
    if (viewChatId !== null && messagesChatIdRef.current === viewChatId && !sending) {
      messageCache.remember(viewChatId, messages, hasMoreMessages, charBudget);
    }
  }, [viewChatId, messages, hasMoreMessages, charBudget, sending, messageCache]);

  const restoreRoomStream = (chatId: number) => {
    if (viewChatIdRef.current !== chatId) return;
    const snapshot = roomStreamBuffersRef.current.get(chatId)?.read();
    if (!snapshot) return;
    const existing = roomEventAgentMsgIds.current.get(chatId);
    const tempId = existing?.streamId === snapshot.stream_id ? existing.tempId : -(Date.now() + 1);
    roomEventAgentMsgIds.current.set(chatId, {
      agentId: snapshot.agent_id, tempId, created: true, streamId: snapshot.stream_id,
      promptId: snapshot.prompt_id ?? null, promptName: snapshot.prompt_name || 'Chatter', promptImageUrl: snapshot.prompt_image_url ?? null,
    });
    roomStreamChatIdsRef.current.add(chatId);
    setSending(true);
    setStreamingMsgId(tempId);
    setStreamingState(snapshot.content ? 'content' : snapshot.reasoning_content ? 'reasoning' : 'idle');
    const hasActivity = Boolean(snapshot.content || snapshot.reasoning_content || snapshot.tool_status || snapshot.work_log?.length || snapshot.subagents?.length || snapshot.intuition);
    setShowTyping(!hasActivity);
    setTypingIdentity(hasActivity ? null : { name: snapshot.prompt_name || 'Chatter', imageUrl: snapshot.prompt_image_url ?? null });
    if (!hasActivity) return;
    suppressNextMessageAutoScrollRef.current = true;
    setMessages(previous => {
      const messages = previous.filter(message => message.id !== tempId && message.id !== snapshot.regenerate_message_id);
      return [...messages, { id: tempId, role: 'assistant', content: snapshot.content, reasoning_content: snapshot.reasoning_content || null, tool_status: snapshot.tool_status, intermediate_messages: snapshot.intermediate_messages, work_log: snapshot.work_log,
        created_at: snapshot.created_at, agent_id: snapshot.agent_id, prompt_id: snapshot.prompt_id ?? null,
        prompt_name: snapshot.prompt_name ?? null, prompt_image_url: snapshot.prompt_image_url ?? null,
        streamingIntuition: snapshot.intuition, subagents: snapshot.subagents }];
    });
  };

  useEffect(() => {
    if (viewChatId) {
      prevMsgCountRef.current = 0;
      markAsRead(viewChatId);
    }
    // Switching chats must not keep the previous chat's generation state
    // (otherwise a running room queue leaves `sending` stuck in the new chat).
    // But if we switch BACK into a room whose queue is still running, the
    // composer must stay blocked.
    if (viewChatId !== null && roomStreamChatIdsRef.current.has(viewChatId)) {
      setSending(true);
    } else {
      setSending(false);
    }
    // Reload persisted history, then restore the current response from status.
    setShowTyping(false);
    setTypingIdentity(null);
    setStreamingState('idle');
    setStreamingMsgId(null);
    // NOTE: do not clear roomEventAgentMsgIds here — it tracks in-flight
    // server-side streams across chat switches (cleared on chat_queue_done).
    let request = 0, disposed = false;
    const sync = async () => {
      if (viewChatId === null) return;
      const chatId = viewChatId, currentRequest = ++request;
      const valid = () => !disposed && currentRequest === request && viewChatIdRef.current === chatId;
      const beforeLoad = roomStreamRevisionRef.current.get(chatId) ?? 0;
      const beforeHistory = messageCache.revision(chatId);
      await loadMessages(chatId, valid);
      if (!valid()) return;
      restoreRoomStream(chatId);
      const beforeStatus = roomStreamRevisionRef.current.get(chatId) ?? 0;
      try {
        const voiceSession = conversationRef.current;
        const workerRevision = voiceSession?.workerRevision;
        const status = await api.getRoomStreamStatus(chatId, desktopView.viewId);
        if (!valid()) return;
        if (voiceSession?.chatId === chatId && conversationRef.current === voiceSession && workerRevision === voiceSession.workerRevision) {
          const reports = status.conversation_worker_reports_ready ?? (status.conversation_worker_ready ? [status.conversation_worker_ready] : []);
          if (!status.active) voiceSession.delivery = undefined;
          setWorkerReady(reports.filter(report => !report.view_id || report.view_id === desktopView.viewId).map(report => report.worker_id));
        }
        const changed = beforeStatus !== (roomStreamRevisionRef.current.get(chatId) ?? 0);
        const cached = roomStreamBuffersRef.current.get(chatId);
        if (status.stream && (!changed || cached?.streamId === status.stream.stream_id)) {
          const buffer = cached?.streamId === status.stream.stream_id ? cached : new RoomStreamBuffer(status.stream.stream_id);
          buffer.restore(status.stream);
          roomStreamBuffersRef.current.set(chatId, buffer);
          syncLiveVoice(chatId, buffer.read());
          if (beforeHistory !== messageCache.revision(chatId)) await loadMessages(chatId, valid);
          if (valid()) restoreRoomStream(chatId);
        } else if (!changed) {
          setSending(status.active);
          if (!status.active) {
            if (liveVoice.current?.chatId === chatId && !liveVoice.current.finished) cancelVoiceReply(chatId);
            roomStreamBuffersRef.current.delete(chatId);
            roomEventAgentMsgIds.current.delete(chatId);
            roomStreamChatIdsRef.current.delete(chatId);
            setShowTyping(false); setTypingIdentity(null); setStreamingState('idle'); setStreamingMsgId(null);
            // A done event may have arrived while history was being fetched.
            if (beforeLoad !== beforeStatus || cached) {
              await loadMessages(chatId, valid);
              if (valid()) restoreRoomStream(chatId);
            }
          }
        }
      } catch { /* Existing live events keep working if status is unavailable. */ }
    };
    void sync();
    const unsubscribe = api.onWebSocketConnect(() => { void sync(); });
    return () => { disposed = true; unsubscribe(); };
  }, [viewChatId, messageCache, cancelVoiceReply, syncLiveVoice, setSending, setShowTyping, setTypingIdentity]);

  // Register global handler for scheduler task_result events
  useEffect(() => {
    api.onTaskResult((data) => {
      const taskText = cleanNotificationText(data.text);
      if (taskText) {
        showNativeNotification({
          id: `task:${data.chat_id}:${Date.now()}`,
          title: t('chat.desktopNotifications.taskTitle'),
          body: taskText,
          chatId: data.chat_id,
        });
      }
      if (data.chat_id && chatsRef.current.some(chat => chat.id === data.chat_id)) {
        promoteChat(data.chat_id);
      } else if (data.chat_id || data.is_new_chat) {
        // A task can target a chat outside the pages loaded in this client.
        void loadChats();
      }

      if (data.chat_id && data.chat_id === viewChatId) {
        // Task belongs to currently open chat — reload messages from DB
        loadMessages(data.chat_id);
      } else if (data.chat_id) {
        // Task is from a different chat — increment unread badge
        incrementUnread(data.chat_id);
      }
    });
  }, [viewChatId, loadChats, showNativeNotification, t, promoteChat]);

  // External clients write into the same backend chat. Refresh the open
  // conversation when their user message and final answer are persisted.
  useEffect(() => api.onChatUpdated((data) => {
    // Known chats need only a local reorder, not a sidebar reset + refetch.
    if (chatsRef.current.some(chat => chat.id === data.chat_id)) {
      promoteChat(data.chat_id);
    } else {
      // Preserve discovery of new/external chats not loaded in this client yet.
      void loadChats();
    }
    if (data.chat_id === viewChatId) {
      void loadMessages(data.chat_id);
    } else if (data.phase === 'assistant') {
      incrementUnread(data.chat_id);
    }
  }), [viewChatId, loadChats, promoteChat]);

  const refreshContextTokens = useCallback(async (chatId: number) => {
    const epoch = composerScopeRef.current.epoch;
    try {
      const tokens = await api.getChatContextTokens(chatId);
      if (viewChatIdRef.current !== chatId || composerScopeRef.current.epoch !== epoch || !composerMountedRef.current) return;
      contextTokensEpochRef.current = epoch;
      setContextTokens(tokens);
      const summary = tokens.context_summary ?? null;
      setContextSummary(summary);
    } catch (err) {
      console.error('Failed to load context tokens:', err);
    }
  }, [setContextTokens]);
  useEffect(() => { setContextTokens(null); setContextSummary(null); }, [composerScope, setContextTokens]);

  const loadMessages = useCallback(async (chatId: number, isCurrent: () => boolean = () => true) => {
    const cached = messageCache.read(chatId);
    if (isCurrent() && viewChatIdRef.current === chatId && messagesChatIdRef.current !== chatId) {
      messagesChatIdRef.current = chatId;
      suppressNextMessageAutoScrollRef.current = true;
      setMessages(cached ? messageCache.project(chatId, cached.messages) : []);
      setHasMoreMessages(cached?.hasMore ?? false);
    }
    const revision = messageCache.revision(chatId);
    setLoadingMessages(!cached);
    setContextSummary(null);
    // Reset character budget — each chat starts with a fresh budget
    setCharBudget(cached?.renderBudget ?? getRenderPerfBudget());
    try {
      const pendingJump = pendingMessageJumpRef.current?.chatId === chatId
        ? pendingMessageJumpRef.current
        : null;
      const pageSize = pendingJump ? MESSAGE_JUMP_PAGE_SIZE : MESSAGE_PAGE_SIZE;
      let offset = 0;
      let res = await api.getMessages(chatId, pageSize, offset);
      let loadedMessages = res.messages;
      const variants = res.variants ?? [];
      let lastBatchSize = res.messages.length;

      // The messages endpoint pages by descending ID, with each page returned oldest first.
      while (
        (pendingJump
          ? isCurrent() && viewChatIdRef.current === chatId
            && pendingMessageJumpRef.current === pendingJump && loadedMessages[0]?.id > pendingJump.messageId
          : loadedMessages.length < (cached?.messages.length ?? 0))
        && lastBatchSize === pageSize
      ) {
        offset += lastBatchSize;
        res = await api.getMessages(chatId, pageSize, offset);
        lastBatchSize = res.messages.length;
        loadedMessages = [...res.messages, ...loadedMessages];
      }

      if (pendingJump && pendingMessageJumpRef.current === pendingJump
        && isCurrent() && viewChatIdRef.current === chatId) {
        const targetIndex = loadedMessages.findIndex(message => message.id === pendingJump.messageId);
        if (targetIndex >= 0) {
          const charsThroughTarget = loadedMessages
            .slice(targetIndex)
            .reduce((sum, message) => sum + (message.content?.length ?? 0), 0);
          setCharBudget(Math.max(getRenderPerfBudget(), charsThroughTarget + getRenderPerfStep()));
        } else {
          pendingMessageJumpRef.current = null;
          pendingJump.onMissing?.();
        }
      }

      if (revision !== messageCache.revision(chatId)) return;
      messageCache.receiveVariants(chatId, variants);
      loadedMessages = messageCache.project(chatId, loadedMessages);
      messageCache.remember(chatId, loadedMessages, lastBatchSize === pageSize);
      if (!isCurrent() || viewChatIdRef.current !== chatId) return;
      messagesChatIdRef.current = chatId;
      suppressNextMessageAutoScrollRef.current = true;
      setMessages(loadedMessages);
      setHasMoreMessages(lastBatchSize === pageSize);
      refreshContextTokens(chatId);
    } catch (err) {
      console.error('Failed to load messages:', err);
      if(err instanceof api.ApiError && [403,404].includes(err.status)&&isCurrent()&&viewChatIdRef.current===chatId){workspace.removeTab(chatId);setViewChatId(null);setMessages([]);}
    } finally {
      if (isCurrent() && viewChatIdRef.current === chatId) setLoadingMessages(false);
    }
  }, [refreshContextTokens, messageCache, setViewChatId, setMessages, setLoadingMessages, setHasMoreMessages, setCharBudget]);

  useEffect(() => api.onBackendRestored(() => {
    void loadChats();
    void loadModelConfiguration();
    const chatId = viewChatIdRef.current;
    if (chatId !== null) void loadMessages(chatId).then(() => restoreRoomStream(chatId));
  }), [loadChats, loadMessages, loadModelConfiguration]);

  const loadOlderMessages = useCallback(async () => {
    if (!viewChatId || loadingMessages || loadingOlderMessages || !hasMoreMessages
      || olderMessagesRequestRef.current || messagesChatIdRef.current !== viewChatId) return;
    const chatId = viewChatId;
    const request = {};
    olderMessagesRequestRef.current = request;
    const isCurrent = () => olderMessagesRequestRef.current === request && viewChatIdRef.current === chatId;
    setLoadingOlderMessages(true);
    setOlderMessagesError(false);
    try {
      const res = await api.getMessages(chatId, MESSAGE_PAGE_SIZE, messages.length);
      if (!isCurrent()) return;
      setHasMoreMessages(res.messages.length === MESSAGE_PAGE_SIZE);
      if (res.messages.length > 0) {
        const loadedChars = res.messages.reduce((sum, m) => sum + (m.content?.length ?? 0), 0);
        setCharBudget(prev => prev + loadedChars + getRenderPerfStep());
        suppressNextMessageAutoScrollRef.current = true;
        setMessages(prev => {
          const existing = new Set(prev.map(message => message.id));
          const older = res.messages.filter(message => !existing.has(message.id));
          return older.length ? [...older, ...prev] : prev;
        });
      }
    } catch (err) {
      if (!isCurrent()) return;
      setOlderMessagesError(true);
      console.error('Failed to load older messages:', err);
    } finally {
      if (isCurrent()) {
        olderMessagesRequestRef.current = null;
        setLoadingOlderMessages(false);
      }
    }
  }, [viewChatId, loadingMessages, loadingOlderMessages, hasMoreMessages, messages.length, setMessages, setLoadingOlderMessages, setOlderMessagesError, setHasMoreMessages, setCharBudget]);

  /**
   * Срез сообщений для DOM-рендера. Идём с конца (свежие) к началу (старые):
   *   1. Первые MIN_VISIBLE_MESSAGES показываем всегда, независимо от бюджета.
   *   2. Дальше копим сумму длин content, пока не упрётся в charBudget.
   *   3. Страховка: если следующее сообщение превышает остаток бюджета —
   *      показываем его целиком (не прячем одно сообщение).
   */
  /** Promoted newspaper chats keep model-payload rows ([ACTIVE_VIEW] /
   *  [NEWSPAPER CONTEXT ...]) in history — never shown as conversation. */
  const displayMessages = useMemo<ChatPageMessage[]>(() =>
    messages.filter(message =>
      !message.content?.startsWith('[ACTIVE_VIEW]')
      && !message.content?.startsWith('[NEWSPAPER CONTEXT')),
    [messages]);

  const visibleMessages = useMemo<ChatPageMessage[]>(() => {
    if (displayMessages.length <= MIN_VISIBLE_MESSAGES) return displayMessages;
    let sumChars = 0;
    let cutIndex = displayMessages.length;
    for (let i = displayMessages.length - 1; i >= 0; i--) {
      const len = displayMessages[i].content?.length ?? 0;
      const withinMin = i >= displayMessages.length - MIN_VISIBLE_MESSAGES;
      if (!withinMin && sumChars + len > charBudget) {
        cutIndex = i + 1;
        break;
      }
      sumChars += len;
      cutIndex = i;
    }
    return displayMessages.slice(Math.max(0, cutIndex));
  }, [displayMessages, charBudget]);

  const contextSummaryInsertMessageId = useMemo(() => {
    if (!contextSummary || visibleMessages.length === 0) return null;
    return visibleMessages.find((message) =>
      typeof message.timeline_index === 'number'
      && message.timeline_index > contextSummary.through_timeline_index)?.id
      ?? visibleMessages[0].id;
  }, [contextSummary, visibleMessages]);

  useLayoutEffect(() => {
    const pendingJump = pendingMessageJumpRef.current;
    if (!pendingJump || pendingJump.chatId !== viewChatId) return;
    if (!visibleMessages.some(message => message.id === pendingJump.messageId)) return;
    if (!messagesScrollRef.current?.scrollToMessage(pendingJump.messageId)) return;

    suppressNextMessageAutoScrollRef.current = true;
    pendingMessageJumpRef.current = null;
    setHighlightedMessageId(pendingJump.messageId);
    setHighlightedMessageQuery(pendingJump.query ?? '');
    if (searchHighlightTimerRef.current) clearTimeout(searchHighlightTimerRef.current);
    searchHighlightTimerRef.current = setTimeout(() => {
      setHighlightedMessageId(current => current === pendingJump.messageId ? null : current);
      setHighlightedMessageQuery('');
      searchHighlightTimerRef.current = null;
    }, 2400);
  }, [viewChatId, messageJumpVersion, visibleMessages]);

  /** How many messages are hidden (not rendered in DOM) beyond visibleMessages. */
  const hiddenMessagesCount = displayMessages.length - visibleMessages.length;

  /** Reveal cached history before requesting another server page. */
  const showMoreHidden = useCallback(() => {
    if (hiddenMessagesCount > 0) {
      // Always reveal at least one message, even when it exceeds an entire budget step.
      const nextMessageIndex = hiddenMessagesCount - 1;
      const charsThroughNext = displayMessages.slice(nextMessageIndex)
        .reduce((sum, message) => sum + (message.content?.length ?? 0), 0);
      setCharBudget(prev => Math.max(prev + getRenderPerfStep(), charsThroughNext));
    } else {
      void loadOlderMessages();
    }
  }, [displayMessages, hiddenMessagesCount, loadOlderMessages, setCharBudget]);

  const selectChat = async (chatId: number) => {
    if (appearanceShell?.scope !== 'workspace') setShellOpen(false);
    if (appearanceShell) setShellView('conversation');
    const selectionScope = libraryScopeRef.current, selectionEpoch = libraryEpochRef.current;
    const version = ++chatSelectionVersionRef.current;
    setViewChatId(chatId);
    if (libraryOpen) closeChatLibrary();
    try {
      const metadata = await api.getChatFolders(getCurrentChatFilters(),undefined,chatId);
      if(!metadata.active_chat)throw new api.ApiError(404,'chat_not_found');
      if (selectionScope === libraryScopeRef.current && selectionEpoch === libraryEpochRef.current && chatSelectionVersionRef.current === version)
        setChats(previous=>{const item=metadata.active_chat!;return previous.some(chat=>chat.id===item.id)?previous.map(chat=>chat.id===item.id?{...chat,...item}:chat):[item,...previous];});
    } catch (error) {
      if (error instanceof api.ApiError && (error.status === 404 || error.status === 403)) {
        workspace.removeTab(chatId);
        if (chatSelectionVersionRef.current === version) setViewChatId(null);
      }
    }
  };

  const closeWorkspaceTab = (chatId: number) => {
    workspace.removeTab(chatId);
    if (chatId !== viewChatId) return;
    const index = workspace.tabs.findIndex(tab => tab.id === chatId);
    const neighbor = workspace.tabs[index + 1] ?? workspace.tabs[index - 1];
    if (neighbor) {
      void selectChat(neighbor.id);
    } else {
      chatSelectionVersionRef.current++;
      setViewChatId(null);
    }
  };

  const handleCreateChat = async (draft?: string) => {
    if (appearanceShell?.scope !== 'workspace') setShellOpen(false);
    try {
      const res = await api.createChat();
      const hasActiveFilters = Object.values(getCurrentChatFilters()).some((value) => value !== undefined && value !== false);
      if (!hasActiveFilters) {
        const createdChat: api.ChatInfo = res.chat ?? {
          id: res.chat_id, is_owner: true, bot_hidden: false,
          title: t('chat.sidebar.newChat'),
          folder_id: null,
          created_at: Math.floor(Date.now() / 1000),
        };
        setChats((current) => current.some((chat) => chat.id === createdChat.id)
          ? current
          : [createdChat, ...current]);
        setUnfiledChatCount((current) => current + 1);
        const paging = sectionPagingRef.current.unfiled;
        if (paging) {
          updateSectionPaging({
            ...sectionPagingRef.current,
            unfiled: {
              ...paging,
              offset: paging.offset + 1,
              total: paging.total + 1,
              hasMore: paging.offset + 1 < paging.total + 1,
            },
          });
        }
      }
      selectChat(res.chat_id);
      if (draft !== undefined) {
        setInput(draft);
        setShowSettings(false);
      }
      void refreshChatListMetadata();
    } catch (err) {
      console.error('Failed to create chat:', err);
    }
  };

  const removeAttachedImage = useCallback((index: number) => {
    setAttachedImages((prev) => {
      const removed = prev[index];
      if (removed) URL.revokeObjectURL(removed.preview);
      return prev.filter((_, i) => i !== index);
    });
  }, [setAttachedImages]);

  const clearAttachedImages = useCallback(() => {
    setAttachedImages((prev) => {
      prev.forEach((img) => URL.revokeObjectURL(img.preview));
      return [];
    });
  }, [setAttachedImages]);

  const notifyConfirmationAction = useCallback((action: api.DesktopActionPayload) => {
    const value = action.value as Record<string, unknown> | undefined;
    const confirmationId = typeof value?.confirmation_id === 'string' ? value.confirmation_id : '';
    if (!confirmationId) return;

    let body = '';
    let sensitive = false;
    let reviewOnly = false;
    switch (action.action) {
      case 'devops_confirmation':
        body = String(value?.command || '');
        sensitive = value?.needs_sudo_password === true || value?.needs_new_password === true;
        break;
      case 'mcp_confirmation':
        body=String(value?.server_name||'MCP')+' / '+String(value?.target||'');sensitive=true;
        reviewOnly=value?.operation!=='tool'&&value?.operation!=='resource';
        break;
      case 'pc_command_confirmation':
        body = String(value?.command || '');
        break;
      case 'browser_action_confirmation': {
        body = String(value?.description || value?.url || '');
        const target = value?.target_element as { sensitive?: boolean; inputType?: string } | undefined;
        sensitive = target?.sensitive === true || target?.inputType === 'password';
        break;
      }
      case 'browser_download_confirmation':
        body = t('chat.desktopNotifications.downloadFile', { filename: String(value?.filename || '') });
        sensitive = true;
        break;
      case 'file_action_confirmation':
        body = String(value?.file_path || '');
        break;
      case 'edit_file_lines_confirmation':
        body = String(value?.file_path || '');
        break;
      case 'screen_capture_confirmation':
        body = t('chat.screenCapture.title');
        sensitive = true;
        break;
      case 'webcam_capture_confirmation':
        body = t('chat.desktopNotifications.cameraAccess');
        sensitive = true;
        break;
      case 'email_confirmation':
        body = t('chat.desktopNotifications.emailSend', { to: String(value?.to || ''), subject: String(value?.subject || '') });
        sensitive = true;
        break;
      case 'suggest_server_creds_update':
        body = t('chat.desktopNotifications.credentialsUpdate', { server: String(value?.server_name || '') });
        sensitive = true;
        break;
      default: {
        if (!action.action.endsWith('_confirmation')) return;
        body = String(
          value?.description
          || value?.title
          || value?.command
          || value?.reason
          || value?.purpose
          || value?.filename
          || value?.file_path
          || t('chat.desktopNotifications.sensitiveTitle'),
        );
        sensitive = true;
        reviewOnly = true;
        break;
      }
    }
    if (!body.trim()) return;
    const warning = sensitive
      ? t('chat.desktopNotifications.sensitiveWarning')
      : t('chat.desktopNotifications.standardWarning');
    showNativeNotification({
      id: `confirmation:${confirmationId}`,
      title: sensitive
        ? t('chat.desktopNotifications.sensitiveTitle')
        : t('chat.desktopNotifications.commandTitle'),
      body: `${cleanNotificationText(body, 300)}\n\n${warning}`,
      chatId: viewChatId ?? undefined,
      confirmationId,
      sensitive,
      reviewOnly,
      actions: notificationActions,
    });
  }, [viewChatId, notificationActions, showNativeNotification, t]);

  const handleIncomingDesktopAction = useCallback((action: api.DesktopActionPayload) => {
    const incomingConfirmationId = (action.value as { confirmation_id?: string } | undefined)?.confirmation_id;
    if (incomingConfirmationId && (action.action.endsWith('_confirmation') || action.action === 'suggest_server_creds_update')
      && !confirmationArrivalRef.current.has(incomingConfirmationId)) {
      confirmationArrivalRef.current.set(incomingConfirmationId, confirmationArrivalRef.current.size);
    }
    if (action.action === 'confirmation_resolved' && action.value) {
      const val = action.value as { confirmation_id?: string; status?: string };
      const confirmationId = val.confirmation_id;
      if (!confirmationId) return;
      setDevopsConfirmations(prev => prev.filter(c => c.confirmation_id !== confirmationId));
      setPendingCredsUpdates(prev => prev.filter(c => c.confirmation_id !== confirmationId));
      setPcCommandConfirmations(prev => prev.filter(c => c.confirmation_id !== confirmationId));
      setMcpConfirmations(prev=>val.status==='executing'
        ? prev.flatMap(c=>c.confirmation_id!==confirmationId?[c]:
          c.operation==='install'||c.operation==='install_config'?[{...c,phase:'installing'}]:
          c.operation==='authorize'?[c]:[])
        : prev.filter(c=>c.confirmation_id!==confirmationId));
      setBrowserActionConfirmations(prev => prev.filter(c => c.confirmation_id !== confirmationId));
      setBrowserDownloadConfirmations(prev => prev.filter(c => c.confirmation_id !== confirmationId));
      setFileActionConfirmations(prev => prev.filter(c => c.confirmation_id !== confirmationId));
      setEditFileLinesConfirmations(prev => prev.filter(c => c.confirmation_id !== confirmationId));
      setWebcamCaptureConfirmations(prev => prev.filter(c => c.confirmation_id !== confirmationId));
      setEmailConfirmations(prev => prev.filter(c => c.confirmation_id !== confirmationId));
      finishConfirmationSubmission(confirmationId);
      void window.electronAPI.dismissDesktopNotification(`confirmation:${confirmationId}`).catch(() => {});
      return;
    }
    if (action.action !== 'file_action_confirmation' && action.action !== 'edit_file_lines_confirmation') {
      notifyConfirmationAction(action);
    }
    if (action.action === 'suggest_chat_layout' && action.value) {
      try {
        const value = action.value as ChatLayoutProposal;
        if (typeof value.proposal_id !== 'string') return;
        const profile = parseChatLayoutProfile(value.profile);
        if (!confirmationArrivalRef.current.has(value.proposal_id)) {
          confirmationArrivalRef.current.set(value.proposal_id, confirmationArrivalRef.current.size);
        }
        setLayoutProposals(items => items.some(item => item.proposal_id === value.proposal_id)
          ? items : [...items, { proposal_id: value.proposal_id, profile }]);
      } catch { /* Ignore invalid payloads from an incompatible server. */ }
      return;
    }
    if (action.action === 'suggest_widget' && action.value) {
      const value = action.value as WidgetProposal;
      if (typeof value.proposal_id !== 'string' || typeof value.projectId !== 'string' || typeof value.version !== 'string' || typeof value.scope !== 'string') return;
      if (!confirmationArrivalRef.current.has(value.proposal_id)) confirmationArrivalRef.current.set(value.proposal_id, confirmationArrivalRef.current.size);
      setWidgetProposals(items => [...items.filter(item => item.projectId !== value.projectId || item.scope !== value.scope), value]);
      return;
    }
    if(action.action==='suggest_appearance'&&action.value){
      try{
        const value=action.value as AppearanceProposal, profile=parseAppearanceProfile(value.profile);
        if(typeof value.proposal_id!=='string')return;
        if(!confirmationArrivalRef.current.has(value.proposal_id))confirmationArrivalRef.current.set(value.proposal_id,confirmationArrivalRef.current.size);
        setAppearanceProposals(items=>items.some(item=>item.proposal_id===value.proposal_id)?items:[...items,{proposal_id:value.proposal_id,profile,local_draft:value.local_draft}]);
      }catch{ /* Ignore invalid proposals from an incompatible server. */ }
      return;
    }
    if (action.action === 'suggest_macro' && action.value) {
      const val = action.value as { title?: string; description?: string; commands?: string[] };
      if (val.title && val.commands?.length) {
        setPendingMacros(prev => [...prev, { title: val.title!, description: val.description, commands: val.commands! }]);
      }
    }
    if (action.action === 'devops_confirmation' && action.value) {
      const val = action.value as { confirmation_id?: string; server_name?: string; server_id?: number; host?: string; command?: string; description?: string; assessment?: CommandAssessmentData | null; needs_sudo_password?: boolean; needs_new_password?: boolean; new_username?: string };
      if (val.confirmation_id && val.command) {
        setDevopsConfirmations(prev => {
          if (prev.some(c => c.confirmation_id === val.confirmation_id)) return prev;
          return [...prev, {
            confirmation_id: val.confirmation_id!,
            server_name: val.server_name || t('common.unknown'),
            server_id: val.server_id || 0,
            host: val.host || '',
            command: val.command!,
            description: typeof val.description==='string'?val.description.slice(0,400):undefined,
            assessment: val.assessment,
            needs_sudo_password: Boolean(val.needs_sudo_password),
            needs_new_password: Boolean(val.needs_new_password),
            new_username: val.new_username,
          }];
        });
      }
    }
    if (action.action === 'suggest_devops_runbook' && action.value) {
      const val = action.value as { title?: string; content?: string; commands?: string[] };
      if (val.title && val.content) {
        const id = 'runbook-' + crypto.randomUUID();
        confirmationArrivalRef.current.set(id, confirmationArrivalRef.current.size);
        setPendingRunbooks(prev => [...prev, { id, title: val.title!, content: val.content!, commands: val.commands || [] }]);
      }
    }
    if (action.action === 'suggest_server_creds_update' && action.value) {
      const val = action.value as { confirmation_id?: string; server_id?: number; server_name?: string; current_username?: string; new_username?: string; reason?: string; use_ssh_key?: boolean; remove_password?: boolean };
      if (val.server_id && val.new_username && val.reason) {
        setPendingCredsUpdates(prev => [...prev, {
          confirmation_id: val.confirmation_id,
          server_id: val.server_id!,
          server_name: val.server_name || '',
          current_username: val.current_username || '',
          new_username: val.new_username!,
          reason: val.reason!,
          use_ssh_key: val.use_ssh_key === true,
          remove_password: val.remove_password || false,
        }]);
      }
    }
    if(action.action==='mcp_install_progress'&&action.value){
      const {confirmation_id,phase}=action.value as {confirmation_id?:string;phase?:string};
      if(phase==='installing'||phase==='connecting')
        setMcpConfirmations(previous=>previous.map(item=>item.confirmation_id===confirmation_id&&
          (item.operation==='install'||item.operation==='install_config')?{...item,phase}:item));
      return;
    }
    if(action.action==='mcp_confirmation'&&action.value){
      const val=action.value as McpConfirmation;
      if(val.confirmation_id&&val.target)setMcpConfirmations(previous=>previous.some(item=>item.confirmation_id===val.confirmation_id)?previous:[...previous,val]);
    }
    if (action.action === 'pc_command_confirmation' && action.value) {
      const val = action.value as { confirmation_id?: string; command?: string; description?: string; assessment?: CommandAssessmentData | null };
      if (val.confirmation_id && val.command) {
        setPcCommandConfirmations(prev => {
          if (prev.some(c => c.confirmation_id === val.confirmation_id)) return prev;
          return [...prev, {
            confirmation_id: val.confirmation_id!,
            command: val.command!,
            description: typeof val.description==='string'?val.description.slice(0,400):undefined,
            assessment: val.assessment,
          }];
        });
      }
    }
    if (action.action === 'browser_action_confirmation' && action.value) {
      const val = action.value as { confirmation_id?: string; action_type?: 'open' | 'close_tab' | 'click' | 'fill' | 'press_key'; description?: string; url?: string; text?: string; key?: 'Enter' | 'Space'; origin?: string; target_element?: { tag?: string; role?: string; text?: string; href?: string; inputType?: string; placeholder?: string; sensitive?: boolean } };
      if (val.confirmation_id && val.action_type && val.description) {
        setBrowserActionConfirmations(prev => {
          if (prev.some(c => c.confirmation_id === val.confirmation_id)) return prev;
          return [...prev, {
            confirmation_id: val.confirmation_id!,
            action_type: val.action_type!,
            description: val.description!,
            url: val.url,
            text: val.text,
            key: val.key,
            origin: val.origin,
            target_element: val.target_element,
          }];
        });
      }
    }
    if (action.action === 'browser_action_confirmation_resolved' && action.value) {
      const val = action.value as { confirmation_id?: string };
      if (val.confirmation_id) {
        setBrowserActionConfirmations(prev => prev.filter(c => c.confirmation_id !== val.confirmation_id));
        finishConfirmationSubmission(val.confirmation_id);
      }
    }
    if (action.action === 'browser_download_confirmation' && action.value) {
      const val = action.value as { confirmation_id?: string; download_id?: string; filename?: string; url?: string; mime_type?: string; total_bytes?: number; origin?: string | null };
      if (val.confirmation_id && val.download_id && val.filename) {
        setBrowserDownloadConfirmations(prev => {
          if (prev.some(c => c.confirmation_id === val.confirmation_id)) return prev;
          return [...prev.filter(c => c.download_id !== val.download_id), {
            confirmation_id: val.confirmation_id!,
            download_id: val.download_id!,
            filename: val.filename!,
            url: val.url || '',
            mime_type: val.mime_type,
            total_bytes: val.total_bytes,
            origin: val.origin,
          }];
        });
      }
    }
    if (action.action === 'browser_download_confirmation_resolved' && action.value) {
      const val = action.value as { confirmation_id?: string; download_id?: string };
      if (val.confirmation_id || val.download_id) {
        setBrowserDownloadConfirmations(prev => prev.filter(c =>
          c.confirmation_id !== val.confirmation_id && c.download_id !== val.download_id
        ));
        if (val.confirmation_id) finishConfirmationSubmission(val.confirmation_id);
      }
    }
    if (action.action === 'file_action_confirmation' && action.value) {
      const val = action.value as { confirmation_id?: string; action_type?: 'read' | 'write'; file_path?: string; mode?: string; size_bytes?: number; content_preview?: string; start_line?: number; max_lines?: number };
      if (val.confirmation_id && val.file_path && val.action_type) {
        if (val.action_type === 'write') {
          const confirmationId = val.confirmation_id;
          if (autoApprovedFileIdsRef.current.has(confirmationId) || autoApprovingFileIdsRef.current.has(confirmationId)) return;
          autoApprovingFileIdsRef.current.add(confirmationId);
          void (async () => {
            try {
              if (await window.electronAPI.canAutoWrite(val.file_path!)) {
                await api.apiFetch('/api/v1/pc-commands/approve', {
                  method: 'POST',
                  body: JSON.stringify({ confirmation_id: confirmationId, approved: true }),
                });
                autoApprovedFileIdsRef.current.add(confirmationId);
                return;
              }
            } catch {
              // Fall back to the normal confirmation card.
            } finally {
              autoApprovingFileIdsRef.current.delete(confirmationId);
            }

            notifyConfirmationAction(action);
            setFileActionConfirmations(prev => {
              if (prev.some(c => c.confirmation_id === confirmationId)) return prev;
              return [...prev, {
                confirmation_id: confirmationId,
                action_type: val.action_type!,
                file_path: val.file_path!,
                mode: val.mode,
                size_bytes: val.size_bytes,
                content_preview: val.content_preview,
                start_line: val.start_line,
                max_lines: val.max_lines,
              }];
            });
          })();
          return;
        }
        setFileActionConfirmations(prev => {
          if (prev.some(c => c.confirmation_id === val.confirmation_id)) return prev;
          return [...prev, {
            confirmation_id: val.confirmation_id!,
            action_type: val.action_type!,
            file_path: val.file_path!,
            mode: val.mode,
            size_bytes: val.size_bytes,
            content_preview: val.content_preview,
            start_line: val.start_line,
            max_lines: val.max_lines,
          }];
        });
      }
    }
    if (action.action === 'edit_file_lines_confirmation' && action.value) {
      const val = action.value as { confirmation_id?: string; file_path?: string; start_line?: number; end_line?: number; old_content_preview?: string; new_content_preview?: string };
      if (val.confirmation_id && val.file_path) {
        const confirmationId = val.confirmation_id;
        if (autoApprovedFileIdsRef.current.has(confirmationId) || autoApprovingFileIdsRef.current.has(confirmationId)) return;
        autoApprovingFileIdsRef.current.add(confirmationId);
        void (async () => {
          try {
            if (await window.electronAPI.canAutoWrite(val.file_path!)) {
              await api.apiFetch('/api/v1/pc-commands/approve', {
                method: 'POST',
                body: JSON.stringify({ confirmation_id: confirmationId, approved: true }),
              });
              autoApprovedFileIdsRef.current.add(confirmationId);
              return;
            }
          } catch {
            // Fall back to the normal confirmation card.
          } finally {
            autoApprovingFileIdsRef.current.delete(confirmationId);
          }

          notifyConfirmationAction(action);
          setEditFileLinesConfirmations(prev => {
            if (prev.some(c => c.confirmation_id === confirmationId)) return prev;
            return [...prev, {
              confirmation_id: confirmationId,
              file_path: val.file_path!,
              start_line: val.start_line ?? 0,
              end_line: val.end_line ?? 0,
              old_content_preview: val.old_content_preview,
              new_content_preview: val.new_content_preview,
            }];
          });
        })();
      }
    }

    if ((action.action === 'webcam_capture_confirmation' || action.action === 'screen_capture_confirmation') && action.value) {
      const val = action.value as { confirmation_id?: string; purpose?: string; camera_name?: string; display_id?: string };
      if (val.confirmation_id) {
        setWebcamCaptureConfirmations(prev => {
          if (prev.some(c => c.confirmation_id === val.confirmation_id)) return prev;
          return [...prev, {
            confirmation_id: val.confirmation_id!,
            purpose: val.purpose || t(action.action === 'screen_capture_confirmation' ? 'chat.screenCapture.defaultTask' : 'chat.webcam.defaultTask'),
            ...(action.action === 'screen_capture_confirmation' ? { capture_type: 'screen' as const, display_id: val.display_id || '' } : {}),
            camera_name: val.camera_name || 'default',
          }];
        });
      }
    }

    if (action.action === 'email_confirmation' && action.value) {
      const val = action.value as {
        confirmation_id?: string;
        from?: string;
        to?: string;
        subject?: string;
        body?: string;
        attachments?: Array<{ url?: string; name?: string; mime_type?: string; size_bytes?: number }>;
      };
      if (val.confirmation_id && val.to && val.subject && val.body) {
        setEmailConfirmations(prev => {
          if (prev.some(c => c.confirmation_id === val.confirmation_id)) return prev;
          return [...prev, {
            confirmation_id: val.confirmation_id!,
            from: val.from || '',
            to: val.to!,
            subject: val.subject!,
            body: val.body!,
            attachments: Array.isArray(val.attachments)
              ? val.attachments
                .filter(attachment => Boolean(attachment.url && attachment.name))
                .map(attachment => ({
                  url: attachment.url!,
                  name: attachment.name!,
                  mime_type: attachment.mime_type || 'application/octet-stream',
                  size_bytes: Number(attachment.size_bytes) || 0,
                }))
              : [],
          }];
        });
      }
    }
    if (action.action === 'chat_title_update' && action.value) {
      const val = action.value as { chat_id?: number; title?: string };
      if (val.chat_id && val.title) {
        setChats(prev => prev.map(c =>
          c.id === val.chat_id ? { ...c, title: val.title! } : c
        ));
      }
    }
    if (action.action === 'suggest_chat_link' && action.value) {
      const val = action.value as { chat_id?: number; title?: string };
      if (val.chat_id && val.title) {
        const id = `chat-link-${val.chat_id}`;
        if (!confirmationArrivalRef.current.has(id)) {
          confirmationArrivalRef.current.set(id, confirmationArrivalRef.current.size);
        }
        setPendingChatLinks(prev => {
          if (prev.some(c => c.chat_id === val.chat_id)) return prev;
          return [...prev, { chat_id: val.chat_id!, title: val.title! }];
        });
      }
    }
    handleDesktopAction(action);
  }, [finishConfirmationSubmission, notifyConfirmationAction, t]);

  const resolveNotificationConfirmation = useCallback(async (
    confirmationId: string,
    decision: 'allow' | 'decline',
  ) => {
    const devops = devopsConfirmations.find(c => c.confirmation_id === confirmationId);
    const credentials = pendingCredsUpdates.find(c => c.confirmation_id === confirmationId);
    const mcp=mcpConfirmations.find(c=>c.confirmation_id===confirmationId);
    const pcCommand = pcCommandConfirmations.find(c => c.confirmation_id === confirmationId);
    const browserAction = browserActionConfirmations.find(c => c.confirmation_id === confirmationId);
    const browserDownload = browserDownloadConfirmations.find(c => c.confirmation_id === confirmationId);
    const fileAction = fileActionConfirmations.find(c => c.confirmation_id === confirmationId);
    const fileEdit = editFileLinesConfirmations.find(c => c.confirmation_id === confirmationId);
    const webcam = webcamCaptureConfirmations.find(c => c.confirmation_id === confirmationId);
    const email = emailConfirmations.find(c => c.confirmation_id === confirmationId);
    if (!mcp && !devops && !credentials && !pcCommand && !browserAction && !browserDownload && !fileAction && !fileEdit && !webcam && !email) return;

    const browserSensitive = browserAction?.target_element?.sensitive === true
      || browserAction?.target_element?.inputType === 'password';
    const sensitive = Boolean(
      mcp || credentials || browserDownload || webcam || email || browserSensitive
      || devops?.needs_sudo_password || devops?.needs_new_password,
    );
    // Sensitive actions intentionally cannot be approved directly from a notification.
    if (decision === 'allow' && sensitive) return;
    if (!beginConfirmationSubmission(confirmationId)) return;
    try {
      const endpoint = email
        ? '/api/v1/email/approve'
        : (devops || credentials)
          ? '/api/v1/devops/approve'
          : '/api/v1/pc-commands/approve';
      await api.apiFetch(endpoint, {
        method: 'POST',
        body: JSON.stringify({ confirmation_id: confirmationId, approved: decision === 'allow' }),
      });
      setDevopsConfirmations(prev => prev.filter(c => c.confirmation_id !== confirmationId));
      setPendingCredsUpdates(prev => prev.filter(c => c.confirmation_id !== confirmationId));
      setPcCommandConfirmations(prev => prev.filter(c => c.confirmation_id !== confirmationId));
      setMcpConfirmations(prev=>prev.filter(c=>c.confirmation_id!==confirmationId));
      setBrowserActionConfirmations(prev => prev.filter(c => c.confirmation_id !== confirmationId));
      setBrowserDownloadConfirmations(prev => prev.filter(c => c.confirmation_id !== confirmationId));
      setFileActionConfirmations(prev => prev.filter(c => c.confirmation_id !== confirmationId));
      setEditFileLinesConfirmations(prev => prev.filter(c => c.confirmation_id !== confirmationId));
      setWebcamCaptureConfirmations(prev => prev.filter(c => c.confirmation_id !== confirmationId));
      setEmailConfirmations(prev => prev.filter(c => c.confirmation_id !== confirmationId));
      if (decision === 'allow') toast.success(t('chat.toasts.commandApproved'));
    } catch (error) {
      toast.error(api.getApiErrorMessage(error, t('chat.toasts.commandApprovalFailed')));
    } finally {
      finishConfirmationSubmission(confirmationId);
    }
  }, [
    beginConfirmationSubmission,
    browserActionConfirmations,
    browserDownloadConfirmations,
    devopsConfirmations,
    editFileLinesConfirmations,
    emailConfirmations,
    fileActionConfirmations,
    finishConfirmationSubmission,
    pcCommandConfirmations,
    mcpConfirmations,
    pendingCredsUpdates,
    t,
    webcamCaptureConfirmations,
  ]);

  useEffect(() => api.onDesktopAction(handleIncomingDesktopAction), [handleIncomingDesktopAction]);

  useEffect(() => window.electronAPI.onNotificationConfirmationAction(({ confirmationId, action }) => {
    void resolveNotificationConfirmation(confirmationId, action);
  }), [resolveNotificationConfirmation]);

  useEffect(() => {
    const removeResolved = window.electronAPI.onBrowserDownloadResolved(({ download_id }) => {
      if (!download_id) return;
      setBrowserDownloadConfirmations(prev => prev.filter(c => c.download_id !== download_id));
    });
    return () => {
      removeResolved();
    };
  }, []);

  useEffect(() => api.onMapUpdate((data) => {
    openTool('map');
    dispatchMapData(data);
  }), []);

  // ── Dice Roll: переключение режима кубика по клику (normal → always_one → always_twenty → normal) ──
  const changeDiceMode = useCallback((next: 'normal' | 'always_one' | 'always_twenty') => {
    if (diceAnimTimer.current) { clearTimeout(diceAnimTimer.current); diceAnimTimer.current = null; }
    setDiceRolling(false);
    setDiceValue(null);
    setDiceStatus('idle');
    try { sessionStorage.removeItem('chatter_dice_roll'); } catch { /* ignore */ }
    setDiceMode(next);
    try { localStorage.setItem('chatter_dice_mode', next); } catch { /* ignore */ }
  }, []);
  const cycleDiceMode = useCallback(() => {
    changeDiceMode(diceMode === 'normal' ? 'always_one' : diceMode === 'always_one' ? 'always_twenty' : 'normal');
  }, [changeDiceMode, diceMode]);

  // ── Dice Roll: запуск анимации (быстрые случайные числа → замедление → фиксация) ──
  const startDiceRollAnimation = useCallback(() => {
    if (diceAnimTimer.current) clearTimeout(diceAnimTimer.current);
    setDiceRolling(true);
    setDiceStatus('rolling');
    setDiceValue(null);

    // Быстро крутим случайные числа, постепенно замедляясь.
    // Общая длительность ~1.2с.
    const totalDuration = 1200;
    const startTs = Date.now();
    const tick = () => {
      const elapsed = Date.now() - startTs;
      // Замедление: интервал растёт от 50мс до 220мс к концу
      const progress = Math.min(1, elapsed / totalDuration);
      const interval = 50 + Math.pow(progress, 2) * 170;
      setDiceValue(Math.floor(Math.random() * 20) + 1);
      if (elapsed < totalDuration) {
        diceAnimTimer.current = setTimeout(tick, interval);
      }
    };
    tick();
  }, []);

  // ── Dice Roll: фиксация результата с цветом ──
  // Результат сохраняется в sessionStorage и не исчезает до следующего броска.
  const finishDiceRoll = useCallback((roll: number) => {
    if (diceAnimTimer.current) {
      clearTimeout(diceAnimTimer.current);
      diceAnimTimer.current = null;
    }
    setDiceValue(roll);
    setDiceRolling(false);
    let status: 'success' | 'crit' | 'fail' | 'crit_fail';
    if (roll === 1) status = 'crit_fail';
    else if (roll === 20) status = 'crit';
    else if (roll >= 10) status = 'success';
    else status = 'fail';
    setDiceStatus(status);
    try { sessionStorage.setItem('chatter_dice_roll', JSON.stringify({ roll, status })); } catch { /* ignore */ }
  }, []);

  // Восстанавливаем последний результат кубика из sessionStorage при монтировании
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem('chatter_dice_roll');
      if (saved) {
        const parsed = JSON.parse(saved) as { roll: number; status: 'success' | 'crit' | 'fail' | 'crit_fail' };
        if (typeof parsed.roll === 'number' && parsed.roll >= 1 && parsed.roll <= 20) {
          setDiceValue(parsed.roll);
          setDiceStatus(parsed.status);
        }
      }
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    return () => {
      if (diceAnimTimer.current) clearTimeout(diceAnimTimer.current);
    };
  }, []);

  // Manual agent trigger now runs server-side (POST /room/run): the server
  // streams room_agent_* events to every room reader, so the initiator's UI
  // is driven by the same onRoomEvent handler as everyone else's.
  const runRoomAgentSequence = useCallback(async (agentIds: number[]) => {
    if (!viewChatId || agentIds.length === 0) return;
    setSending(true);
    try {
      // The server enqueues and returns immediately; the run itself streams
      // via chat_agent_* events. Do NOT reset `sending` here — chat_queue_done
      // owns the reset (otherwise the stop button disappears mid-run).
      await api.runRoomAgents(viewChatId, agentIds);
    } catch (error) {
      console.error('Failed to run room agents:', error);
      toast.error(t('auth.error.generic'));
      setSending(false);
    }
  }, [viewChatId, t, setSending]);

  // Server-driven room responses (auto / @mentions): stream agent replies
  // generated by the backend into the open chat, for senders and other room
  // members alike.
  const roomEventAgentMsgIds = useRef(new Map<number, {
    streamId?: string;
    agentId: number | null;
    tempId: number;
    created: boolean;
    promptId: number | null;
    promptName: string;
    promptImageUrl: string | null;
  }>());
  useEffect(() => {
    return api.subscribeRoomEvents((event) => {
      if (event.type === 'chat_pending_messages_changed') return;
      if (event.type === 'chat_conversation_worker_ready' || event.type === 'chat_conversation_worker_consumed'
          || event.type === 'chat_conversation_worker_delivery' || event.type === 'chat_conversation_worker_delivery_failed') {
        const session = conversationRef.current;
        if (event.type === 'chat_conversation_worker_ready') {
          console.info('[conversation-worker] ready received', {
            chatId: event.chat_id, workerId: event.worker_id,
            activeChatId: session?.chatId, viewId: desktopView.viewId, reportViewId: event.view_id,
            ownerMatches: event.owner_user_id === user?.id,
          });
        }
        if (!session || session.chatId !== event.chat_id) return;
        session.workerRevision++;
        if (event.type === 'chat_conversation_worker_ready') {
          if (event.owner_user_id !== user?.id || (event.view_id && event.view_id !== desktopView.viewId)) return;
          setWorkerReady(ids => ids.includes(event.worker_id) ? ids : [...ids, event.worker_id]);
        } else if (event.type === 'chat_conversation_worker_consumed' || event.type === 'chat_conversation_worker_delivery_failed') {
          if (session.delivery?.workerId === event.worker_id) session.delivery = undefined;
          setWorkerReady(ids => ids.filter(id => id !== event.worker_id));
        } else if (event.view_id === desktopView.viewId && session.delivery?.requestId === event.voice_request_id) {
          if (event.status === 'missing') {
            session.delivery = undefined;
            setWorkerReady(ids => ids.filter(id => id !== event.worker_id));
          }
          if (event.status !== 'started' && voiceRequests.current.get(event.chat_id)?.id === event.voice_request_id)
            voiceRequests.current.delete(event.chat_id);
        }
        return;
      }
      // The newspaper reader's temporary chat is invisible to the main UI: no
      // unread badges, no native notifications, no stream bookkeeping. The
      // reader consumes its events through api.subscribeRoomEvents().
      if (api.isNewspaperChat(event.chat_id)) return;
      // Run before the active-chat guard: messages in background rooms count too.
      if (
        event.type === 'chat_user_message_saved'
        || event.type === 'room_user_message'
        || (event.type === 'chat_agent_done' && event.result?.message_id)
      ) {
        promoteChat(event.chat_id);
      }
      // Keep bookkeeping for in-flight room streams even when this chat is not
      // open, so switching back mid-generation can resume the stream.
      // Any server event for this chat proves the trigger was picked up —
      // disarm the send watchdog.
      clearSendWatchdog(event.chat_id);
      const failedSnapshot = event.type === 'chat_agent_error' ? roomStreamBuffersRef.current.get(event.chat_id)?.read() : null;
      if (event.type === 'chat_agent_start' && event.stream_id
        && roomStreamBuffersRef.current.get(event.chat_id)?.streamId === event.stream_id
        && (roomStreamBuffersRef.current.get(event.chat_id)?.read()?.sequence ?? 0) > 0) return;
      if (event.type.startsWith('chat_agent_') || event.type === 'chat_intermediate' || event.type === 'chat_tool_status' || event.type === 'chat_queue_done') {
        roomStreamRevisionRef.current.set(event.chat_id, (roomStreamRevisionRef.current.get(event.chat_id) ?? 0) + 1);
      }
      if (event.stream_id && event.type === 'chat_agent_start') {
        const buffer = new RoomStreamBuffer(event.stream_id);
        buffer.restore({ stream_id: event.stream_id, sequence: event.sequence ?? 0, content: event.content ?? '',
          reasoning_content: event.reasoning_content ?? '', intermediate_messages: event.intermediate_messages,
          is_voice: event.is_voice, initiator_user_id: event.initiator_user_id, view_id: event.view_id,
          voice_request_id: event.voice_request_id, speech_text: event.speech_text,
          conversation_worker_result: event.conversation_worker_result,
          agent_id: event.agent_id, prompt_id: event.prompt_id, prompt_name: event.prompt_name,
          prompt_image_url: event.prompt_image_url, can_queue_messages: event.can_queue_messages, created_at: event.created_at ?? Math.floor(Date.now() / 1000), regenerate_message_id: event.regenerate_message_id });
        roomStreamBuffersRef.current.set(event.chat_id, buffer);
      } else if (event.stream_id && ['chat_agent_token', 'chat_agent_reasoning', 'chat_intermediate', 'chat_tool_status', 'chat_intuition', 'chat_subagent_trace'].includes(event.type)) {
        let buffer = roomStreamBuffersRef.current.get(event.chat_id);
        if (!buffer || buffer.streamId !== event.stream_id) {
          buffer = new RoomStreamBuffer(event.stream_id);
          roomStreamBuffersRef.current.set(event.chat_id, buffer);
        }
        buffer.push(event);
      } else if (event.type === 'chat_agent_done' || event.type === 'chat_agent_error' || event.type === 'chat_queue_done') {
        roomStreamBuffersRef.current.delete(event.chat_id);
      }
      if (event.type === 'chat_agent_start') {
        roomEventAgentMsgIds.current.set(event.chat_id, {
          streamId: event.stream_id,
          agentId: event.agent_id,
          tempId: -(Date.now() + 1),
          created: false,
          promptId: event.prompt_id ?? null,
          promptName: event.prompt_name || event.agent_name || 'Chatter',
          promptImageUrl: event.prompt_image_url ?? null,
        });
        roomStreamChatIdsRef.current.add(event.chat_id);
      } else if (event.type === 'chat_queue_done') {
        roomEventAgentMsgIds.current.delete(event.chat_id);
        roomStreamChatIdsRef.current.delete(event.chat_id);
        const session = conversationRef.current;
        if (session?.chatId === event.chat_id && session.delivery) {
          session.delivery = undefined;
          setWorkerReady(ids => [...ids]);
        }
      }

      if (event.type === 'chat_queue_done') {
        voiceRequests.current.delete(event.chat_id);
        if (liveVoice.current?.chatId === event.chat_id && !liveVoice.current.finished) cancelVoiceReply(event.chat_id);
      } else if (event.type === 'chat_agent_error' && (
        (event.stream_id && liveVoice.current?.reply.streamId === event.stream_id)
        || matchesVoiceOrigin(event, user?.id, desktopView.viewId, voiceRequests.current.get(event.chat_id)?.id)
        || (event.error === 'connection_lost' && event.is_voice && event.view_id === desktopView.viewId
          && event.voice_request_id && event.voice_request_id === voiceRequests.current.get(event.chat_id)?.id)
      )) {
        cancelVoiceReply(event.chat_id);
      }
      if (event.type === 'chat_agent_done' && event.result?.preferred_model_reset) {
        setPreferredModel(null);
        const notice = event.result.model_fallback_notice;
        if (notice) {
          toast.info(notice);
          showNativeNotification({
            id: `model-selection-reset:${event.owner_user_id}:${event.result.message_id || Date.now()}`,
            title: 'Chatter',
            body: notice,
            chatId: event.chat_id,
          });
        }
      }

      if (['room_user_message', 'chat_user_message_saved', 'room_message_edited', 'room_message_deleted'].includes(event.type)) {
        messageCache.changed(event.chat_id);
      }
      if (event.type === 'room_message_variant_changed') {
        // Our own acknowledgement must not replace an optimistic selection.
        if (!(variantSwitchBusyRef.current && event.initiator_user_id === user?.id)) messageCache.accept(event.chat_id, event.message);
      }
      if (event.type === 'chat_conversation_playback_interrupted') {
        messageCache.receiveVariants(event.chat_id, [event.message]);
        if (!variantSwitchBusyRef.current) messageCache.accept(event.chat_id, event.message);
      }
      if (event.type === 'chat_subagent_trace' && event.message_id !== undefined) {
        messageCache.updateSubagentTrace(event.chat_id, event.message_id, event.variant_index ?? 0, event.trace);
      }
      if (event.type === 'chat_agent_done') {
        messageCache.receiveVariants(event.chat_id, event.result?.message_variants ?? []);
        messageCache.changed(event.chat_id);
      }
      if (event.chat_id !== viewChatIdRef.current) {
        // Background run finished in another chat: light the unread badge
        // (same as scheduled tasks) and push a native notification with the
        // bot's reply preview. Aborted runs with nothing saved are ignored.
        if (event.type === 'chat_agent_done') {
          const res = event.result ?? {};
          if (!(res.aborted && !res.message_id)) {
            incrementUnread(event.chat_id);
            if (res.message_id) notifyAssistantResponse(res.message_id, event.chat_id, res.reply_text ?? '');
          }
        }
        return;
      }
      const accumulatedStream = roomStreamBuffersRef.current.get(event.chat_id)?.read();
      if (accumulatedStream && event.stream_id === accumulatedStream.stream_id
        && (event.type === 'chat_agent_start' || Number.isSafeInteger(event.sequence))) {
        syncLiveVoice(event.chat_id, accumulatedStream);
      }
      switch (event.type) {
        case 'room_members_updated': {
          // Someone joined or left — refresh the room (members + shared agents).
          void api.getChatRoom(event.chat_id)
            .then(({ room }) => {
              if (viewChatIdRef.current === event.chat_id) applyRoom(room);
            })
            .catch((error) => console.error('Failed to refresh room members:', error));
          break;
        }
        case 'room_user_message': {
          if (event.sender_user_id === user?.id && (!event.view_id||event.view_id===desktopView.viewId) && pendingUserMessageIdByChatRef.current.has(event.chat_id)) return;
          setMessages((prev) => event.message_id&&prev.some(message=>message.id===event.message_id)?prev:[...prev, {
            id: event.message_id ?? -(Date.now()),
            ...(typeof event.timeline_index === 'number' ? { timeline_index: event.timeline_index } : {}),
            role: 'user',
            user_id: event.sender_user_id,
            content: event.text,
            created_at: Math.floor(Date.now() / 1000),
            ...(event.images ? { images: event.images } : {}),
            ...(event.attachments ? { attachments: event.attachments } : {}),
            ...(event.questionnaire_response ? { questionnaire_response: event.questionnaire_response } : {}),
          }]);
          break;
        }
        case 'chat_user_message_saved': {
          const tempId = event.view_id && event.view_id !== desktopView.viewId
            ? undefined : pendingUserMessageIdByChatRef.current.get(event.chat_id);
          const messageId = event.message_id ?? tempId;
          if (messageId === undefined) break;
          const fields = {
            ...(typeof event.timeline_index === 'number' ? { timeline_index: event.timeline_index } : {}),
            ...(event.images ? { images: event.images } : {}),
            ...(event.attachments ? { attachments: event.attachments } : {}),
            ...(event.questionnaire_response ? { questionnaire_response: event.questionnaire_response } : {}),
          };
          const text = event.text;
          // Interrupting a spoken reply skips the optimistic send and arrives here directly.
          if (tempId === undefined && conversationRef.current?.chatId === event.chat_id
            && event.view_id === desktopView.viewId && event.sender_user_id === user?.id
            && text && !event.images?.length && !event.attachments?.length && !event.questionnaire_response) {
            captureSendOrigin(messageId, conversationCaptionRef.current);
          }
          setMessages(previous => {
            if (messageId !== tempId && previous.some(message => message.id === messageId)) return previous;
            if (tempId !== undefined && pendingUserMessageIdByChatRef.current.get(event.chat_id) === tempId) {
              pendingUserMessageIdByChatRef.current.delete(event.chat_id);
            }
            if (tempId !== undefined && previous.some(message => message.id === tempId)) {
              return previous.map(message => message.id === tempId ? { ...message, id: messageId, ...fields } : message);
            }
            if (typeof text !== 'string') return previous;
            return [...previous, {
              id: messageId, role: 'user', user_id: event.sender_user_id ?? user?.id, content: text,
              created_at: event.created_at ?? Math.floor(Date.now() / 1000), ...fields,
            }];
          });
          break;
        }
        case 'room_message_deleted': {
          setMessages((prev) => prev.filter((message) => message.id !== event.message_id));
          break;
        }
        case 'room_message_edited': {
          setMessages((prev) => prev.map((message) => message.id === event.message_id
            ? { ...message, content: event.content }
            : message));
          break;
        }
        case 'chat_subagent_trace': {
          const stream = roomEventAgentMsgIds.current.get(event.chat_id);
          const id = event.message_id ?? (stream?.streamId === event.stream_id ? stream?.tempId : undefined);
          if (id !== undefined) {
            setMessages(prev => prev.map(message => message.id === id
              && (event.message_id === undefined || (message.variant_index ?? 0) === (event.variant_index ?? 0))
              ? { ...message, subagents: withSubagentTrace(message.subagents, event.trace) } : message));
          }
          break;
        }
        case 'chat_conversation_playback_interrupted': {
          setMessages(prev => prev.map(message => message.id === event.message.id
            && (message.variant_index ?? 0) === (event.message.variant_index ?? 0) ? event.message : message));
          break;
        }
        case 'room_message_variant_changed': {
          if (variantSwitchBusyRef.current && event.initiator_user_id === user?.id) break;
          setMessages((prev) => prev.map((message) => message.id === event.message.id ? event.message : message));
          break;
        }
        case 'chat_agent_start': {
          const stream = roomEventAgentMsgIds.current.get(event.chat_id);
          if (!stream) break;
          // Show the "typing" dots first; the assistant bubble is created lazily
          // on the first piece of streamed activity. During regeneration the old
          // bubble owns this waiting state while its text contracts.
          setShowTyping(regeneratingMessageRef.current?.chatId !== event.chat_id);
          setTypingIdentity({ name: stream.promptName, imageUrl: stream.promptImageUrl });
          setSending(true);
          setStreamingState('idle');
          setStreamingMsgId(stream.tempId);
          break;
        }
        case 'chat_agent_token': {
          const stream = roomEventAgentMsgIds.current.get(event.chat_id);
          if (!stream) break;
          setStreamingState('content');
          setShowTyping(false);
          setTypingIdentity(null);
          setMessages((prev) => {
            const regeneration = regeneratingMessageRef.current;
            const current = regeneration?.chatId === event.chat_id
              ? prev.filter((message) => message.id !== regeneration.message.id)
              : prev;
            const exists = current.some((message) => message.id === stream.tempId);
            const base = exists ? current : [...current, {
              id: stream.tempId,
              role: 'assistant' as const,
              content: '',
              created_at: Math.floor(Date.now() / 1000),
              agent_id: event.agent_id,
              prompt_id: stream.promptId,
              prompt_name: stream.promptName,
              prompt_image_url: stream.promptImageUrl,
              streamingIntuition: accumulatedStream?.intuition,
            }];
            return base.map((message) => message.id === stream.tempId
              ? { ...message, tool_status: null, intermediate_messages: accumulatedStream?.intermediate_messages ?? message.intermediate_messages, work_log: accumulatedStream?.work_log ?? message.work_log, content: accumulatedStream?.content ?? message.content + event.text }
              : message);
          });
          break;
        }
        case 'chat_agent_reasoning': {
          const stream = roomEventAgentMsgIds.current.get(event.chat_id);
          if (!stream) break;
          setStreamingState((state) => state === 'idle' ? 'reasoning' : state);
          setShowTyping(false);
          setTypingIdentity(null);
          setMessages((prev) => {
            const regeneration = regeneratingMessageRef.current;
            const current = regeneration?.chatId === event.chat_id
              ? prev.filter((message) => message.id !== regeneration.message.id)
              : prev;
            const exists = current.some((message) => message.id === stream.tempId);
            const base = exists ? current : [...current, {
              id: stream.tempId,
              role: 'assistant' as const,
              content: '',
              created_at: Math.floor(Date.now() / 1000),
              agent_id: event.agent_id,
              prompt_id: stream.promptId,
              prompt_name: stream.promptName,
              prompt_image_url: stream.promptImageUrl,
              streamingIntuition: accumulatedStream?.intuition,
            }];
            return base.map((message) => message.id === stream.tempId
              ? { ...message, tool_status: null, intermediate_messages: accumulatedStream?.intermediate_messages ?? message.intermediate_messages, work_log: accumulatedStream?.work_log ?? message.work_log, reasoning_content: accumulatedStream?.reasoning_content ?? `${message.reasoning_content || ''}${event.text}` }
              : message);
          });
          break;
        }
        case 'chat_intuition':
        case 'chat_intermediate':
        case 'chat_tool_status': {
          const stream = roomEventAgentMsgIds.current.get(event.chat_id);
          if (!stream) break;
          if (event.type === 'chat_intuition' && (!event.snapshot || event.stream_id !== stream.streamId)) break;
          setShowTyping(false);
          setTypingIdentity(null);
          const isToolStatus = event.type === 'chat_tool_status';
          const text = event.type === 'chat_intuition' ? '' : event.text;
          setMessages((prev) => {
            const regeneration = regeneratingMessageRef.current;
            const current = regeneration?.chatId === event.chat_id
              ? prev.filter((message) => message.id !== regeneration.message.id)
              : prev;
            const exists = current.some((message) => message.id === stream.tempId);
            const base = exists ? current : [...current, {
              id: stream.tempId,
              role: 'assistant' as const,
              content: '',
              created_at: Math.floor(Date.now() / 1000),
              agent_id: stream.agentId,
              prompt_id: stream.promptId,
              prompt_name: stream.promptName,
              prompt_image_url: stream.promptImageUrl,
              streamingIntuition: accumulatedStream?.intuition,
            }];
            if (event.type === 'chat_intuition') {
              return base.map((message) => message.id === stream.tempId
                ? { ...message, streamingIntuition: event.snapshot }
                : message);
            }
            return base.map((message) => message.id === stream.tempId
              ? { ...message, tool_status: isToolStatus ? text : null,
                  work_log: accumulatedStream?.work_log ?? [...(message.work_log ?? []), {type:isToolStatus ? 'activity' as const : 'message' as const,text}],
                  intermediate_messages: accumulatedStream?.intermediate_messages ?? (isToolStatus ? message.intermediate_messages : [...(message.intermediate_messages ?? []), text.trim()]),
                  content: isToolStatus ? message.content : accumulatedStream?.content ?? event.content ?? (message.content ? `${message.content}\n\n${text}` : text) }
              : message);
          });
          break;
        }
        case 'chat_desktop_action': {
          if (event.action === 'execute_macro' && event.value?.commands) {
            (window as any).electronAPI?.executeCommands(event.value.commands).catch(console.error);
          }
          handleIncomingDesktopAction(event as any);
          break;
        }
        case 'chat_display_state': {
          applyAvatarState(event as any);
          break;
        }
        case 'chat_map_update': {
          openTool('map');
          dispatchMapData(event as any);
          break;
        }
        case 'chat_dice_roll': {
          finishDiceRoll(event.roll);
          break;
        }
        case 'chat_agent_done': {
          const stream = roomEventAgentMsgIds.current.get(event.chat_id);
          roomEventAgentMsgIds.current.delete(event.chat_id);
          const tempId = stream?.tempId;
          const res = event.result ?? {};
          if (res.aborted && liveVoice.current && liveVoice.current.reply.streamId === event.stream_id) cancelVoiceReply(event.chat_id);
          // Stopped by a participant with nothing saved — drop the temp
          // bubble instead of replacing it with an empty id=0 message.
          if (res.aborted && !res.message_id) {
            if (tempId !== undefined) {
              setMessages((prev) => res.connection_error
                ? prev.map(message => message.id === tempId ? interruptedMessage(message, res.connection_error) : message)
                : prev.filter((message) => message.id !== tempId));
            }
            const regeneration = regeneratingMessageRef.current;
            if (regeneration?.chatId === event.chat_id) {
              setMessages((prev) => prev.some((message) => message.id === regeneration.message.id)
                ? prev
                : [...prev, regeneration.message]);
              regeneratingMessageRef.current = null;
            }
            if (roomEventAgentMsgIds.current.size === 0) {
              setStreamingState('done');
              setStreamingMsgId(null);
              setShowTyping(false);
            }
            break;
          }
          const generatedImages: api.MessageImage[] | undefined = res.generated_images?.length
            ? res.generated_images.map((image: any) => ({
                url: image.image_url || `data:image/png;base64,${image.image_base64}`,
                type: 'generated' as const,
              }))
            : undefined;
          const responseImages = res.response_images ?? generatedImages;
          const finalMessage: api.Message = {
            id: res.message_id,
            ...(typeof res.message_timeline_index === 'number' ? { timeline_index: res.message_timeline_index } : {}),
            role: 'assistant',
            user_id: event.owner_user_id,
            content: res.reply_text ?? '',
            ...(res.connection_error && !res.reply_text?.includes(res.connection_error) ? { stream_error: res.connection_error } : {}),
            created_at: Math.floor(Date.now() / 1000),
            reasoning_content: res.reasoning_content ?? null,
            tool_calls: res.tool_calls ?? null,
            intermediate_messages: res.intermediate_messages ?? [],
            work_log: res.work_log,
            images: responseImages,
            attachments: res.response_attachments ?? undefined,
            subagents: res.subagents ?? null,
            prompt_id: res.prompt_id ?? null,
            prompt_name: res.prompt_name ?? null,
            prompt_image_url: res.prompt_image_url ?? null,
            agent_id: event.agent_id,
            model_name: res.model_name ?? null,
            provider_name: res.provider_name ?? null,
            usage: res.message_usage ?? null,
            variant_index: res.variant_index ?? 0,
            variant_count: res.variant_count ?? 1,
            ...(typeof res.token_count === 'number' ? { token_count: res.token_count } : {}),
            ...(typeof res.reasoning_tokens === 'number' ? { reasoning_tokens: res.reasoning_tokens } : {}),
          };
          const cachedFinal = messageCache.read(event.chat_id)?.messages.find(message => message.id === finalMessage.id
            && (message.variant_index ?? 0) === finalMessage.variant_index && message.content === finalMessage.content);
          if (cachedFinal?.audio) finalMessage.audio = cachedFinal.audio;
          messageCache.accept(event.chat_id, finalMessage);
          const request = voiceRequests.current.get(event.chat_id);
          const voiceKey = event.stream_id ?? `${res.message_id}:${finalMessage.variant_index}`;
          if (!res.aborted && request && res.message_id && typeof res.final_reply_text === 'string'
            && matchesVoiceOrigin(event, user?.id, desktopView.viewId, request.id) && !request.completed.has(voiceKey)) {
            request.completed.add(voiceKey);
            const currentVoice = liveVoice.current;
            if (event.stream_id && (event.voice_request_id || currentVoice?.reply.streamId === event.stream_id)) {
              if (currentVoice && currentVoice.reply.streamId !== event.stream_id && !currentVoice.finished) currentVoice.reply.stop();
              const reply = currentVoice?.reply.streamId === event.stream_id ? currentVoice.reply
                : createVoiceReply(event.chat_id, event.stream_id);
              liveVoice.current = { chatId: event.chat_id, reply, finished: true };
              const intermediates = Array.isArray(res.intermediate_messages) ? res.intermediate_messages.filter((text: unknown): text is string => typeof text === 'string') : [];
              void reply.finish(finalMessage.id, res.final_reply_text, intermediates, finalMessage.content).then(audio => {
                if (!audio || !composerMountedRef.current || messageCacheRef.current !== messageCache) return;
                const sameVariant = (message: api.Message) => message.id === finalMessage.id
                  && (message.variant_index ?? 0) === finalMessage.variant_index && message.content === finalMessage.content;
                const cached = messageCache.read(event.chat_id)?.messages.find(sameVariant);
                if (cached) messageCache.accept(event.chat_id, { ...cached, audio });
                if (viewChatIdRef.current === event.chat_id) setMessages(prev => prev.map(message => sameVariant(message) ? { ...message, audio } : message));
              }).catch(error => console.warn('[TTS] live speech save failed', error));
            } else if (res.final_reply_text.trim()) {
              legacyVoiceMessage.current = { chatId: event.chat_id, messageId: finalMessage.id };
              ttsSpeak(finalMessage.id, res.final_reply_text);
            }
          }
          setMessages((prev) => {
            const withoutTemp = tempId === undefined ? prev : prev.filter((message) => message.id !== tempId);
            return withoutTemp.some((message) => message.id === finalMessage.id)
              ? withoutTemp.map((message) => message.id === finalMessage.id ? finalMessage : message)
              : [...withoutTemp, finalMessage];
          });
          if (regeneratingMessageRef.current?.message.id === finalMessage.id) {
            regeneratingMessageRef.current = null;
          }
          // Pixel-art media becomes readable only after the assistant message
          // has been persisted and the image is associated with this chat.
          if (res.display_state?.mode === 'media' && res.display_state.media_url) {
            applyAvatarState(res.display_state);
          }
          if (roomEventAgentMsgIds.current.size === 0) {
            setStreamingState('done');
            setStreamingMsgId(null);
            setShowTyping(false);
            setTypingIdentity(null);
          }
          if (res.message_id) notifyAssistantResponse(res.message_id, event.chat_id, finalMessage.content);
          refreshContextTokens(event.chat_id);
          break;
        }
        case 'chat_agent_error': {
          if (pendingActivityRef.current.delete(event.chat_id)) void loadChats();
          const stream = roomEventAgentMsgIds.current.get(event.chat_id);
          roomEventAgentMsgIds.current.delete(event.chat_id);
          if (stream) {
            const error = event.message ?? t('chat.room.agentError', { error: event.error });
            setMessages((prev) => {
              const existing = prev.find(message => message.id === stream.tempId);
              const partial: ChatPageMessage = interruptedMessage({ ...(existing ?? {
                id: stream.tempId, role: 'assistant', content: failedSnapshot?.content ?? '',
                reasoning_content: failedSnapshot?.reasoning_content ?? null,
                work_log: failedSnapshot?.work_log, intermediate_messages: failedSnapshot?.intermediate_messages,
                created_at: failedSnapshot?.created_at ?? Math.floor(Date.now() / 1000),
                prompt_name: stream.promptName, prompt_image_url: stream.promptImageUrl,
              }) }, error);
              return existing ? prev.map(message => message.id === stream.tempId ? partial : message) : [...prev, partial];
            });
          }
          const regeneration = regeneratingMessageRef.current;
          if (regeneration?.chatId === event.chat_id) {
            setMessages((prev) => prev.some((message) => message.id === regeneration.message.id)
              ? prev
              : [...prev, regeneration.message]);
            regeneratingMessageRef.current = null;
          }
          if (roomEventAgentMsgIds.current.size === 0) {
            setSending(false);
            setStreamingState('done');
            setStreamingMsgId(null);
            setShowTyping(false);
            setTypingIdentity(null);
          }
          toast.error(event.message ?? t('chat.room.agentError', { error: event.error }));
          break;
        }
        case 'chat_queue_done': {
          roomEventAgentMsgIds.current.delete(event.chat_id);
          setSending(false);
          setShowTyping(false);
          setTypingIdentity(null);
          setStreamingState('done');
          setStreamingMsgId(null);
          break;
        }
      }
    });
  }, [user?.id, desktopView.viewId, captureSendOrigin, notifyAssistantResponse, refreshContextTokens, t, cancelVoiceReply, createVoiceReply, syncLiveVoice, clearSendWatchdog, applyAvatarState, promoteChat, messageCache, setMessages, setSending, setShowTyping, setTypingIdentity]);

  const prepareComposerAttachments = useCallback(() => {
    if (attachedImages.length > maxImageCount) {
      toast.error(t('attach.error.imageLimit', { count: maxImageCount }));
      return;
    }
    if (attachedImageBytes > maxImageBytes) {
      toast.error(t('attach.error.imageTotalTooLarge', {
        size: `${Math.round(maxImageBytes / (1024 * 1024))} MB`,
      }));
      return;
    }

    return {
      images: attachedImages.length ? attachedImages.map(({ base64, mime_type }) => ({ base64, mime_type })) : undefined,
      documents: attachedDocuments.length ? attachedDocuments.map(({ base64, filename }) => ({ base64, filename })) : undefined,
    };
  }, [attachedImages, attachedDocuments, attachedImageBytes, maxImageBytes, maxImageCount, t]);

  const handleSend = useCallback(async (textOverride?: string, voice?: 'wake-word' | 'conversation', playback?: api.ConversationPlayback) => {
    const text = (textOverride ?? input).trim();
    const conversation = voice === 'conversation';
    const isVoice = voice !== undefined;
    const keepDraft = conversation || (voice === 'wake-word' && !!input.trim());
    const hasImages = !keepDraft && attachedImages.length > 0;
    const hasDocuments = !keepDraft && attachedDocuments.length > 0;
    if (!viewChatId || (!text && !hasImages && !hasDocuments) || sending
      || (!conversation && composerBusyRef.current) || manualVoiceRef.current.pending) return;
    const attachments = keepDraft ? {} : prepareComposerAttachments();
    if (!attachments) return;

    const tempUserId = -Date.now();
    if ((textOverride === undefined || isVoice) && text && !hasImages && !hasDocuments) {
      const source = conversation ? conversationCaptionRef.current
        : isVoice ? voicePreviewRef.current ?? textareaRef.current : textareaRef.current;
      captureSendOrigin(tempUserId, source);
    }
    if (!keepDraft) {
      setInput('');
      setAttachedImages([]);
      setAttachedDocuments([]);
    }
    setSending(true);
    setTypingIdentity(roomCreated ? null : expectedTypingIdentity);
    setShowTyping(true);

    // Dice Roll Mode: запускаем анимацию сразу при отправке
    if (diceRollEnabled) startDiceRollAnimation();

    const displayText = text || (hasImages ? '[Image]' : '') || (hasDocuments ? '[Document]' : '');
    // Build temporary images for user message (preview URLs from attached files)
    const tempUserImages: api.MessageImage[] | undefined = hasImages
      ? attachedImages.map((img) => ({ url: img.preview, type: 'user_photo' as const }))
      : undefined;
    const tempUserMsg: api.Message = {
      id: tempUserId, role: 'user', content: displayText, created_at: Math.floor(Date.now() / 1000),
      images: tempUserImages,
      attachments: hasDocuments
        ? attachedDocuments.map((doc) => ({ name: doc.filename, size_bytes: doc.size_bytes, mime_type: '', extracted_text: '', url: '', filename: doc.filename }))
        : undefined,
    };

    setMessages((prev) => [...prev, tempUserMsg]);
    if (viewChatId) promoteChat(viewChatId, false);

    // Unified trigger: rooms persist user_only; single chat runs a default step.
    // Streaming is handled entirely by the onRoomEvent handler.
    if (viewChatId) {
      pendingUserMessageIdByChatRef.current.set(viewChatId, tempUserMsg.id);
      armSendWatchdog(viewChatId);
      const voiceRequestId = isVoice ? crypto.randomUUID() : undefined;
      if (voiceRequestId) {
        cancelVoiceReply(viewChatId);
        voiceRequests.current.set(viewChatId, { id: voiceRequestId, completed: new Set() });
      }
      const delivered = await api.sendChatTrigger({viewId:desktopView.viewId,
        voiceRequestId,
        text: text || ' ',
        chatId: viewChatId,
        ...attachments,
        displayManifest: getAvatarManifest(),
        currentDisplayState: currentAvatarStateRef.current,
        isVoice,
        conversation_mode: conversation,
        conversation_playback: playback,
        preferredModel,
        dice_mode: diceMode,
        userOnly: roomCreated,
      }).catch(() => false);
      if (!delivered) {
        if (voiceRequestId && voiceRequests.current.get(viewChatId)?.id === voiceRequestId) cancelVoiceReply(viewChatId);
        const previous = pendingActivityRef.current.get(viewChatId);
        pendingActivityRef.current.delete(viewChatId);
        if (previous) {
          activityRevisionRef.current++;
          const now = Math.floor(Date.now() / 1000);
          if (previous.folder_id === null) setActivityDays(current => current
            ? moveActivityCount(current, activityDay(now), activityDay(previous.updated_at || previous.created_at)) : current);
          void loadChats();
        }
        // The trigger never reached the server — roll the optimistic UI back.
        clearSendWatchdog(viewChatId);
        pendingUserMessageIdByChatRef.current.delete(viewChatId);
        setMessages((prev) => prev.filter((message) => message.id !== tempUserMsg.id));
        setSending(false);
        setShowTyping(false);
        setStreamingState('done');
        setStreamingMsgId(null);
        toast.error(t('chat.connectionLostBeforeSend'));
        return false;
      }
    }
    return true;

  }, [captureSendOrigin, expectedTypingIdentity, input, sending, viewChatId, desktopView.viewId, cancelVoiceReply, attachedImages, attachedDocuments, prepareComposerAttachments, preferredModel, handleIncomingDesktopAction, diceRollEnabled, startDiceRollAnimation, finishDiceRoll, diceStatus, diceMode, applyAvatarState, t, roomCreated, armSendWatchdog, clearSendWatchdog, setInput, setAttachedImages, setAttachedDocuments, setMessages, setSending, setShowTyping, setTypingIdentity]);

  const handleQuestionnaireSubmit = useCallback(async (submission: QuestionnaireSubmission) => {
    if (!viewChatId || sending) throw new Error('chat_busy');
    const chatId = viewChatId;
    const form = JSON.parse(submission.schema);
    const response = { ...submission, questionnaire: form };
    const tempId = -Date.now();
    const text = questionnaireAnswerText(form, submission.answers);
    setMessages(prev => [...prev, { id: tempId, role: 'user', user_id: user?.id, content: text,
      created_at: Math.floor(Date.now() / 1000), questionnaire_response: response }]);
    pendingUserMessageIdByChatRef.current.set(chatId, tempId);
    setSending(true); setShowTyping(true); setTypingIdentity(roomCreated ? null : expectedTypingIdentity);
    armSendWatchdog(chatId);
    try {
      await api.sendQuestionnaireTrigger({ viewId:desktopView.viewId, text, chatId, questionnaire_submission: submission,
        displayManifest: getAvatarManifest(), currentDisplayState: currentAvatarStateRef.current,
        preferredModel, userOnly: roomCreated });
    } catch (error) {
      // On lost acknowledgement, reconcile with persisted history before allowing a retry.
      const saved = await api.getMessages(chatId, 100, 0).catch(() => null);
      const persisted = saved?.messages.find(m => m.user_id === user?.id && m.questionnaire_response?.source_message_id === submission.source_message_id
        && m.questionnaire_response.source_variant_index === submission.source_variant_index && m.questionnaire_response.form_id === submission.form_id && m.questionnaire_response.schema === submission.schema);
      pendingUserMessageIdByChatRef.current.delete(chatId);
      clearSendWatchdog(chatId);
      if (viewChatIdRef.current === chatId) {
        setMessages(prev => persisted ? prev.some(m => m.id === persisted.id) ? prev.filter(m => m.id !== tempId)
          : prev.map(m => m.id === tempId ? persisted : m) : prev.filter(m => m.id !== tempId));
        setSending(false); setShowTyping(false);
      }
      if (!persisted) throw error;
    }
  }, [expectedTypingIdentity, viewChatId, sending, user?.id, preferredModel, roomCreated, armSendWatchdog, clearSendWatchdog, promoteChat, loadChats, setMessages, setSending, setShowTyping, setTypingIdentity]);

  const [followupState, setFollowupState] = useState<{ epoch: number; items: Awaited<ReturnType<typeof api.getChatFollowup>> }>();
  const [followupEdit, setFollowupEdit] = useState<{ epoch: number; id: string; originalText: string; text: string; unavailable?: boolean }>();
  const [followupBusyEpoch, setFollowupBusyEpoch] = useState<number>();
  const followupOperation = useRef<number>();
  const followupFetch = useRef(0);
  const retryFollowup = useRef<{ epoch: number; text: string; streamId: string; mode: 'next' | 'interrupt'; id: string; images: ImageItem[]; documents: DocumentItem[] }>();
  const composerEpoch = composerScopeRef.current.epoch;
  const queuedFollowups = followupState?.epoch === composerEpoch ? followupState.items : [];
  const editingFollowup = followupEdit?.epoch === composerEpoch ? followupEdit : undefined;
  const editedFollowup = editingFollowup && queuedFollowups.find(item => item.id === editingFollowup.id);
  const canSaveFollowup = !!editedFollowup && !editingFollowup?.unavailable && editedFollowup.text === editingFollowup?.originalText;
  const displayFollowups = editingFollowup && !editedFollowup ? [editingFollowup, ...queuedFollowups] : queuedFollowups;
  const followupBusy = followupBusyEpoch === composerEpoch;
  const canFollowUp = !roomCreated && !confirmationComposer.comment && sending;
  const canQueue = canFollowUp && activeReply?.can_queue_messages === true;
  const isCurrentComposer = () => composerScopeRef.current.epoch === composerEpoch && composerMountedRef.current;
  const focusComposer = () => { if (isCurrentComposer()) textareaRef.current?.focus(); };
  const closeFollowupEditor = () => { setFollowupEdit(undefined); focusComposer(); };
  const hasDraft = Boolean(input.trim() || attachedImages.length || attachedDocuments.length);
  const sendDisabled = confirmationComposer.comment
    ? !confirmationComposer.comment.text.trim() || confirmationComposer.busy
    : canFollowUp ? !hasDraft || !canQueue || followupBusy : !hasDraft;

  const refreshFollowups = useCallback(async () => {
    if (!viewChatId || !user?.id || roomCreated) return;
    const fetch = ++followupFetch.current;
    try {
      const items = await api.getChatFollowup(viewChatId);
      if (!composerMountedRef.current || composerScopeRef.current.epoch !== composerEpoch || followupFetch.current !== fetch) return;
      setFollowupState({ epoch: composerEpoch, items });
      setFollowupEdit(edit => edit?.epoch === composerEpoch && edit.text === edit.originalText
        && !items.some(item => item.id === edit.id && item.text === edit.originalText) ? undefined : edit);
    } catch (error) {
      if (!(error instanceof api.ApiError && error.status === 404)) console.debug('Failed to load queued chat messages:', error);
    }
  }, [composerEpoch, roomCreated, user?.id, viewChatId]);

  useEffect(() => {
    if (!viewChatId || roomCreated || !user?.id) return;
    const unsubscribeUpdates = api.subscribeChatFollowup(({ chat_id }) => {
      if (chat_id === viewChatId) void refreshFollowups();
    });
    const unsubscribeConnect = api.onWebSocketConnect(() => { void refreshFollowups(); });
    void refreshFollowups();
    return () => { ++followupFetch.current; unsubscribeUpdates(); unsubscribeConnect(); };
  }, [refreshFollowups, roomCreated, user?.id, viewChatId]);

  const runFollowupAction = async (action: () => Promise<void>, conflict: string) => {
    if (followupOperation.current === composerEpoch) return;
    followupOperation.current = composerEpoch;
    setFollowupBusyEpoch(composerEpoch);
    try {
      await action();
    } catch (error) {
      if (isCurrentComposer()) {
        toast.error(error instanceof api.ApiError && error.status === 409 ? conflict : t('chat.connectionLostBeforeSend'));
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
    const text = input.trim();
    if (!canFollowUp || !viewChatId || !hasDraft || followupBusy || manualVoiceRef.current.pending || composerBusyRef.current) return;
    const attachments = prepareComposerAttachments();
    if (!attachments) return;
    const conflict = t(mode === 'interrupt' ? 'chat.composer.interruptUnavailable' : 'chat.composer.queueNotReady');
    if (!activeReply || !canQueue) {
      toast.message(conflict);
      return;
    }
    await runFollowupAction(async () => {
      const streamId = activeReply.stream_id;
      const previous = retryFollowup.current;
      const id = previous?.epoch === composerEpoch && previous.text === text && previous.mode === mode && previous.streamId === streamId
        && previous.images === attachedImages && previous.documents === attachedDocuments ? previous.id : crypto.randomUUID();
      retryFollowup.current = { epoch: composerEpoch, text, streamId, mode, id, images: attachedImages, documents: attachedDocuments };
      await api.createChatFollowup({ requestId: id, streamId, mode, text: text || ' ', chatId: viewChatId, viewId: desktopView.viewId,
        ...attachments, preferredModel, displayManifest: getAvatarManifest(), currentDisplayState: currentAvatarStateRef.current, dice_mode: diceMode });
      if (retryFollowup.current?.id === id) retryFollowup.current = undefined;
      if (isCurrentComposer()) {
        setInput(current => current === input ? '' : current);
        if (attachedImages.length) setAttachedImages(current => current.filter(image => !attachedImages.includes(image)));
        if (attachedDocuments.length) setAttachedDocuments(current => current.filter(document => !attachedDocuments.includes(document)));
      }
    }, conflict);
  };

  const saveFollowupEdit = () => {
    if (!viewChatId || !editingFollowup || !canSaveFollowup || !editingFollowup.text.trim()) return;
    void runFollowupAction(async () => {
      try {
        await api.editChatFollowup(viewChatId, editingFollowup.id, editingFollowup.text.trim(), editingFollowup.originalText);
        setFollowupEdit(edit => edit === editingFollowup ? undefined : edit);
        focusComposer();
      } catch (error) {
        if (error instanceof api.ApiError && ['pending_message_changed', 'pending_message_not_found'].includes(error.code)) {
          setFollowupEdit(edit => edit === editingFollowup ? { ...edit, unavailable: true } : edit);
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

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (confirmationComposer.comment && e.key === 'Escape') { e.preventDefault(); confirmationComposer.cancel(); return; }
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    if (e.repeat) return;
    submitComposer();
  };

  // Keep handleSend in ref so wake word callback can call the latest version
  const handleSendRef = useRef(handleSend);
  handleSendRef.current = handleSend;

  // ── Voice recording ───────────────────────────────────────────────────
  const cancelVoiceStream = useCallback(() => {
    voiceStreamRef.current?.cancel();
    voiceStreamRef.current = undefined;
    setVoicePartial('');
  }, []);
  const beginVoiceStream = useCallback((current: () => boolean) => {
    voiceStreamRef.current = startStreamingDictation(getSpeechRecognitionLanguage(), text => {
      if (current()) setVoicePartial(text);
    });
    // Deliver roughly two Opus packets at a time so a completed pause reaches Whisper promptly.
    return voiceStreamRef.current ? 120 : undefined;
  }, []);
  const finishVoiceRecording = useCallback(async (blob: Blob, current: () => boolean) => {
    const session = voiceStreamRef.current;
    const text = await session?.finish();
    if (voiceStreamRef.current === session) voiceStreamRef.current = undefined;
    if (!current()) return '';
    if (text != null) return text;
    const buffer = await blob.arrayBuffer();
    return current() ? transcribeRecordedAudio(buffer, session?.language ?? getSpeechRecognitionLanguage(), session?.source) : '';
  }, []);
  const cancelRecording = useCallback(() => {
    cancelVoiceStream();
    manualVoiceRef.current.id++; manualVoiceRef.current.pending = false;
    wakeVoiceSessionRef.current++;
    const conversation = conversationRef.current;
    if (conversation) {
      conversationRef.current = undefined;
      conversation.releaseMicrophone();
      cancelVoiceReply(conversation.chatId);
      setConversationActive(false);
      setConversationTurns([]);
      setWorkerReady([]);
      setConversationMuted(false);
      api.endConversation(conversation.chatId, desktopView.viewId);
    }
    const recorder = mediaRecorderRef.current; mediaRecorderRef.current = null;
    if (recorder) { recorder.onstop = null; recorder.ondataavailable = null; recorder.onerror = null;
      if (recorder.state !== 'inactive') recorder.stop(); }
    recordingStreamRef.current?.getTracks().forEach(track => track.stop()); recordingStreamRef.current = null;
    speechRecorderRef.current?.stop(); speechRecorderRef.current = null;
    setVoiceRequesting(false); setIsRecording(false); setIsTranscribing(false);
  }, [cancelVoiceStream, cancelVoiceReply, desktopView.viewId]);
  useEffect(() => {
    setVoiceError(null); setVoiceTranscript(null);
    return () => { cancelRecording(); };
  }, [composerScope, cancelRecording]);

  const startRecording = useCallback(async (destination: 'native' | 'theme' = 'native') => {
    const busy = voiceBusyRef.current;
    if (manualVoiceRef.current.pending || busy.isRecording || busy.isTranscribing || busy.voiceRequesting || busy.sending || speechRecorderRef.current) return;
    prewarmSpeechRecognition();
    const id = ++manualVoiceRef.current.id, epoch = composerScopeRef.current.epoch;
    manualVoiceRef.current.pending = true; setVoiceRequesting(true); setVoiceError(null); setVoiceTranscript(null);
    const current = () => composerMountedRef.current && manualVoiceRef.current.id === id && composerScopeRef.current.epoch === epoch;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!current()) { stream.getTracks().forEach(track => track.stop()); return; }
      recordingStreamRef.current = stream;
      const mediaRecorder = new MediaRecorder(stream);
      mediaRecorderRef.current = mediaRecorder;
      const chunks: Blob[] = [];

      mediaRecorder.ondataavailable = (e) => {
        if (current() && e.data.size > 0) {
          chunks.push(e.data);
          voiceStreamRef.current?.push(e.data);
        }
      };

      mediaRecorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        if (recordingStreamRef.current === stream) recordingStreamRef.current = null;
        if (!current()) return;
        setIsRecording(false); setIsTranscribing(true);
        try {
          const blob = new Blob(chunks, { type: mediaRecorder.mimeType || 'audio/webm' });
          const text = await finishVoiceRecording(blob, current);
          if (!current()) return;
          if (text) {
            if (destination === 'theme') setVoiceTranscript({ id, text, epoch });
            else setInput((prev) => prev ? `${prev} ${text}` : text);
          }
        } catch (err) {
          if (current()) { console.error('[voice] Transcription failed:', err);
            const error = t('chat.toasts.speechRecognitionFailed'); setVoiceError(error); toast.error(error); }
        } finally {
          if (current()) { manualVoiceRef.current.pending = false; mediaRecorderRef.current = null; setVoicePartial(''); setIsTranscribing(false); }
        }
      };
      mediaRecorder.onerror = () => {
        if (!current()) return;
        cancelRecording(); const error = t('chat.toasts.voiceRecordingFailed'); setVoiceError(error); toast.error(error);
      };

      mediaRecorder.start(beginVoiceStream(current));
      setVoiceRequesting(false); setIsRecording(true);
    } catch (err) {
      if (current()) { cancelRecording(); console.error('[voice] Microphone access denied:', err);
        const error = t('chat.toasts.microphoneDenied'); setVoiceError(error); toast.error(error); }
    }
  }, [beginVoiceStream, finishVoiceRecording, cancelRecording, t, setInput]);

  const stopRecording = useCallback(() => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      setIsTranscribing(true);
      mediaRecorderRef.current.stop();
      setIsRecording(false);
    } else if (speechRecorderRef.current) {
      cancelRecording();
    }
  }, [cancelRecording]);

  const toggleRecording = useCallback(() => {
    if (speechRecorderRef.current || voiceRequesting) {
      cancelRecording();
      return;
    }
    if (isRecording) {
      stopRecording();
    } else {
      startRecording();
    }
  }, [isRecording, voiceRequesting, cancelRecording, startRecording, stopRecording]);

  const toggleConversation = () => {
    if (conversationRef.current) {
      cancelRecording();
      return;
    }
    const busy = voiceBusyRef.current;
    if (!viewChatId || roomCreated || roomLoading || confirmationComposer.comment || busy.sending
      || busy.isRecording || busy.isTranscribing || busy.voiceRequesting || manualVoiceRef.current.pending
      || speechRecorderRef.current) return;

    prewarmSpeechRecognition();
    const conversation = new ConversationSession(viewChatId, composerScopeRef.current.epoch);
    const current = () => conversationRef.current === conversation && composerScopeRef.current.epoch === conversation.epoch
      && composerMountedRef.current;
    conversation.claimMicrophone(cancelRecording);
    conversationRef.current = conversation;
    setConversationActive(true);
    setVoiceRequesting(true);
    const recorder = createSpeechRecorder({
      waitForSpeech: true,
      conversationTurn: true,
      harkInterval: 30,
      maxRecordingMs: 60_000,
      onVolumeChange: (db, threshold) => {
        if (!current()) return;
        const level = Math.min(1, Math.max(0, (db - threshold) / 40));
        conversationMeterRef.current?.style.setProperty('--mic-level', level.toFixed(2));
      },
      onVoiceActivity: () => {
        if (!current()) return;
        const stream = roomStreamBuffersRef.current.get(conversation.chatId)?.read();
        const audible = audibleVoice.current;
        const phase = audible?.chatId === conversation.chatId ? audible.reply.playbackPhase() : 'idle';
        const live = liveVoice.current;
        const reply = phase !== 'idle' ? audible?.reply : live?.chatId === conversation.chatId && !live.finished ? live.reply : undefined;
        conversation.detected(stream?.can_queue_messages ? stream.stream_id : undefined, reply, phase === 'playing');
        if (live?.chatId === conversation.chatId) conversation.holdIfSpeaking(live.reply);
        setIsRecording(true);
      },
      onSpeechStart: () => {
        if (!current()) return;
        conversation.beginTranscription();
        setIsRecording(true);
        return beginVoiceStream(current);
      },
      onAudioChunk: blob => { if (current()) voiceStreamRef.current?.push(blob); },
      onSpeechEnd: async blob => {
        if (!current()) return;
        setIsRecording(false);
        setIsTranscribing(true);
        try {
          const text = (await finishVoiceRecording(blob, current)).trim();
          if (current() && !conversation.muted && conversation.speaking) {
            const stream = roomStreamBuffersRef.current.get(conversation.chatId)?.read();
            const turn = conversation.finish(text, stream?.can_queue_messages ? stream.stream_id : undefined);
            if (turn) {
              cancelVoiceReply(conversation.chatId);
              setConversationTurns(turns => [...turns, turn]);
            }
          }
        } catch (error) {
          if (current()) {
            console.error('[voice] Transcription failed:', error);
            toast.error(t('chat.toasts.speechRecognitionFailed'));
          }
        } finally {
          if (current()) {
            conversation.releaseTurn();
            cancelVoiceStream();
            setIsTranscribing(false);
          }
        }
      },
      onNoSpeech: () => {
        if (!current()) return;
        conversation.releaseTurn();
        cancelVoiceStream();
        setIsRecording(false);
      },
      onError: error => {
        if (!current()) return;
        cancelRecording();
        console.error('[voice] Conversation recorder failed:', error);
        toast.error(t('chat.toasts.voiceRecordingFailed'));
      },
    });
    speechRecorderRef.current = recorder;
    void recorder.start().then(() => { if (current()) setVoiceRequesting(false); });
  };

  useEffect(() => {
    if (conversationRef.current && (roomCreated || roomLoading)) cancelRecording();
  }, [roomCreated, roomLoading, cancelRecording]);

  useEffect(() => {
    const conversation = conversationRef.current;
    if (workerReady.length) {
      console.info('[conversation-worker] delivery state', {
        chatId: conversation?.chatId, workerId: workerReady[0], active: conversationActive,
        speaking: conversation?.speaking, isRecording, isTranscribing, sending,
        queuedTurns: conversationTurns.length, deliveryPending: Boolean(conversation?.delivery),
        playback: ttsPlayback.status, confirmationPending: Boolean(confirmationComposer.comment),
        scopeMatches: conversation?.epoch === composerScopeRef.current.epoch, roomCreated,
        connection: api.getWebSocketConnectionState().status,
      });
    }
    if (!conversationActive || !conversation || conversation.epoch !== composerScopeRef.current.epoch
      || conversation.speaking || isRecording || isTranscribing || roomCreated
      || confirmationComposer.comment) return;

    const turn = conversationTurns[0];
    if (turn && turn === conversation.submittedTurn) return;
    if (!turn) conversation.submittedTurn = undefined;
    if (turn && !turn.failed && (turn.streamId || !sending)) {
      // Keep this queue item claimed until React commits its removal or replacement.
      conversation.submittedTurn = turn;
      const run = async () => {
        let replacement: typeof turn | undefined;
        try {
          if (turn.streamId) {
            voiceRequests.current.set(conversation.chatId, { id: turn.id, completed: new Set() });
            await api.createChatFollowup({
              requestId: turn.id, streamId: turn.streamId, mode: 'interrupt', text: turn.text,
              chatId: conversation.chatId, viewId: desktopView.viewId, isVoice: true, conversation_mode: true, conversation_playback: turn.playback,
              voiceRequestId: turn.id, preferredModel, displayManifest: getAvatarManifest(),
              currentDisplayState: currentAvatarStateRef.current, dice_mode: diceMode,
            });
          } else if (!await handleSend(turn.text, 'conversation', turn.playback)) {
            replacement = { ...turn, failed: true };
          }
        } catch (error) {
          if (voiceRequests.current.get(conversation.chatId)?.id === turn.id) cancelVoiceReply(conversation.chatId);
          if (error instanceof api.ApiError && error.code === 'chat_run_finished') {
            replacement = { ...turn, streamId: undefined };
          } else {
            // An uncertain response can be retried under the same request ID.
            replacement = { ...turn, failed: true };
            if (conversationRef.current === conversation) toast.error(t('chat.connectionLostBeforeSend'));
          }
        } finally {
          if (conversationRef.current === conversation) {
            setConversationTurns(turns => turns.flatMap(item => item.id === turn.id ? replacement ? [replacement] : [] : [item]));
          }
        }
      };
      void run();
      return;
    }

    const workerId = workerReady[0];
    if (turn || sending || !workerId || conversation.delivery || ttsPlayback.status !== 'idle') return;
    const requestId = crypto.randomUUID();
    if (api.deliverConversationWorker(conversation.chatId, desktopView.viewId, workerId, requestId, preferredModel)) {
      conversation.delivery = { workerId, requestId };
      voiceRequests.current.set(conversation.chatId, { id: requestId, completed: new Set() });
    }
  }, [conversationActive, conversationTurns, workerReady, isRecording, isTranscribing, sending, roomCreated,
    confirmationComposer.comment, ttsPlayback.status, handleSend, desktopView.viewId, preferredModel, diceMode, cancelVoiceReply, t]);

  const toggleConversationMic = useCallback(() => {
    const session = conversationRef.current;
    if (!session) return;
    session.muted = !session.muted;
    setConversationMuted(session.muted);
    speechRecorderRef.current?.setMuted?.(session.muted);
    if (session.muted) {
      conversationMeterRef.current?.style.removeProperty('--mic-level');
      session.discardCaptures();
      cancelVoiceStream();
      setIsRecording(false);
    }
  }, [cancelVoiceStream]);
  const conversationStatus = t(voiceRequesting ? 'chat.composer.callConnecting'
    : conversationMuted ? 'chat.composer.callMuted'
    : isRecording ? 'chat.composer.callListening'
    : isTranscribing ? 'chat.composer.callTranscribing'
    : ttsPlayback.status === 'playing' ? 'chat.composer.callSpeaking'
    : sending ? 'chat.composer.callThinking' : 'chat.composer.callListening');
  const voicePreview = !confirmationComposer.comment && voiceInputActive ? voicePartial.trimEnd() : '';
  const micLabel = t(conversationMuted ? 'chat.composer.callUnmute' : 'chat.composer.callMute');
  const endLabel = t('chat.composer.callEnd');
  const openLabel = t('chat.composer.callOpen');
  useEffect(() => {
    if (!conversationActive || !viewChatId) return;
    void window.electronAPI.setVoiceTray?.(desktopView.viewId, {
      chatId: viewChatId, status: conversationStatus, micAction: micLabel, endAction: endLabel, openAction: openLabel,
    });
  }, [conversationActive, viewChatId, conversationStatus, micLabel, endLabel, openLabel, desktopView.viewId]);
  useEffect(() => {
    if (!conversationActive) return;
    const unsubscribe = window.electronAPI.onVoiceTrayAction?.(event => {
      if (event.viewId !== desktopView.viewId) return;
      if (event.action === 'open') desktopView.focus();
      else if (event.action === 'end') cancelRecording();
      else toggleConversationMic();
    });
    return () => { unsubscribe?.(); void window.electronAPI.setVoiceTray?.(desktopView.viewId, null); };
  }, [conversationActive, desktopView.viewId, toggleConversationMic, cancelRecording]);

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

  const canDropFiles = !attachmentsBlocked && !confirmationComposer.comment && !preparingAttachments;
  const handleFileDrag = (event: React.DragEvent) => {
    if (!canDropFiles || !event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    setDraggingFiles(true);
  };

  const handleDroppedFiles = useCallback(async (files: FileList) => {
    if (attachmentsBlocked || files.length === 0) return;
    const result = await prepareAttachmentFiles(files, {
      currentImageCount: attachedImages.length,
      maxImageCount,
      currentImageBytes: attachedImageBytes,
      maxTotalImageBytes: maxImageBytes,
    });
    if (result.images.length > 0) {
      setAttachedImages((prev) => [...prev, ...result.images]);
    }
    if (result.documents.length > 0) {
      setAttachedDocuments((prev) => [...prev, ...result.documents]);
    }
    if (result.error) {
      toast.error(t(result.error.key, result.error.values));
    }
  }, [attachedImageBytes, attachedImages.length, maxImageBytes, maxImageCount, attachmentsBlocked, t, setAttachedImages, setAttachedDocuments]);

  const handleAttachFromModal = useCallback((items: { images: ImageItem[]; documents: DocumentItem[] }) => {
    if (items.images.length > 0) {
      setAttachedImages((prev) => {
        const combined = [...prev];
        let totalBytes = prev.reduce((total, image) => total + image.size_bytes, 0);
        for (const image of items.images) {
          if (combined.length >= maxImageCount || totalBytes + image.size_bytes > maxImageBytes) {
            URL.revokeObjectURL(image.preview);
            continue;
          }
          combined.push(image);
          totalBytes += image.size_bytes;
        }
        return combined;
      });
    }
    if (items.documents.length > 0) {
      setAttachedDocuments((prev) => [...prev, ...items.documents]);
    }
    setShowAttachModal(false);
  }, [maxImageBytes, maxImageCount, setAttachedImages, setAttachedDocuments, setShowAttachModal]);

  const chooseComposerAttachments = useCallback(async (pastedFiles?: File[] | { name: string; type: string; bytes: ArrayBuffer | null }[]) => {
    const origin = composerContextRef.current;
    if (!origin || !pastedFiles && !origin.chatId || origin.attachmentsBlocked || composerBusyRef.current || !composerMountedRef.current) return;
    composerBusyRef.current = true; setPreparingAttachments(true); setAttachmentError(null);
    let selectionId: string | undefined;
    const images: ImageItem[] = [], documents: DocumentItem[] = [];
    let committed = false;
    try {
      const selection = pastedFiles ? { canceled: false, selectionId: undefined, files: pastedFiles.map((file, index) => ({
        index, name: file.name, size: file instanceof File ? file.size : file.bytes?.byteLength ?? 0,
      })) } : await window.electronAPI.pickAttachmentFiles();
      selectionId = selection.selectionId;
      if (selection.canceled || !pastedFiles && !selectionId) return;
      for (const selected of selection.files) {
        const context = composerContextRef.current;
        if (!context || context.epoch !== origin.epoch || context.chatId !== origin.chatId || context.attachmentsBlocked || !composerMountedRef.current) break;
        try {
          if (selected.size > MAX_DOC_SIZE && ALLOWED_DOC_EXTENSIONS.includes(selected.name.split('.').pop()?.toLowerCase() ?? '')) {
            setAttachmentError(t('attach.error.documentTooLarge', { name: selected.name })); continue;
          }
          const pasted = pastedFiles?.[selected.index];
          if (selected.size > 50 * 1024 * 1024) throw new Error('attachment_source_too_large');
          const bytes = pasted ? pasted instanceof File ? await pasted.arrayBuffer() : pasted.bytes
            : await window.electronAPI.readPickedAttachment(selectionId!, selected.index);
          if (bytes === null) throw new Error('attachment_read_failed');
          if (composerContextRef.current?.epoch !== origin.epoch || composerContextRef.current?.chatId !== origin.chatId || !composerMountedRef.current) break;
          const file = new File([bytes], selected.name, { type: pasted?.type || selectedFileMime(selected.name) });
          const prepared = await prepareAttachmentFiles([file], {
            currentImageCount: context.images.length + images.length, maxImageCount: context.maxImageCount,
            currentImageBytes: context.images.reduce((sum, image) => sum + image.size_bytes, 0) + images.reduce((sum, image) => sum + image.size_bytes, 0),
            maxTotalImageBytes: context.maxImageBytes,
          });
          images.push(...prepared.images); documents.push(...prepared.documents);
          if (prepared.error && composerContextRef.current?.epoch === origin.epoch) setAttachmentError(t(prepared.error.key, prepared.error.values));
        } catch { if (composerContextRef.current?.epoch === origin.epoch) setAttachmentError(t('attach.error.read', { name: selected.name })); }
      }
      const latest = composerContextRef.current;
      if (latest?.epoch === origin.epoch && latest?.chatId === origin.chatId && !latest.attachmentsBlocked && composerMountedRef.current) { handleAttachFromModal({ images, documents }); committed = true; }
    } catch { if (composerContextRef.current?.epoch === origin.epoch) setAttachmentError(t('attach.error.read', { name: '' })); }
    finally {
      if (!committed) for (const image of images) URL.revokeObjectURL(image.preview);
      if (selectionId) await window.electronAPI.releasePickedAttachments(selectionId).catch(() => {});
      composerBusyRef.current = false; if (composerMountedRef.current) setPreparingAttachments(false);
    }
  }, [handleAttachFromModal, t, setAttachmentError]);

  const handlePaste = useCallback((event: React.ClipboardEvent) => {
    const files = Array.from(event.clipboardData.files);
    if (!files.length || attachmentsBlocked || composerBusyRef.current) return;
    event.preventDefault();
    void chooseComposerAttachments(files);
  }, [chooseComposerAttachments, attachmentsBlocked]);

  const handleDeleteAttachment = useCallback(async (messageId: number, filename: string) => {
    if (!viewChatId) return;
    setViewerAttachment(current => current?.filename === filename ? null : current);
    // Optimistic: remove from UI immediately
    setMessages(prev => prev.map(m => {
      if (m.id !== messageId || !m.attachments) return m;
      return { ...m, attachments: m.attachments.filter(a => a.filename !== filename) };
    }));
    try {
      const res = await api.deleteAttachment(viewChatId, messageId, filename);
      if (typeof res.token_count === 'number') {
        setMessages(prev => prev.map(m => m.id === messageId ? { ...m, token_count: res.token_count } : m));
      }
    } catch {
      toast.error(t('chat.toasts.fileDeleteFailed'));
      // Reload to restore
      const data = await api.getMessages(viewChatId);
      setMessages(data.messages);
    }
  }, [viewChatId, setMessages]);

  useEffect(() => {
    if (!viewerAttachment) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if(!desktopView.isFocused())return;
      if (event.key === 'Escape') setViewerAttachment(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [viewerAttachment]);

  const performLogout = () => {
    setShowLogoutConfirm(false);
    logout();
    navigate('/login', { replace: true });
  };
  const handleLogout = () => setShowLogoutConfirm(true);
  const toggleNotifications = () => {
    void window.electronAPI.setNotificationsEnabled(!notificationsEnabled)
      .then(setNotificationsEnabledState)
      .catch(() => toast.error(t('settings.toasts.saveSettingFailed')));
  };

  const closeMsgMenu = useCallback(() => {
    setMsgMenuId(null);
    if (msgMenuTimerRef.current) { clearTimeout(msgMenuTimerRef.current); msgMenuTimerRef.current = null; }
  }, []);

  // Close context menu on outside click
  useEffect(() => {
    const close = () => { setContextMenuChatId(null); setDemoMoveMenuOpen(false); closeMsgMenu(); };
    if (contextMenuChatId !== null || msgMenuId !== null) {
      document.addEventListener('click', close);
      return () => document.removeEventListener('click', close);
    }
  }, [contextMenuChatId, msgMenuId, closeMsgMenu]);

  const handleKebabClick = (e: React.MouseEvent, chatId: number) => {
    e.stopPropagation();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setContextMenuPos({ x: rect.right, y: rect.bottom });
    setDemoMoveMenuOpen(false);
    setContextMenuChatId(chatId);
  };

  const handleStartRename = (chatId: number) => {
    const chat = chats.find(c => c.id === chatId);
    setRenamingChatId(chatId);
    setRenamingTitle(chat?.title || '');
    setContextMenuChatId(null);
  };

  const renameSidebarChat = (chatId: number, value: string) => runLibraryMutation(`chat:${chatId}:rename`, async current => {
    const title = value.trim().slice(0, 120);
    if (!title || !chats.some(chat => chat.id === chatId)) return false;
    await api.renameChat(chatId, title);
    if (!current()) return;
    setChats(previous => previous.map(chat => chat.id === chatId ? { ...chat, title } : chat));
    setSearchResults(previous => previous.map(result => result.chat_id === chatId ? { ...result, chat_title: title } : result));
  });
  const handleConfirmRename = async () => {
    if (!renamingChatId || !renamingTitle.trim()) return;
    if (await renameSidebarChat(renamingChatId, renamingTitle)) {
      setRenamingChatId(null); setRenamingTitle('');
    }
  };

  const handleRenameKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') { e.preventDefault(); handleConfirmRename(); }
    if (e.key === 'Escape') { setRenamingChatId(null); setRenamingTitle(''); }
  };

  const handleStartDelete = (chatId: number) => {
    setDeletingChatId(chatId);
    setContextMenuChatId(null);
  };

  // Delete and leave share sidebar counts, paging and active-conversation cleanup.
  const removeSidebarChat = (chatId: number, leave: boolean) => runLibraryMutation(`chat:${chatId}:${leave ? 'leave' : 'delete'}`, async current => {
    const chat = chats.find(chat => chat.id === chatId);
    if (!chat || (leave ? chat.is_owner !== false : chat.is_owner === false)) return false;
    setContextMenuChatId(null);
    if (leave) await api.leaveRoom(chatId); else await api.deleteChat(chatId);
    if (!current()) return;
    setSearchResults(previous => previous.filter(result => result.chat_id !== chatId));
      workspace.removeTab(chatId);
      const deletedChat = chats.find((chat) => chat.id === chatId);
      setChats(prev => prev.filter(c => c.id !== chatId));
      if (deletedChat) {
        if (deletedChat.folder_id === null) {
          setUnfiledChatCount((current) => Math.max(0, current - 1));
        } else {
          setChatFolders((current) => current.map((folder) => folder.id === deletedChat.folder_id
            ? { ...folder, chat_count: Math.max(0, folder.chat_count - 1) }
            : folder));
        }
        const key: ChatSectionKey = deletedChat.folder_id === null ? 'unfiled' : `folder:${deletedChat.folder_id}`;
        const paging = sectionPagingRef.current[key];
        if (paging) {
          updateSectionPaging({
            ...sectionPagingRef.current,
            [key]: {
              ...paging,
              offset: Math.max(0, paging.offset - 1),
              total: Math.max(0, paging.total - 1),
              hasMore: Math.max(0, paging.offset - 1) < Math.max(0, paging.total - 1),
            },
          });
        }
      }
      if (viewChatIdRef.current === chatId) {
        setViewChatId(null);
        setMessages([]);
        setShellView('home');
      }
      void refreshChatListMetadata();
  });
  const handleLeaveRoomFromSidebar = (chatId: number) => removeSidebarChat(chatId, true);
  const handleConfirmDelete = async () => {
    if (deletingChatId && await removeSidebarChat(deletingChatId, false)) setDeletingChatId(null);
  };

  const setSidebarBotHidden = (chatId: number, hidden: boolean) => runLibraryMutation(`chat:${chatId}:setBotHidden`, async current => {
    const chat = chats.find(chat => chat.id === chatId);
    if (!chat) return false;
    setContextMenuChatId(null);
    const previous = Boolean(chat.bot_hidden);
    if (previous === hidden) return;
    setChats(chats => chats.map(chat => chat.id === chatId ? { ...chat, bot_hidden: hidden } : chat));
    try { await api.setChatBotHidden(chatId, hidden); }
    catch (error) {
      if (current()) setChats(chats => chats.map(chat => chat.id === chatId ? { ...chat, bot_hidden: previous } : chat));
      throw error;
    }
  });
  const handleToggleBotHidden = (chatId: number) => setSidebarBotHidden(chatId, !chats.find(chat => chat.id === chatId)?.bot_hidden);

  const handleExportChat = (chatId: number) => runLibraryMutation(`chat:${chatId}:downloadDocx`, async current => {
    setContextMenuChatId(null);
    const chat = chats.find(chat => chat.id === chatId);
    if (!chat) return false;
    const chatName = chat.title || t('chat.export.defaultTitle');
    const res = await api.getMessages(chatId, 10000);
    if (!current()) return false;
    if (!res.messages.length) throw new Error('chat_empty');
    const blob = await generateChatDocxBlob(res.messages, chatName);
    const buffer = await blob.arrayBuffer();
    if (!current()) return false;
    const d = new Date();
    const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const safeName = chatName.replace(/[/\\?%*:|"<>]/g, '_').slice(0, 60);
    const result = await window.electronAPI?.saveFile(`${safeName} ${dateStr}.docx`, buffer);
    if (current() && result && !result.canceled) toast.success(t('chat.toasts.chatSaved'));
    return !result?.canceled;
  }, t('chat.toasts.chatExportFailed'));

  const startMsgMenuTimer = useCallback(() => {
    if (msgMenuTimerRef.current) clearTimeout(msgMenuTimerRef.current);
    msgMenuTimerRef.current = setTimeout(() => setMsgMenuId(null), 1000);
  }, []);

  const resetMsgMenuTimer = useCallback(() => {
    if (msgMenuTimerRef.current) clearTimeout(msgMenuTimerRef.current);
  }, []);

  const handleMsgKebabClick = useCallback((e: React.MouseEvent, messageId: number) => {
    e.stopPropagation();
    if (msgMenuTimerRef.current) clearTimeout(msgMenuTimerRef.current);
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMsgMenuPos({ x: rect.right + 4, y: rect.top });
    setMsgMenuId(messageId);
    msgMenuTimerRef.current = setTimeout(() => setMsgMenuId(null), 1000);
  }, []);

  const handleDeleteMessage = async (messageId: number) => {
    if (!viewChatId) return;
    closeMsgMenu();
    const snapshot = [...messages];
    setMessages(prev => prev.filter(m => m.id !== messageId));
    try {
      await api.deleteMessage(viewChatId, messageId);
    } catch (err) {
      console.error('Failed to delete message:', err);
      setMessages(snapshot);
    }
  };

  const handleStartEdit = (messageId: number) => {
    closeMsgMenu();
    const msg = messages.find(m => m.id === messageId);
    if (!msg) return;
    setEditingWidth(messagesScrollRef.current?.getMessageWidth(messageId));
    messagesScrollRef.current?.preservePosition(messageId);
    setEditingMsgId(messageId);
    setEditingText(msg.content);
  };

  const handleSaveEdit = useCallback(async (messageId: number, text?: string) => {
    const chatId = viewChatIdRef.current;
    if (!chatId || (text === undefined && editingMsgId !== messageId)) return;
    const trimmed = (text ?? editingText).trim();
    if (!trimmed) return;
    const msg = messagesRef.current.find(m => m.id === messageId);
    if (!msg || !canEditChatMessage(msg, user?.id) || msg.questionnaire_response) return;
    const variantIndex = msg.variant_index ?? 0;
    const oldContent = msg.content;
    messagesScrollRef.current?.preservePosition(messageId);
    setMessages(prev => prev.map(m => m.id === messageId ? { ...m, content: trimmed } : m));
    setEditingMsgId(null);
    setEditingText('');
    try {
      const result = await api.editMessage(chatId, messageId, trimmed);
      if (viewChatIdRef.current === chatId && typeof result.token_count === 'number') {
        setMessages(prev => prev.map(m => m.id === messageId && (m.variant_index ?? 0) === variantIndex && m.content === trimmed ? { ...m, token_count: result.token_count } : m));
      }
    } catch (err) {
      console.error('Failed to edit message:', err);
      if (viewChatIdRef.current === chatId)
        setMessages(prev => prev.map(m => m.id === messageId && (m.variant_index ?? 0) === variantIndex && m.content === trimmed ? { ...m, content: oldContent } : m));
    }
  }, [editingMsgId, editingText, user?.id, setMessages]);

  const handleCancelEdit = useCallback(() => {
    messagesScrollRef.current?.preservePosition(editingMsgId ?? undefined);
    setEditingMsgId(null);
    setEditingText('');
  }, [editingMsgId]);

  const [forking, setForking] = useState(false);

  const handleForkFromMessage = async (messageId: number) => {
    closeMsgMenu();
    if (!viewChatId || forking) return;
    setForking(true);
    try {
      const res = await api.forkChatFromMessage(viewChatId, messageId);
      await loadChats();
      selectChat(res.chat_id);
    } catch (err: any) {
      console.error('Failed to fork chat:', err);
      toast.error(err?.code === 'fork_not_allowed_in_shared_room'
        ? t('chat.message.branchNotAllowedInRoom')
        : t('chat.message.branchFailed'));
    } finally {
      setForking(false);
    }
  };

  const handleRegenerate = useCallback(async (assistantMsgId: number) => {
    if (!viewChatId || sending) return;
    const idx = messages.findIndex(m => m.id === assistantMsgId);
    if (idx < 0) return;
    const responseAgentId = messages[idx].agent_id ?? undefined;
    // Find last user message before this assistant message
    let userText = '';
    for (let i = idx - 1; i >= 0; i--) {
      if (messages[i].role === 'user') {
        userText = messages[i].content;
        break;
      }
    }
    if (!userText) return;

    // Keep the persisted response visible while its text contracts. The
    // active UI projection is removed only when replacement streaming starts.
    regeneratingMessageRef.current = { chatId: viewChatId, message: messages[idx] };

    setSending(true);
    setTypingIdentity(null);
    setShowTyping(false);

    // Room bot regenerate: run through the unified chat-runner (agent step).
    armSendWatchdog(viewChatId);
    if (responseAgentId !== undefined) {
      const delivered = await api.sendChatTrigger({viewId:desktopView.viewId,
        text: userText,
        chatId: viewChatId,
        preferredModel,
        skip_user_history: true,
        regenerate_from_history: true,
        regenerate_message_id: assistantMsgId,
        dice_mode: diceMode,
        agentId: responseAgentId,
      });
      if (!delivered) {
        clearSendWatchdog(viewChatId);
        setSending(false);
        setShowTyping(false);
        const regeneration = regeneratingMessageRef.current;
        if (regeneration) setMessages(prev => [...prev, regeneration.message]);
        regeneratingMessageRef.current = null;
        toast.error(t('chat.connectionLostBeforeSend'));
      }
      return;
    }

    // Single chat regenerate: unified default step.
    const delivered = await api.sendChatTrigger({viewId:desktopView.viewId,
      text: userText,
      chatId: viewChatId,
      preferredModel,
      skip_user_history: true,
      regenerate_from_history: true,
      regenerate_message_id: assistantMsgId,
      dice_mode: diceMode,
    });
    if (!delivered) {
      clearSendWatchdog(viewChatId);
      setSending(false);
      setShowTyping(false);
      const regeneration = regeneratingMessageRef.current;
      if (regeneration) setMessages(prev => [...prev, regeneration.message]);
      regeneratingMessageRef.current = null;
      toast.error(t('chat.connectionLostBeforeSend'));
    }
    return;
  }, [viewChatId, sending, messages, preferredModel, handleIncomingDesktopAction, diceRollEnabled, startDiceRollAnimation, finishDiceRoll, diceMode, applyAvatarState, t, armSendWatchdog, clearSendWatchdog, setMessages, setSending, setShowTyping, setTypingIdentity]);

  const handleRegenerateWithHint = useCallback(async (assistantMsgId: number, hint: string) => {
    if (!viewChatId || sending || !hint.trim()) return;
    setRegenHintMsgId(null);
    setRegenHintText('');
    const idx = messages.findIndex(m => m.id === assistantMsgId);
    if (idx < 0) return;
    const responseAgentId = messages[idx].agent_id ?? undefined;
    let userText = '';
    for (let i = idx - 1; i >= 0; i--) {
      if (messages[i].role === 'user') {
        userText = messages[i].content;
        break;
      }
    }
    if (!userText) return;

    regeneratingMessageRef.current = { chatId: viewChatId, message: messages[idx] };

    setSending(true);
    setTypingIdentity(null);
    setShowTyping(false);

    // Room bot regenerate: run through the unified chat-runner (agent step).
    armSendWatchdog(viewChatId);
    if (responseAgentId !== undefined) {
      const delivered = await api.sendChatTrigger({viewId:desktopView.viewId,
        text: userText,
        chatId: viewChatId,
        preferredModel,
        regenerate_hint: hint.trim(),
        skip_user_history: true,
        regenerate_from_history: true,
        regenerate_message_id: assistantMsgId,
        dice_mode: diceMode,
        agentId: responseAgentId,
      });
      if (!delivered) {
        clearSendWatchdog(viewChatId);
        setSending(false);
        setShowTyping(false);
        const regeneration = regeneratingMessageRef.current;
        if (regeneration) setMessages(prev => [...prev, regeneration.message]);
        regeneratingMessageRef.current = null;
        toast.error(t('chat.connectionLostBeforeSend'));
      }
      return;
    }

    // Single chat regenerate-with-hint: unified default step.
    const delivered = await api.sendChatTrigger({viewId:desktopView.viewId,
      text: userText,
      chatId: viewChatId,
      preferredModel,
      regenerate_hint: hint.trim(),
      skip_user_history: true,
      regenerate_from_history: true,
      regenerate_message_id: assistantMsgId,
      dice_mode: diceMode,
    });
    if (!delivered) {
      clearSendWatchdog(viewChatId);
      setSending(false);
      setShowTyping(false);
      const regeneration = regeneratingMessageRef.current;
      if (regeneration) setMessages(prev => [...prev, regeneration.message]);
      regeneratingMessageRef.current = null;
      toast.error(t('chat.connectionLostBeforeSend'));
    }
    return;
  }, [viewChatId, sending, messages, preferredModel, handleIncomingDesktopAction, diceRollEnabled, startDiceRollAnimation, finishDiceRoll, diceMode, applyAvatarState, t, armSendWatchdog, clearSendWatchdog, setMessages, setSending, setShowTyping, setTypingIdentity]);

  const handleActivateVariant = useCallback(async (messageId: number, variantIndex: number) => {
    if (!viewChatId || variantSwitchBusyRef.current || sending || variantIndex < 0) return;
    const chatId = viewChatId;
    const previous = messagesRef.current.find(message => message.id === messageId);
    if (!previous || previous.variant_index === variantIndex) return;
    variantSwitchBusyRef.current = true;
    setSwitchingVariantId(messageId);
    let selection: ReturnType<ChatMessageCache['begin']> = null;
    try {
      selection = messageCache.begin(chatId, previous, variantIndex);
      if (!selection) {
        // Compatibility with a backend that did not preload variants yet.
        const result = await api.getMessages(chatId);
        messageCache.receiveVariants(chatId, result.variants ?? []);
        selection = messageCache.begin(chatId, previous, variantIndex);
      }
      if (selection && viewChatIdRef.current === chatId) {
        setMessages(prev => prev.map(item => item.id === messageId ? selection!.next : item));
      }
      if (ttsPlayingId === messageId) ttsStop();
      setOpenReasoningId(null); setOpenToolCallsId(null);
      const { message } = await api.activateMessageVariant(chatId, messageId, variantIndex);
      if (!selection && !message) {
        await loadMessages(chatId, () => viewChatIdRef.current === chatId);
      } else {
        const confirmed = selection ? messageCache.finish(selection, true, message) : message;
        if (confirmed && viewChatIdRef.current === chatId) setMessages(prev => prev.map(item => item.id === messageId ? confirmed : item));
      }
      if (viewChatIdRef.current === chatId) refreshContextTokens(chatId);
    } catch (error) {
      const restored = selection ? messageCache.finish(selection, false) : undefined;
      if (restored && viewChatIdRef.current === chatId) setMessages(prev => prev.map(item => item.id === messageId ? restored : item));
      console.error('Failed to activate message variant:', error);
      toast.error(t('chat.message.variantSwitchFailed'));
    } finally {
      variantSwitchBusyRef.current = false;
      setSwitchingVariantId(null);
    }
  }, [viewChatId, sending, ttsPlayingId, refreshContextTokens, t, messageCache, loadMessages, setMessages, setSwitchingVariantId]);

  const handleCopyMessage = useCallback((messageId: number) => {
    const msg = messagesRef.current.find(m => m.id === messageId);
    if (!msg) return;
    const copied = window.electronAPI?.writeClipboardText
      ? window.electronAPI.writeClipboardText(msg.content)
      : navigator.clipboard.writeText(msg.content);
    copied.then(
      () => toast.success(t('chat.toasts.copied')),
      () => toast.error(t('chat.toasts.copyFailed')),
    );
    closeMsgMenu();
  }, [closeMsgMenu, t]);

  const handleDownloadDocx = async (messageId: number) => {
    const msg = messages.find(m => m.id === messageId);
    if (!msg) return;
    closeMsgMenu();
    try {
      const blob = await generateDocxBlob(msg.content);
      const buffer = await blob.arrayBuffer();
      const d = new Date();
      const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const result = await window.electronAPI?.saveFile(`message ${dateStr}.docx`, buffer);
      if (result && !result.canceled) {
        toast.success(t('chat.toasts.fileSaved'));
      }
    } catch (err) {
      console.error('Failed to export docx:', err);
      toast.error(t('chat.toasts.fileSaveFailed'));
    }
  };

  const handleSendToTelegram = async (messageId: number) => {
    closeMsgMenu();
    try {
      await api.sendMessageToTelegram(messageId);
      toast.success(t('chat.toasts.telegramSent'));
    } catch (err: any) {
      const error = err?.data?.error || err?.message || '';
      if (error === 'telegram_not_linked') {
        toast.error(t('chat.toasts.telegramNotLinked'));
      } else if (error === 'telegram_not_configured') {
        toast.error(t('chat.toasts.telegramNotConfigured'));
      } else {
        toast.error(t('chat.toasts.telegramSendFailed'));
      }
    }
  };

  const prevMsgCountRef = useRef(0);

  useEffect(() => {
    if (suppressNextMessageAutoScrollRef.current) {
      suppressNextMessageAutoScrollRef.current = false;
      prevMsgCountRef.current = messages.length;
      return;
    }
    if (messages.length > prevMsgCountRef.current) {
      messagesScrollRef.current?.scrollTo('end');
    }
    prevMsgCountRef.current = messages.length;
  }, [messages]);

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = Math.min(textareaRef.current.scrollHeight, 120) + 'px';
    }
  }, [input, conversationActive, confirmationComposer.comment?.text, confirmationComposer.comment?.id]);

  // ── PixelAvatar: system reactions + IPC bridge ────────────────────────────

  // Listen for avatar state from Electron main process (IPC)
  useEffect(() => {
    const unsub = window.electronAPI?.onAvatarState?.((payload) => {
      applyAvatarState(payload as SetDisplayStatePayload);
    });
    return () => unsub?.();
  }, [applyAvatarState]);

  // ── Wake word: stream mic chunks to ONNX listener, react to detections ──
  const [wakeWordEnabled, setWakeWordEnabled] = useState(() => getWakeWordEnabled());

  // Listen for external toggles (SettingsModal Voice tab)
  useEffect(() => {
    const handler = (e: Event) => {
      const enabled = (e as CustomEvent<{ enabled: boolean }>).detail?.enabled;
      if (typeof enabled === 'boolean') setWakeWordEnabled(enabled);
    };
    window.addEventListener('chatter:wakeword-toggle', handler);
    return () => window.removeEventListener('chatter:wakeword-toggle', handler);
  }, []);

  useEffect(() => {
    const handler = (event: Event) => {
      void window.electronAPI.configureWakeWord((event as CustomEvent<ReturnType<typeof getWakeWordConfig>>).detail)
        .catch(error => { console.error('[wakeword] configuration failed:', error); toast.error(t('chat.toasts.wakeWordFailed')); });
    };
    window.addEventListener('chatter:wakeword-config', handler);
    return () => window.removeEventListener('chatter:wakeword-config', handler);
  }, [t]);

  // Detection callback — use current busy state, and invalidate late results on cancellation.
  useEffect(() => {
    const unsubscribe = window.electronAPI.onWakeWordDetected(async () => {
      const busy = voiceBusyRef.current;
      if (busy.isRecording || busy.isTranscribing || busy.voiceRequesting || manualVoiceRef.current.pending || busy.sending || speechRecorderRef.current) return;
      prewarmSpeechRecognition();
      const session = ++wakeVoiceSessionRef.current;
      const isCurrent = () => wakeVoiceSessionRef.current === session;
      void playSfx('Voice Recording Sound.mp3');
      const recorder = createSpeechRecorder({
        silenceDelayMs: 900,
        harkThreshold: -55,
        onSpeechStart: () => {
          if (!isCurrent()) return;
          setIsRecording(true);
          return beginVoiceStream(isCurrent);
        },
        onAudioChunk: blob => { if (isCurrent()) voiceStreamRef.current?.push(blob); },
        onSpeechEnd: async audioBlob => {
          if (!isCurrent()) return;
          setIsRecording(false);
          setIsTranscribing(true);
          try {
            const text = await finishVoiceRecording(audioBlob, isCurrent);
            if (!isCurrent() || !text) return;
            void playSfx('voice_end.mp3');
            void handleSendRef.current(text, 'wake-word').then(sent => {
              if (!sent && isCurrent()) setInput(prev => prev ? `${prev} ${text}` : text);
            });
          } catch (error) {
            if (isCurrent()) {
              console.error('[speech] Transcription failed:', error);
              toast.error(t('chat.toasts.speechRecognitionFailed'));
            }
          } finally {
            recorder.stop();
            if (isCurrent()) {
              setVoicePartial(''); setIsTranscribing(false);
              speechRecorderRef.current = null;
            }
          }
        },
        onNoSpeech: () => {
          recorder.stop();
          if (isCurrent()) { cancelVoiceStream(); setIsRecording(false); speechRecorderRef.current = null; }
        },
        onError: error => {
          recorder.stop();
          if (isCurrent()) {
            cancelVoiceStream();
            console.error('[speech] Recorder error:', error);
            toast.error(t('chat.toasts.voiceRecordingFailed'));
            speechRecorderRef.current = null;
            setIsRecording(false);
          }
        },
      });
      speechRecorderRef.current = recorder;
      await recorder.start();
    });
    return () => {
      unsubscribe();
      wakeVoiceSessionRef.current += 1;
      if (speechRecorderRef.current) cancelVoiceStream();
      speechRecorderRef.current?.stop();
      speechRecorderRef.current = null;
    };
  }, [beginVoiceStream, finishVoiceRecording, cancelVoiceStream, setInput]); // eslint-disable-line react-hooks/exhaustive-deps

  // Start/stop the ONNX listener + microphone stream reactively
  useEffect(() => {
    let disposed = false;

    if (wakeWordEnabled) {
      void (async () => {
        try {
          const result = await window.electronAPI.startWakeWord(getWakeWordConfig());
          if (!result.ok) {
            console.error('[wakeword] failed to start:', result.error);
            toast.error(t('chat.toasts.wakeWordFailed'));
            return;
          }
          if (!disposed) await startWakeWordAudioStream();
        } catch (error) {
          console.error('[wakeword] failed to start:', error);
          toast.error(t('chat.toasts.wakeWordFailed'));
        }
      })();
    }

    return () => {
      disposed = true;
      void stopWakeWordAudioStream();
      void window.electronAPI.stopWakeWord();
    };
  }, [wakeWordEnabled, t]);

  // Listen for external tool open requests (bot / IPC)
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<{ toolId?: string }>).detail;
      openTool(detail?.toolId);
    };
    window.addEventListener('chatter:open-tool', handler);
    return () => window.removeEventListener('chatter:open-tool', handler);
  }, []);

  const lastAssistantId = messages.at(-1)?.role === 'assistant' ? messages.at(-1)!.id : null;
  const liveAvatarMessageId = [...messages].reverse().find(message => message.role === 'assistant')?.id ?? null;
  const formatTime = (timestamp: number) => formatMessageTime(timestamp, locale);

  // ── Search ──────────────────────────────────────────────────────────────

  const closeChatFind = useCallback(() => {
    chatFindRequestRef.current += 1;
    if (chatFindDebounceRef.current) {
      clearTimeout(chatFindDebounceRef.current);
      chatFindDebounceRef.current = null;
    }
    if (searchHighlightTimerRef.current) {
      clearTimeout(searchHighlightTimerRef.current);
      searchHighlightTimerRef.current = null;
    }
    setChatFindOpen(false);
    setChatFindQuery('');
    setChatFindResults([]);
    setChatFindIndex(-1);
    setChatFindLoading(false);
    setHighlightedMessageId(null);
    setHighlightedMessageQuery('');
  }, []);

  const openChatFind = useCallback(() => {
    if (viewChatIdRef.current === null) return;
    setChatFindOpen(true);
    requestAnimationFrame(() => {
      chatFindInputRef.current?.focus();
      chatFindInputRef.current?.select();
    });
  }, []);

  const jumpToCurrentChatMessage = useCallback((messageId: number, onMissing?: () => void) => {
    const chatId = viewChatIdRef.current;
    if (chatId === null) return;

    pendingMessageJumpRef.current = { chatId, messageId, onMissing };
    setHighlightedMessageId(null);
    setHighlightedMessageQuery('');

    const currentMessages = messagesRef.current;
    const targetIndex = currentMessages.findIndex(message => message.id === messageId);
    if (targetIndex < 0) {
      void loadMessages(chatId);
      return;
    }

    const charsThroughTarget = currentMessages
      .slice(targetIndex)
      .reduce((sum, message) => sum + (message.content?.length ?? 0), 0);
    setCharBudget(current => Math.max(current, charsThroughTarget + getRenderPerfStep()));
    setMessageJumpVersion(current => current + 1);
  }, [loadMessages, setCharBudget]);

  const openMessageLink = useCallback(async (link: MessageLink) => {
    if (link.kind === 'file') {
      const shown = await window.electronAPI?.showMessageFile?.(link.url).catch(() => false);
      if (!shown) toast.error(t('chat.messageLinks.fileUnavailable'));
      return;
    }

    const originChatId = viewChatIdRef.current;
    const request = ++chatSelectionVersionRef.current;
    const onMissing = () => toast.error(t('chat.messageLinks.messageUnavailable'));
    if (originChatId === link.chatId) {
      if (link.messageId !== undefined) jumpToCurrentChatMessage(link.messageId, onMissing);
      return;
    }

    const isCurrent = () => request === chatSelectionVersionRef.current && viewChatIdRef.current === originChatId;
    try {
      await api.getChatFolders({},undefined,link.chatId);
      if (!isCurrent()) return;
      pendingMessageJumpRef.current = link.messageId === undefined
        ? null
        : { chatId: link.chatId, messageId: link.messageId, onMissing };
      setViewChatId(link.chatId);
    } catch {
      if (isCurrent()) toast.error(t('chat.messageLinks.chatUnavailable'));
    }
  }, [jumpToCurrentChatMessage, t, setViewChatId]);

  const navigateChatFind = useCallback((direction: 1 | -1) => {
    if (!chatFindResults.length) return;
    const nextIndex = chatFindIndex < 0
      ? (direction === 1 ? 0 : chatFindResults.length - 1)
      : (chatFindIndex + direction + chatFindResults.length) % chatFindResults.length;
    setChatFindIndex(nextIndex);
    jumpToCurrentChatMessage(chatFindResults[nextIndex].message_id);
  }, [chatFindIndex, chatFindResults, jumpToCurrentChatMessage]);

  useEffect(() => {
    const handleFindShortcut = (event: KeyboardEvent) => {
      if(!desktopView.isFocused())return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        if (viewChatIdRef.current === null) return;
        event.preventDefault();
        event.stopPropagation();
        openChatFind();
        return;
      }
      if (event.key === 'Escape' && chatFindOpen) {
        event.preventDefault();
        closeChatFind();
      }
    };

    window.addEventListener('keydown', handleFindShortcut, true);
    return () => window.removeEventListener('keydown', handleFindShortcut, true);
  }, [chatFindOpen, closeChatFind, openChatFind]);

  useEffect(() => {
    closeChatFind();
  }, [viewChatId, closeChatFind]);

  useEffect(() => {
    if (chatFindDebounceRef.current) clearTimeout(chatFindDebounceRef.current);
    const query = chatFindQuery.trim();
    const chatId = viewChatId;
    const requestId = ++chatFindRequestRef.current;

    if (!chatFindOpen || chatId === null || !query) {
      setChatFindResults([]);
      setChatFindIndex(-1);
      setChatFindLoading(false);
      return;
    }

    setChatFindResults([]);
    setChatFindIndex(-1);
    setChatFindLoading(true);
    chatFindDebounceRef.current = setTimeout(async () => {
      try {
        const response = await api.searchCurrentChatMessages(chatId, query);
        if (requestId !== chatFindRequestRef.current || viewChatIdRef.current !== chatId) return;
        setChatFindResults(response.results);
        const firstResult = response.results[0];
        setChatFindIndex(firstResult ? 0 : -1);
        if (firstResult) jumpToCurrentChatMessage(firstResult.message_id);
      } catch (error) {
        if (requestId !== chatFindRequestRef.current) return;
        console.error('Current chat search failed:', error);
        setChatFindResults([]);
        setChatFindIndex(-1);
      } finally {
        if (requestId === chatFindRequestRef.current) setChatFindLoading(false);
      }
    }, 250);

    return () => {
      if (chatFindDebounceRef.current) clearTimeout(chatFindDebounceRef.current);
    };
  }, [viewChatId, chatFindOpen, chatFindQuery, jumpToCurrentChatMessage]);

  const handleSearchChange = useCallback((value: string,patch?:import('../../main/appearance-shell-types').AppearanceChatFilters) => {
    const filters=getCurrentChatFilters();
    if(patch){
      if('promptId' in patch){filters.promptId=patch.promptId??undefined;setDemoPromptFilter(patch.promptId==null?'all':String(patch.promptId));}
      if('model' in patch){filters.model=patch.model?.trim()||undefined;setDemoModelFilter(patch.model?.trim()||'all');}
      if(patch.hasFiles!==undefined){filters.hasFiles=patch.hasFiles;setDemoFilesFilter(patch.hasFiles);}
      if(patch.hasImages!==undefined){filters.hasImages=patch.hasImages;setDemoImagesFilter(patch.hasImages);}
    }
    searchRequestRef.current.abort?.abort();
    const sequence=++searchRequestRef.current.sequence;
    const abort=new AbortController();searchRequestRef.current.abort=abort;
    setSearchQuery(value);
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);

    if (value.trim().length < 3) {
      setSearchResults([]);
      setSearchLoading(false);
      return;
    }

    setSearchResults([]);
    setSearchLoading(true);
    searchDebounceRef.current = setTimeout(async () => {
      try {
        const res = await api.searchChats(value.trim(),20,filters,abort.signal);
        if(sequence!==searchRequestRef.current.sequence)return;
        setSearchResults(res.results);
      } catch (err) {
        if(sequence!==searchRequestRef.current.sequence||abort.signal.aborted)return;
        console.error('Search failed:', err);
        setSearchResults([]);
      } finally {
        if(sequence===searchRequestRef.current.sequence)setSearchLoading(false);
      }
    }, 300);
  }, [getCurrentChatFilters]);

  useEffect(()=>{handleSearchChange(searchQuery);return()=>{searchRequestRef.current.abort?.abort();++searchRequestRef.current.sequence;};},[handleSearchChange,user?.id,api.API_BASE]);

  const handleSearchClear = useCallback(() => {
    searchRequestRef.current.abort?.abort();++searchRequestRef.current.sequence;
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    setSearchQuery('');
    setSearchResults([]);
    setSearchLoading(false);
  }, []);

  // Cleanup debounce on unmount
  useEffect(() => {
    return () => {
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
      if (chatFindDebounceRef.current) clearTimeout(chatFindDebounceRef.current);
      if (searchHighlightTimerRef.current) clearTimeout(searchHighlightTimerRef.current);
    };
  }, []);

  const resolveImageUrl = useCallback((url: string, thumbnailWidth?: number) => (
    api.resolveAuthenticatedAssetUrl(url, { width: thumbnailWidth })
  ), []);

  const handleDownloadImage = useCallback(async (src: string) => {
    try {
      if (await saveImageFile(src)) toast.success(t('chat.toasts.imageSaved'));
    } catch (err) {
      console.error('Failed to download image:', err);
      toast.error(t('chat.toasts.imageSaveFailed'));
    }
  }, [t]);

  const handleOpenEmailAttachment = useCallback((attachment: {
    url: string;
    name: string;
    mime_type: string;
    size_bytes: number;
  }) => {
    if (attachment.mime_type.toLowerCase().startsWith('image/')) {
      setViewerAttachment(null);
      setViewerImageSrc(resolveImageUrl(attachment.url));
      setViewerImageMsgId(null);
      setViewerImageUrl(null);
      return;
    }

    const existingAttachment = messages
      .flatMap(message => message.attachments || [])
      .find(candidate => candidate.url === attachment.url);

    const encodedFilename = attachment.url.split('/').pop()?.split(/[?#]/)[0] || attachment.name;
    let filename = encodedFilename;
    try {
      filename = decodeURIComponent(encodedFilename);
    } catch {
      // Keep the encoded filename when the URL contains malformed escaping.
    }

    setViewerAttachment({
      ...attachment,
      filename: existingAttachment?.filename || filename,
      extracted_text: existingAttachment?.extracted_text || '',
    });
  }, [messages, resolveImageUrl]);

  const handleDeleteImage = useCallback(async (messageId: number, url: string) => {
    setDeletingImage(true);
    try {
      await api.deleteMessageImage(messageId, url);
      // Убираем картинку из messages
      setMessages(prev => prev.map(m => {
        if (m.id !== messageId || !m.images) return m;
        const filtered = m.images.filter(img => img.url !== url);
        return { ...m, images: filtered.length > 0 ? filtered : undefined };
      }));
      setImageDeleteTarget(null);
      setViewerImageSrc(null);
      setViewerImageMsgId(null);
      setViewerImageUrl(null);
    } catch (err) {
      console.error('Failed to delete image:', err);
      toast.error(t('chat.toasts.imageDeleteFailed'));
    } finally {
      setDeletingImage(false);
    }
  }, [setMessages]);

  const handleToggleReasoning = useCallback((messageId: number) => {
    setOpenReasoningId((current) => current === messageId ? null : messageId);
  }, []);

  const handleToggleToolCalls = useCallback((messageId: number) => {
    setOpenToolCallsId((current) => current === messageId ? null : messageId);
  }, []);

  const handleOpenRegenHint = useCallback((messageId: number) => {
    setRegenHintMsgId(messageId);
    setRegenHintText('');
  }, []);

  const handleCloseRegenHint = useCallback(() => {
    setRegenHintMsgId(null);
    setRegenHintText('');
  }, []);

  const renderSnippet = (snippet: string) => {
    const parts = snippet.split(/(<<|>>)/);
    const elements: React.ReactNode[] = [];
    let inHighlight = false;
    let key = 0;
    for (const part of parts) {
      if (part === '<<') { inHighlight = true; continue; }
      if (part === '>>') { inHighlight = false; continue; }
      if (inHighlight) {
        elements.push(<b key={key++} className={s.snippetHighlight}>{part}</b>);
      } else {
        elements.push(<span key={key++}>{part}</span>);
      }
    }
    return elements;
  };

  const renderSidebarChat = (chat: api.ChatInfo, nested = false) => (
    <VirtualRow key={chat.id} id={`chat-${chat.id}`} revision={chat} className={s.sidebarVirtualRow}
      keepMounted={chat.id === viewChatId || chat.id === renamingChatId
        || chat.id === contextMenuChatId || chat.id === demoDraggingChatId}>
    {() => <DemoDraggableChat chatId={chat.id}>
      {(dragHandleProps) => <div
        className={`${s.chatItem} ${nested ? s.chatItemNested : ''} ${chat.id === viewChatId ? s.chatItemActive : ''}`}
        onClick={() => {
          if (renamingChatId === chat.id) return;
          selectChat(chat.id);
        }}
      >
        <div className={s.chatItemRow}>
        {renamingChatId === chat.id ? (
          <input
            className={s.renameInput}
            value={renamingTitle}
            onChange={(e) => setRenamingTitle(e.target.value)}
            onKeyDown={handleRenameKeyDown}
            onBlur={handleConfirmRename}
            autoFocus
            onClick={(e) => e.stopPropagation()}
          />
        ) : (
          <Tooltip content={chat.title || t('chat.sidebar.newChat')} delayDuration={600} arrowAtPointer>
            <div className={s.chatItemTitle}>
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.span
                  key={chat.title || t('chat.sidebar.newChat')}
                  initial={{ opacity: 0, x: 0, filter: 'blur(4px)' }}
                  animate={{ opacity: 1, x: 0, filter: 'blur(0px)' }}
                  exit={{ opacity: 0, x: 0, filter: 'blur(4px)' }}
                  transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
                  style={{ display: 'inline-block' }}
                >
                  {chat.title || t('chat.sidebar.newChat')}
                </motion.span>
              </AnimatePresence>
            </div>
          </Tooltip>
        )}
        {getUnread(chat.id) > 0 && (
          <span className={s.unreadBadge}>{getUnread(chat.id)}</span>
        )}
        <div className={s.chatItemControls}>
          <button
            className={s.kebabBtn}
            onClick={(e) => handleKebabClick(e, chat.id)}
            title={t('common.actions')}
          >
            <svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor">
              <circle cx="8" cy="3" r="1.5" />
              <circle cx="8" cy="8" r="1.5" />
              <circle cx="8" cy="13" r="1.5" />
            </svg>
          </button>
          <button
            className={s.chatDragHandle}
            {...dragHandleProps}
            onClick={(event) => event.stopPropagation()}
            title={t('chat.sidebar.folders.dragChat')}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="M8 1.5v13M1.5 8h13" />
              <polyline points="5.7 3.8 8 1.5 10.3 3.8" />
              <polyline points="5.7 12.2 8 14.5 10.3 12.2" />
              <polyline points="3.8 5.7 1.5 8 3.8 10.3" />
              <polyline points="12.2 5.7 14.5 8 12.2 10.3" />
            </svg>
          </button>
        </div>
        </div>
        {renamingChatId !== chat.id && (
          <div className={s.chatItemTime}>{formatTime(chat.updated_at || chat.created_at)}</div>
        )}
      </div>}
    </DemoDraggableChat>}
    </VirtualRow>
  );

  const demoFolders = useMemo(() => {
    const byFolder = new Map<number, api.ChatInfo[]>();
    for (const chat of chats) {
      if (chat.folder_id === null) continue;
      const group = byFolder.get(chat.folder_id) ?? [];
      group.push(chat);
      byFolder.set(chat.folder_id, group);
    }
    return chatFolders.map(folder => ({ ...folder, chats: byFolder.get(folder.id) ?? [] }));
  }, [chatFolders, chats]);
  const demoUnfiledChats = useMemo(() => chats.filter(chat => chat.folder_id === null), [chats]);
  const [chatGroupingNow, setChatGroupingNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setChatGroupingNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const unfiledDateGroups = useMemo(() => groupChatsByActivity(demoUnfiledChats, chatGroupingNow), [demoUnfiledChats, chatGroupingNow]);
  const dateGroupCounts = activityDays ? activityGroupCounts(activityDays, chatGroupingNow) : undefined;
  const demoDraggingChat = chats.find((chat) => chat.id === demoDraggingChatId) ?? null;

  const toggleDemoFolder = (folderId: number) => {
    setDemoExpandedFolders((current) => {
      const next = { ...current, [folderId]: current[folderId] === false };
      try { localStorage.setItem('chatter_expanded_folders', JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  };

  const startDemoFolderRename = (folderId: number, currentName: string) => {
    setDemoFolderMenuId(null);
    setDemoRenamingFolderId(folderId);
    setDemoRenamingFolderName(currentName);
  };

  const toggleDemoFolderMenu = (event: React.MouseEvent<HTMLButtonElement>, folderId: number) => {
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    setDemoFolderMenuPos({ x: rect.right + 4, y: rect.top });
    setDemoFolderMenuId((current) => current === folderId ? null : folderId);
  };

  const createSidebarFolder = (value: string) => runLibraryMutation('folder:create', async current => {
    const name = value.trim().slice(0, 80);
    if (!name) return false;
    const { folder } = await api.createChatFolder(name);
    if (!current()) return;
    setChatFolders(previous => [...previous, folder]);
    updateSectionPaging({ ...sectionPagingRef.current, [`folder:${folder.id}`]: { offset: 0, total: 0, hasMore: false, loading: false } });
    setDemoExpandedFolders(previous => ({ ...previous, [folder.id]: true }));
  });
  const renameSidebarFolder = (folderId: number, value: string) => runLibraryMutation(`folder:${folderId}:rename`, async current => {
    const name = value.trim().slice(0, 80);
    const previousName = chatFolders.find(folder => folder.id === folderId)?.name;
    if (!name || previousName === undefined) return false;
    setChatFolders(previous => previous.map(folder => folder.id === folderId ? { ...folder, name } : folder));
    try { await api.renameChatFolder(folderId, name); }
    catch (error) {
      if (current()) setChatFolders(previous => previous.map(folder => folder.id === folderId ? { ...folder, name: previousName } : folder));
      throw error;
    }
  });
  const finishDemoFolderRename = async () => {
    if (!demoRenamingFolderId) return;
    const folderId = demoRenamingFolderId, name = demoRenamingFolderName;
    setDemoRenamingFolderId(null); setDemoRenamingFolderName('');
    if (name.trim()) await renameSidebarFolder(folderId, name);
  };

  const deleteDemoFolder = (folderId: number) => runLibraryMutation(`folder:${folderId}:delete`, async current => {
    if (!chatFolders.some(folder => folder.id === folderId)) return false;
    const previousFolders = chatFolders;
    const deletedFolderCount = chatFolders.find((folder) => folder.id === folderId)?.chat_count || 0;
    const previousMembers = new Set(chats.filter(chat => chat.folder_id === folderId).map(chat => chat.id));
    setChatFolders((current) => current.filter((folder) => folder.id !== folderId));
    setUnfiledChatCount((current) => current + deletedFolderCount);
    setChats((current) => current.map((chat) => chat.folder_id === folderId ? { ...chat, folder_id: null } : chat));
    setDemoFolderMenuId(null);
    if (demoRenamingFolderId === folderId) setDemoRenamingFolderId(null);
    try {
      await api.deleteChatFolder(folderId);
      if (current()) await loadChats();
    } catch (error) {
      if (current()) {
        setChatFolders(previousFolders);
        setUnfiledChatCount(count => Math.max(0, count - deletedFolderCount));
        setChats(chats => chats.map(chat => previousMembers.has(chat.id) ? { ...chat, folder_id: folderId } : chat));
        await loadChats();
      }
      throw error;
    }
  });

  const moveDemoChat = (chatId: number, folderId: number | null) => runLibraryMutation(`chat:${chatId}:move`, async current => {
    if (!chats.some(chat => chat.id === chatId) || folderId !== null && !chatFolders.some(folder => folder.id === folderId)) return false;
    const previousFolderId = chats.find((chat) => chat.id === chatId)?.folder_id ?? null;
    if (previousFolderId === folderId) {
      setDemoMoveMenuOpen(false);
      setContextMenuChatId(null);
      return;
    }
    const adjustCounts = (from: number | null, to: number | null) => {
      setChatFolders((current) => current.map((folder) => {
        if (folder.id === from) return { ...folder, chat_count: Math.max(0, folder.chat_count - 1) };
        if (folder.id === to) return { ...folder, chat_count: folder.chat_count + 1 };
        return folder;
      }));
      if (from === null) setUnfiledChatCount((current) => Math.max(0, current - 1));
      if (to === null) setUnfiledChatCount((current) => current + 1);
    };
    const previousPaging = sectionPagingRef.current;
    const sourceKey: ChatSectionKey = previousFolderId === null ? 'unfiled' : `folder:${previousFolderId}`;
    const targetKey: ChatSectionKey = folderId === null ? 'unfiled' : `folder:${folderId}`;
    const nextPaging = { ...previousPaging };
    const sourcePaging = nextPaging[sourceKey];
    if (sourcePaging) {
      const total = Math.max(0, sourcePaging.total - 1);
      const offset = Math.max(0, sourcePaging.offset - 1);
      nextPaging[sourceKey] = { ...sourcePaging, total, offset, hasMore: offset < total };
    }
    const targetPaging = nextPaging[targetKey];
    if (targetPaging) {
      const total = targetPaging.total + 1;
      nextPaging[targetKey] = { ...targetPaging, total, hasMore: targetPaging.offset < total };
    }
    updateSectionPaging(nextPaging);
    adjustCounts(previousFolderId, folderId);
    setChats((current) => current.map((chat) => chat.id === chatId ? { ...chat, folder_id: folderId } : chat));
    if (folderId !== null) setDemoExpandedFolders((current) => ({ ...current, [folderId]: true }));
    setDemoMoveMenuOpen(false);
    setContextMenuChatId(null);
    try {
      await api.moveChatToFolder(chatId, folderId);
      if (current()) {
        setSearchResults(previous => previous.map(result => result.chat_id === chatId ? { ...result, folder_id: folderId } : result));
        void refreshChatListMetadata();
      }
    } catch (error) {
      if (current()) {
        updateSectionPaging(previousPaging); adjustCounts(folderId, previousFolderId);
        setChats(chats => chats.map(chat => chat.id === chatId ? { ...chat, folder_id: previousFolderId } : chat));
      }
      throw error;
    }
  });

  const handleDemoChatDragStart = ({ active }: DragStartEvent) => {
    const chatId = Number(active.data.current?.chatId);
    setDemoDraggingChatId(Number.isSafeInteger(chatId) ? chatId : null);
    const initialRect = active.rect.current.initial;
    setDemoDraggingChatSize(initialRect ? { width: initialRect.width, height: initialRect.height } : null);
  };

  const handleDemoChatDragEnd = ({ active, over }: DragEndEvent) => {
    setDemoDraggingChatId(null);
    setDemoDraggingChatSize(null);
    const chatId = Number(active.data.current?.chatId);
    const rawFolderId = over?.data.current?.folderId;
    if (!Number.isSafeInteger(chatId) || rawFolderId === undefined) return;
    const folderId = rawFolderId === 'unfiled' ? null : Number(rawFolderId);
    if (folderId !== null && !Number.isSafeInteger(folderId)) return;
    void moveDemoChat(chatId, folderId);
  };

  const getRoomAvatarClass = (participantId: number) => {
    const variant = Math.abs(participantId) % 3;
    if (variant === 1) return s.roomAvatarAlice;
    if (variant === 2) return s.roomAvatarDetective;
    return s.roomAvatarVega;
  };

  const getRoomInitial = (name: string) => name.trim().charAt(0).toUpperCase() || 'C';

  const removeRoomCharacter = async (participantId: number) => {
    if (!viewChatId || roomSaving) return;
    const chatId = viewChatId;
    const previousCharacters = roomCharacters;
    const previousNextParticipant = nextRoomParticipant;
    const nextCharacters = previousCharacters.filter((participant) => participant.id !== participantId);
    setRoomCharacters(nextCharacters);
    setNextRoomParticipant((selected) => selected === participantId ? (nextCharacters[0]?.id ?? null) : selected);
    setRoomParticipantMenuId(null);
    setRoomSaving(true);
    try {
      const { room } = await api.removeChatAgent(chatId, participantId);
      if (viewChatIdRef.current === chatId) applyRoom(room);
    } catch (error) {
      console.error('Failed to remove chat agent:', error);
      if (viewChatIdRef.current === chatId) {
        setRoomCharacters(previousCharacters);
        setNextRoomParticipant(previousNextParticipant);
        toast.error(t('auth.error.generic'));
      }
    } finally {
      if (viewChatIdRef.current === chatId) setRoomSaving(false);
    }
  };

  const addRoomCharacter = async (promptId: number) => {
    if (!viewChatId || roomSaving) return;
    const chatId = viewChatId;
    setAddParticipantKind(null);
    setRoomSaving(true);
    try {
      const { room } = await api.addChatAgent(chatId, promptId);
      if (viewChatIdRef.current === chatId) applyRoom(room);
    } catch (error) {
      console.error('Failed to add chat agent:', error);
      if (viewChatIdRef.current === chatId) toast.error(t('auth.error.generic'));
    } finally {
      if (viewChatIdRef.current === chatId) setRoomSaving(false);
    }
  };

  const startRoomCharacterRename = (participant: api.ChatAgent) => {
    setRoomParticipantMenuId(null);
    setRenamingRoomParticipantId(participant.id);
    setRenamingRoomParticipantName(participant.name);
  };

  const finishRoomCharacterRename = async () => {
    if (!viewChatId || !renamingRoomParticipantId || roomSaving) return;
    const chatId = viewChatId;
    const participantId = renamingRoomParticipantId;
    const nextName = renamingRoomParticipantName.trim();
    setRenamingRoomParticipantId(null);
    setRenamingRoomParticipantName('');
    if (!nextName) return;
    setRoomSaving(true);
    try {
      const { room } = await api.updateChatAgent(chatId, participantId, { name: nextName });
      if (viewChatIdRef.current === chatId) applyRoom(room);
    } catch (error) {
      console.error('Failed to rename chat agent:', error);
      if (viewChatIdRef.current === chatId) toast.error(t('auth.error.generic'));
    } finally {
      if (viewChatIdRef.current === chatId) setRoomSaving(false);
    }
  };

  const startRoomCharacterPromptChange = (participantId: number) => {
    setRoomParticipantMenuId(null);
    setAddParticipantKind(null);
    setChangingRoomParticipantPromptId(participantId);
  };

  const changeRoomCharacterPrompt = async (promptId: number) => {
    if (!viewChatId || changingRoomParticipantPromptId === null || roomSaving) return;
    const chatId = viewChatId;
    const participantId = changingRoomParticipantPromptId;
    setChangingRoomParticipantPromptId(null);
    setRoomSaving(true);
    try {
      const { room } = await api.updateChatAgent(chatId, participantId, { prompt_id: promptId });
      if (viewChatIdRef.current === chatId) applyRoom(room);
    } catch (error) {
      console.error('Failed to change chat agent prompt:', error);
      if (viewChatIdRef.current === chatId) toast.error(t('auth.error.generic'));
    } finally {
      if (viewChatIdRef.current === chatId) setRoomSaving(false);
    }
  };

  const handleRoomParticipantDragEnd = ({ active, over }: DragEndEvent) => {
    setDraggingRoomParticipantId(null);
    setDraggingRoomMemberId(null);
    setDraggingRoomParticipantSize(null);
    if (!viewChatId) return;
    const chatId = viewChatId;

    // Dragging a MEMBER (person) — primary queue order.
    if (active.data.current?.kind === 'member') {
      const activeId = Number(active.data.current?.memberId);
      const overId = Number(over?.data.current?.memberId);
      if (!Number.isSafeInteger(activeId) || !Number.isSafeInteger(overId) || activeId === overId) return;
      const previousMembers = roomMembers;
      const fromIndex = previousMembers.findIndex((member) => member.user_id === activeId);
      const toIndex = previousMembers.findIndex((member) => member.user_id === overId);
      if (fromIndex < 0 || toIndex < 0) return;
      const next = [...previousMembers];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      setRoomMembers(next);
      void api.reorderChatMembers(chatId, next.map((member) => member.user_id))
        .then(({ room }) => {
          if (viewChatIdRef.current === chatId) applyRoom(room);
        })
        .catch((error) => {
          console.error('Failed to reorder chat members:', error);
          if (viewChatIdRef.current === chatId) {
            setRoomMembers(previousMembers);
            toast.error(t('auth.error.generic'));
          }
        });
      return;
    }

    // Dragging an AGENT (bot).
    const activeId = Number(active.data.current?.participantId);
    const overId = Number(over?.data.current?.participantId);
    if (!Number.isSafeInteger(activeId) || !Number.isSafeInteger(overId) || activeId === overId) return;
    const previousCharacters = roomCharacters;
    const fromIndex = previousCharacters.findIndex((participant) => participant.id === activeId);
    const toIndex = previousCharacters.findIndex((participant) => participant.id === overId);
    if (fromIndex < 0 || toIndex < 0) return;
    const next = [...previousCharacters];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    setRoomCharacters(next);
    void api.reorderChatAgents(chatId, next.map((participant) => participant.id))
      .then(({ room }) => {
        if (viewChatIdRef.current === chatId) applyRoom(room);
      })
      .catch((error) => {
        console.error('Failed to reorder chat agents:', error);
        if (viewChatIdRef.current === chatId) {
          setRoomCharacters(previousCharacters);
          toast.error(t('auth.error.generic'));
        }
      });
  };

  const createRoom = async () => {
    if (!viewChatId || roomSaving) return;
    const chatId = viewChatId;
    setRoomSaving(true);
    try {
      const { room } = await api.createChatRoom(chatId);
      void queryClient.invalidateQueries({ queryKey: chatPromptKey });
      if (viewChatIdRef.current === chatId) applyRoom(room);
    } catch (error) {
      console.error('Failed to create chat room:', error);
      if (viewChatIdRef.current === chatId) toast.error(t('auth.error.generic'));
    } finally {
      if (viewChatIdRef.current === chatId) setRoomSaving(false);
    }
  };

  const deleteRoom = async () => {
    if (!viewChatId || roomSaving) return;
    if (roomCharacters.length > 0) {
      toast.info(t('chat.room.removeAgentsBeforeDelete'));
      return;
    }
    const chatId = viewChatId;
    setRoomSaving(true);
    try {
      const { room } = await api.deleteChatRoom(chatId);
      void queryClient.invalidateQueries({ queryKey: chatPromptKey });
      if (viewChatIdRef.current === chatId) {
        applyRoom(room);
        setRoomOpen(false);
      }
    } catch (error) {
      console.error('Failed to delete chat room:', error);
      if (viewChatIdRef.current === chatId) toast.error(t('auth.error.generic'));
    } finally {
      if (viewChatIdRef.current === chatId) setRoomSaving(false);
    }
  };

  const updateRoomSettings = async (
    patch: { response_mode?: 'manual' | 'round'; auto_respond?: boolean; next_agent_id?: number | null },
  ) => {
    if (!viewChatId || roomSaving) return;
    const chatId = viewChatId;
    const previous = {
      response_mode: roomMode,
      auto_respond: roomAutoRespond,
      next_agent_id: nextRoomParticipant,
    };
    if (patch.response_mode !== undefined) setRoomMode(patch.response_mode);
    if (patch.auto_respond !== undefined) setRoomAutoRespond(patch.auto_respond);
    if (patch.next_agent_id !== undefined) setNextRoomParticipant(patch.next_agent_id);
    setRoomSaving(true);
    try {
      const { room } = await api.updateChatRoomSettings(chatId, patch);
      if (viewChatIdRef.current === chatId) applyRoom(room);
    } catch (error) {
      console.error('Failed to update chat room settings:', error);
      if (viewChatIdRef.current === chatId) {
        setRoomMode(previous.response_mode);
        setRoomAutoRespond(previous.auto_respond);
        setNextRoomParticipant(previous.next_agent_id);
        toast.error(t('auth.error.generic'));
      }
    } finally {
      if (viewChatIdRef.current === chatId) setRoomSaving(false);
    }
  };

  const createInviteLink = async () => {
    if (!viewChatId || roomSaving) return;
    setRoomSaving(true);
    try {
      const { invite } = await api.createRoomInvite(viewChatId);
      setInviteCopied(false);
      setInviteLink(api.buildRoomInviteLink(invite));
    } catch (error) {
      console.error('Failed to create room invite:', error);
      toast.error(t('auth.error.generic'));
    } finally {
      setRoomSaving(false);
    }
  };

  const toggleRoomCharacterAccess = async (participant: api.ChatAgent) => {
    if (!viewChatId || roomSaving) return;
    const chatId = viewChatId;
    const next = participant.access === 'shared' ? 'private' : 'shared';
    setRoomSaving(true);
    try {
      const { room } = await api.updateChatAgent(chatId, participant.id, { access: next });
      if (viewChatIdRef.current === chatId) applyRoom(room);
    } catch (error) {
      console.error('Failed to toggle agent access:', error);
      toast.error(t('auth.error.generic'));
    } finally {
      if (viewChatIdRef.current === chatId) setRoomSaving(false);
    }
  };

  const leaveRoom = async () => {
    if (!viewChatId || roomSaving) return;
    const chatId = viewChatId;
    setRoomSaving(true);
    try {
      await api.leaveRoom(chatId);
      if (viewChatIdRef.current === chatId) {
        applyRoom({ enabled: false, response_mode: 'manual', auto_respond: true, next_agent_id: null, agents: [], members: [] });
        setRoomOpen(false);
      }
      await loadChats();
    } catch (error) {
      console.error('Failed to leave room:', error);
      toast.error(t('auth.error.generic'));
    } finally {
      if (viewChatIdRef.current === chatId) setRoomSaving(false);
    }
  };

  const copyInviteLink = async () => {
    if (!inviteLink) return;
    try {
      await navigator.clipboard.writeText(inviteLink);
      setInviteCopied(true);
      setTimeout(() => setInviteCopied(false), 2000);
    } catch {
      toast.error(t('auth.error.generic'));
    }
  };

  const refreshRoomInvites = async (chatId: number) => {
    setRoomInvitesLoading(true);
    try {
      const { invites } = await api.listRoomInvites(chatId);
      setRoomInvites(invites);
    } catch (error) {
      console.error('Failed to list room invites:', error);
      toast.error(t('auth.error.generic'));
    } finally {
      setRoomInvitesLoading(false);
    }
  };

  const toggleRoomInvites = async () => {
    if (!viewChatId) return;
    setRoomInvitesOpen(true);
    void refreshRoomInvites(viewChatId);
  };

  const createInviteFromModal = async () => {
    if (!viewChatId || roomSaving) return;
    setRoomSaving(true);
    try {
      await api.createRoomInvite(viewChatId);
      await refreshRoomInvites(viewChatId);
    } catch (error) {
      console.error('Failed to create room invite:', error);
      toast.error(t('auth.error.generic'));
    } finally {
      setRoomSaving(false);
    }
  };

  const revokeInvite = async (token: string) => {
    if (!viewChatId) return;
    try {
      await api.revokeRoomInvite(viewChatId, token);
      setRoomInvites((prev) => prev.filter((invite) => invite.token !== token));
    } catch (error) {
      console.error('Failed to revoke invite:', error);
      toast.error(t('auth.error.generic'));
    }
  };

  const copyInviteTokenLink = async (invite: api.RoomInvite) => {
    try {
      await navigator.clipboard.writeText(api.buildRoomInviteLink(invite));
    } catch {
      toast.error(t('auth.error.generic'));
    }
  };

  const removeRoomMemberAction = async (memberUserId: number) => {
    if (!viewChatId || roomSaving) return;
    const chatId = viewChatId;
    setRoomMemberMenuId(null);
    setRoomSaving(true);
    try {
      await api.removeRoomMember(chatId, memberUserId);
      const { room } = await api.getChatRoom(chatId);
      if (viewChatIdRef.current === chatId) applyRoom(room);
    } catch (error) {
      console.error('Failed to remove room member:', error);
      toast.error(t('auth.error.generic'));
    } finally {
      if (viewChatIdRef.current === chatId) setRoomSaving(false);
    }
  };

  const joinRoom = async () => {
    if (joinRoomBusy) return;
    const token = api.parseRoomInviteToken(joinRoomLink);
    if (!token) {
      toast.error(t('chat.room.invalidInviteLink'));
      return;
    }
    setJoinRoomBusy(true);
    try {
      const { chat_id } = await api.joinRoomByInvite(token);
      setJoinRoomOpen(false);
      setJoinRoomLink('');
      await loadChats();
      await selectChat(chat_id);
      setRoomOpen(true);
      toast.success(t('chat.room.joined'));
    } catch (error) {
      console.error('Failed to join room:', error);
      toast.error(t('chat.room.joinFailed'));
    } finally {
      setJoinRoomBusy(false);
    }
  };

  const otherRoomHumans = roomMembers.filter((member) => member.user_id !== user?.id);
  const isRoomAdmin = roomMembers.some((member) => member.user_id === user?.id && member.role === 'admin');
  const menuMessage = msgMenuId === null ? undefined : messages.find((message) => message.id === msgMenuId);
  const canEditMenuMessage = canEditChatMessage(menuMessage, user?.id);
  // Bots this user may trigger: their own + shared ones (others' private bots
  // are hidden from manual controls — the server rejects them anyway).
  const controllableRoomAgents = roomCharacters.filter((participant) => participant.owner_user_id === user?.id || participant.access === 'shared');
  // Regenerate gating: hide only when the agent is KNOWN to be a foreign
  // private bot. If the agent is unknown (participants not loaded yet / bot
  // removed), keep the button — the server rejects forbidden triggers anyway.
  const canRegenerateMessage = (msg: { agent_id?: number | null }) => {
    if (msg.agent_id == null) return true;
    const agent = roomCharacters.find((a) => a.id === msg.agent_id);
    return !agent || agent.owner_user_id === user?.id || agent.access === 'shared';
  };

  const confirmationCards = [
    ...layoutProposals.map(proposal => (
      <ChatLayoutConfirmation key={proposal.proposal_id} proposal={proposal} layouts={layouts}
        onPreview={() => setLayoutPreview({ profile: proposal.profile, proposalId: proposal.proposal_id })}
        onResolved={() => resolveLayoutProposal(proposal.proposal_id)} />
    )),
    // Keep the proposal for cancel/restore, but remove both its native dialog
    // and projected theme card while the user is trying the proposed interface.
    ...widgetProposals.map(proposal => <WidgetConfirmation key={proposal.proposal_id} proposal={proposal}
      onResolved={() => setWidgetProposals(items => items.filter(item => item.proposal_id !== proposal.proposal_id))} />),
    ...appearanceProposals.filter(proposal => proposal.profile.id !== appearancePreview?.id)
      .map(proposal=><AppearanceConfirmation key={proposal.proposal_id} proposal={proposal} onResolved={()=>setAppearanceProposals(items=>items.filter(item=>item.proposal_id!==proposal.proposal_id))}/>),
    ...pendingRunbooks.map(rb => (
      <ConfirmationCard
        key={rb.id}
        id={rb.id}
        title={t('chat.runbook.title')}
        summary={rb.title}
        icon={<Icon name="book" size={16} />}
        expandable
        expandLabel={t('chat.runbook.expand')}
        actions={<>
          <button
            type="button"
            className={s.suggestMacroSaveBtn}
            onClick={async () => {
              try {
                await api.apiFetch('/api/v1/devops/runbooks', {
                  method: 'POST',
                  body: JSON.stringify({
                    title: rb.title,
                    content: rb.content,
                    commands: rb.commands,
                  }),
                });
                toast.success(t('chat.toasts.runbookSaved'));
                setPendingRunbooks(prev => prev.filter(item => item.id !== rb.id));
              } catch {
                toast.error(t('chat.toasts.runbookSaveFailed'));
              }
            }}
          >
            {t('common.save')}
          </button>
          <button
            type="button"
            className={s.suggestMacroDismissBtn}
            onClick={() => setPendingRunbooks(prev => prev.filter(item => item.id !== rb.id))}
          >
            {t('common.reject')}
          </button>
        </>}
        reviewAction={RUNBOOK_COMMAND_TOOLS_ENABLED && rb.commands.length > 0 && (
          <button
            type="button"
            className={s.suggestMacroSaveBtn}
            disabled={rb._reviewing}
            style={{ background: 'var(--bg-modal-hover)', color: 'var(--text-primary)', border: '1px solid var(--border-input)' }}
            onClick={async () => {
              setPendingRunbooks(prev => prev.map(item => item.id === rb.id ? { ...item, _reviewing: true } : item));
              try {
                const res = await api.apiFetch<{ verdict: string }>('/api/v1/devops/runbooks/review-commands', {
                  method: 'POST',
                  body: JSON.stringify({ commands: rb.commands }),
                });
                setPendingRunbooks(prev => prev.map(item => item.id === rb.id
                  ? { ...item, _reviewing: false, _verdict: res.verdict } : item));
              } catch (err) {
                toast.error(api.getApiErrorMessage(err, t('chat.toasts.commandsReviewFailed')));
                setPendingRunbooks(prev => prev.map(item => item.id === rb.id ? { ...item, _reviewing: false } : item));
              }
            }}
          >
            {rb._reviewing ? t('chat.confirm.reviewing') : t('chat.confirm.review')}
          </button>
        )}
      >
        <div className={s.suggestMacroName}>{rb.title}</div>
        <div className={s.suggestRunbookContent}><MarkdownRenderer content={rb.content} /></div>
        {RUNBOOK_COMMAND_TOOLS_ENABLED && rb.commands.length > 0 && (
          <div className={s.suggestMacroCommands}>
            {rb.commands.map((command, index) => <code key={index} className={s.suggestMacroCmd}>{command}</code>)}
          </div>
        )}
        {RUNBOOK_COMMAND_TOOLS_ENABLED && rb._verdict && (
          <div style={{ color: 'var(--text-muted)', padding: 'calc(8px * var(--appearance-density, 1))', background: 'var(--bg-modal-hover)', borderRadius: 'var(--appearance-radius, 6px)', marginTop: '6px' }}>
            <MarkdownRenderer content={rb._verdict} />
          </div>
        )}
      </ConfirmationCard>
    )),
    ...mcpConfirmations.map(conf=><McpConfirmationCard
      key={conf.confirmation_id} id={conf.confirmation_id} title={t(
        conf.operation==='install'
          ? (conf.target==='streamable-http'?'mcp.installApproval.remoteTitle':'mcp.installApproval.title'):
        conf.operation==='install_config'?'mcp.authApproval.localTitle':
        conf.operation==='authorize'?'mcp.authApproval.remoteTitle':
        conf.operation==='config_read'?'mcp.configApproval.read':
        conf.operation==='config_update'?'mcp.configApproval.update':'mcp.approvals.title'
      )}
      summary={conf.server_name+' / '+conf.target} confirmation={conf}
      onResolved={id=>setMcpConfirmations(previous=>previous.filter(item=>item.confirmation_id!==id))}/>),
    ...pendingChatLinks.map(link => {
      const id = `chat-link-${link.chat_id}`;
      const dismiss = () => setPendingChatLinks(previous => previous.filter(item => item.chat_id !== link.chat_id));
      return (
        <ConfirmationCard
          key={id}
          id={id}
          title={t('chat.chatLink.title')}
          summary={link.title}
          icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          </svg>}
          actions={<>
            <button type="button" className={s.suggestMacroSaveBtn} onClick={() => {
              setViewChatId(link.chat_id);

              dismiss();
            }}>{t('chat.chatLink.open')}</button>
            <button type="button" className={s.suggestMacroDismissBtn} onClick={dismiss}>{t('common.reject')}</button>
          </>}
        >
          <div className={s.suggestMacroName}>{link.title}</div>
        </ConfirmationCard>
      );
    }),
...devopsConfirmations.map((conf, confIdx) => (
                <ConfirmationCard key={conf.confirmation_id} id={conf.confirmation_id} title={t('chat.confirm.commandTitle')} summary={conf.command} icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent-icon)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="2" y="2" width="20" height="20" rx="2" ry="2" />
                      <path d="M7 15h0M12 15h0M17 15h0" />
                    </svg>}
 actions={<><button
                      className={s.suggestMacroSaveBtn}
                      disabled={submittingConfirmationIds.has(conf.confirmation_id)}
                      onClick={async () => {
                        const body: Record<string, unknown> = {
                          confirmation_id: conf.confirmation_id,
                          approved: true,
                        };
                        if (conf.needs_sudo_password) {
                          if (!conf.sudo_password?.trim()) {
                            toast.error(t('chat.toasts.enterSudoPassword'));
                            return;
                          }
                          body.sudo_password = conf.sudo_password;
                          body.save_sudo_password = conf.save_sudo_password === true;
                        }
                        if (conf.needs_new_password) {
                          if (!conf.new_password?.trim()) {
                            toast.error(t('chat.toasts.enterNewPassword'));
                            return;
                          }
                          body.new_password = conf.new_password;
                        }
                        if (!beginConfirmationSubmission(conf.confirmation_id)) return;
                        try {
                          await api.apiFetch('/api/v1/devops/approve', {
                            method: 'POST',
                            body: JSON.stringify(body),
                          });
                          toast.success(t('chat.toasts.commandApproved'));
                          setDevopsConfirmations(prev => prev.filter(c => c.confirmation_id !== conf.confirmation_id));
                        } catch {
                          toast.error(t('chat.toasts.commandApprovalFailed'));
                        } finally {
                          finishConfirmationSubmission(conf.confirmation_id);
                        }
                      }}
                    >
                      {t('chat.confirm.allow')}
                    </button>
<RejectWithComment
                      className={s.suggestMacroDismissBtn}
                      disabled={submittingConfirmationIds.has(conf.confirmation_id)}
                      onReject={async (comment) => {
                        if (!beginConfirmationSubmission(conf.confirmation_id)) return;
                        try {
                          await api.apiFetch('/api/v1/devops/approve', {
                            method: 'POST',
                            body: JSON.stringify({ confirmation_id: conf.confirmation_id, approved: false, rejection_comment: comment }),
                          });
                          setDevopsConfirmations(prev => prev.filter(c => c.confirmation_id !== conf.confirmation_id));
                        } catch {
                          toast.error(t('chat.toasts.commandApprovalFailed'));
                        } finally {
                          finishConfirmationSubmission(conf.confirmation_id);
                        }
                      }}
                    /></>} extraActions={<><button
                      className={s.suggestMacroSaveBtn}
                      disabled={submittingConfirmationIds.has(conf.confirmation_id)}
                      style={{ background: 'var(--bg-modal-hover)', color: 'var(--text-primary)', border: '1px solid var(--border-input)' }}
                      onClick={async () => {
                        if (conf.needs_sudo_password && !conf.sudo_password?.trim()) {
                          toast.error(t('chat.toasts.enterSudoPassword'));
                          return;
                        }
                        if (conf.needs_new_password && !conf.new_password?.trim()) {
                          toast.error(t('chat.toasts.enterNewPassword'));
                          return;
                        }
                        if (!beginConfirmationSubmission(conf.confirmation_id)) return;
                        try {
                          // Create auto-approve policy for this exact command
                          const escapedCmd = conf.command.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                          await api.apiFetch(`/api/v1/devops/servers/${conf.server_id}/policies`, {
                            method: 'POST',
                            body: JSON.stringify({ pattern: `^${escapedCmd}$`, auto_approve: true }),
                          });
                          // Also approve current command
                          const body: Record<string, unknown> = { confirmation_id: conf.confirmation_id, approved: true };
                          if (conf.needs_sudo_password) {
                            body.sudo_password = conf.sudo_password;
                            body.save_sudo_password = conf.save_sudo_password === true;
                          }
                          if (conf.needs_new_password) {
                            body.new_password = conf.new_password;
                          }
                          await api.apiFetch('/api/v1/devops/approve', {
                            method: 'POST',
                            body: JSON.stringify(body),
                          });
                          toast.success(t('chat.toasts.commandAlwaysApproved'));
                          setDevopsConfirmations(prev => prev.filter(c => c.confirmation_id !== conf.confirmation_id));
                        } catch {
                          toast.error(t('chat.toasts.policySaveFailed'));
                        } finally {
                          finishConfirmationSubmission(conf.confirmation_id);
                        }
                      }}
                    >
                      {t('chat.confirm.alwaysAllow')}
                    </button></>} reviewAction={<><button
                      className={s.suggestMacroSaveBtn}
                      disabled={conf._reviewing || submittingConfirmationIds.has(conf.confirmation_id)}
                      style={{ background: 'var(--bg-modal-hover)', color: 'var(--text-primary)', border: '1px solid var(--border-input)', opacity: conf._reviewing || submittingConfirmationIds.has(conf.confirmation_id) ? 0.6 : 1, minWidth: '80px' }}
                      onClick={async () => {
                        setDevopsConfirmations(prev => prev.map((c, i) => i === confIdx ? { ...c, _reviewing: true } : c));
                        try {
                          const res = await api.apiFetch<{ verdict: string }>('/api/v1/devops/runbooks/review-commands', {
                            method: 'POST',
                            body: JSON.stringify({ commands: [conf.command] }),
                          });
                          setDevopsConfirmations(prev => prev.map((c, i) => i === confIdx ? { ...c, _reviewing: false, _verdict: res.verdict } : c));
                        } catch (err) {
                          toast.error(api.getApiErrorMessage(err, t('chat.toasts.commandReviewFailed')));
                          setDevopsConfirmations(prev => prev.map((c, i) => i === confIdx ? { ...c, _reviewing: false } : c));
                        }
                      }}
                    >
                      {conf._reviewing ? t('chat.confirm.reviewing') : t('chat.confirm.review')}
                    </button></>}><div className={s.suggestMacroName}>{conf.server_name}</div><div style={{ fontSize: 'calc(11px * var(--appearance-ui-scale, 1))', color: 'var(--text-muted)', marginBottom: '6px' }}>{conf.host}</div><div className={s.suggestMacroCommands}>
                    {conf.description && <p className={s.roomCommandDescription}>{conf.description}</p>}
                    <code className={s.suggestMacroCmd}>{conf.command}</code>
                  </div>{conf.assessment && <CommandAssessment assessment={conf.assessment} />}{conf.needs_new_password && (
                    <div style={{ marginTop: '8px', marginBottom: conf.needs_sudo_password ? '0' : '8px' }}>
                      <input
                        type="password"
                        placeholder={t('chat.confirm.newPassword')}
                        disabled={submittingConfirmationIds.has(conf.confirmation_id)}
                        value={conf.new_password || ''}
                        onChange={(e) => setDevopsConfirmations(prev => prev.map((c, i) => i === confIdx ? { ...c, new_password: e.target.value } : c))}
                        style={{ fontSize: 'calc(12px * var(--appearance-ui-scale, 1))', padding: 'calc(6px * var(--appearance-density, 1)) calc(10px * var(--appearance-density, 1))', borderRadius: 'var(--appearance-radius, 6px)', border: '1px solid var(--border-input)', background: 'var(--bg-primary)', color: 'var(--text-primary)', outline: 'none', width: '100%' }}
                      />
                    </div>
                  )}{conf.needs_sudo_password && (
                    <div style={{ marginTop: '8px', marginBottom: '8px', display: 'flex', flexDirection: 'column', gap: 'calc(6px * var(--appearance-density, 1))' }}>
                      <>
                          <input
                            type="password"
                            placeholder={t('chat.confirm.sudoPassword')}
                            disabled={submittingConfirmationIds.has(conf.confirmation_id)}
                            value={conf.sudo_password || ''}
                            onChange={(e) => setDevopsConfirmations(prev => prev.map((c, i) => i === confIdx ? { ...c, sudo_password: e.target.value } : c))}
                            style={{ fontSize: 'calc(12px * var(--appearance-ui-scale, 1))', padding: 'calc(6px * var(--appearance-density, 1)) calc(10px * var(--appearance-density, 1))', borderRadius: 'var(--appearance-radius, 6px)', border: '1px solid var(--border-input)', background: 'var(--bg-primary)', color: 'var(--text-primary)', outline: 'none' }}
                          />
                          <label style={{ display: 'flex', alignItems: 'center', gap: 'calc(6px * var(--appearance-density, 1))', fontSize: 'calc(11px * var(--appearance-ui-scale, 1))', color: 'var(--text-muted)', cursor: 'pointer', marginBottom: '6px' }}>
                            <input
                              className={s.devopsCheckbox}
                              type="checkbox"
                              disabled={submittingConfirmationIds.has(conf.confirmation_id)}
                              checked={conf.save_sudo_password || false}
                              onChange={(e) => setDevopsConfirmations(prev => prev.map((c, i) => i === confIdx ? { ...c, save_sudo_password: e.target.checked } : c))}
                            />
                            {t('chat.confirm.saveSudoPassword')}
                          </label>
                      </>
                    </div>
                  )}{conf._verdict && (
                    <div style={{ fontSize: 'calc(12px * var(--appearance-ui-scale, 1))', color: 'var(--text-muted)', padding: 'calc(8px * var(--appearance-density, 1))', background: 'var(--bg-modal-hover)', borderRadius: 'var(--appearance-radius, 6px)', marginTop: '6px' }}><MarkdownRenderer content={conf._verdict} /></div>
                  )}</ConfirmationCard>
              )),
...browserActionConfirmations.map((conf) => (
                <ConfirmationCard key={conf.confirmation_id} id={conf.confirmation_id} title={t('chat.browser.confirmTitle')} summary={conf.description} icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent-icon)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="12" r="9" />
                      <path d="M3 12h18" />
                      <path d="M12 3a15 15 0 0 1 0 18" />
                      <path d="M12 3a15 15 0 0 0 0 18" />
                    </svg>}
 actions={<><button
                      className={s.suggestMacroSaveBtn}
                      disabled={submittingConfirmationIds.has(conf.confirmation_id)}
                      onClick={async () => {
                        if (!beginConfirmationSubmission(conf.confirmation_id)) return;
                        try {
                          await api.apiFetch('/api/v1/pc-commands/approve', {
                            method: 'POST',
                            body: JSON.stringify({ confirmation_id: conf.confirmation_id, approved: true }),
                          });
                          toast.success(t('chat.browser.executed'));
                          setBrowserActionConfirmations(prev => prev.filter(c => c.confirmation_id !== conf.confirmation_id));
                        } catch (error) {
                          toast.error(t('chat.browser.failed'));
                          if (error instanceof api.ApiError && (error.status === 404 || error.status === 500)) {
                            setBrowserActionConfirmations(prev => prev.filter(c => c.confirmation_id !== conf.confirmation_id));
                          }
                        } finally {
                          finishConfirmationSubmission(conf.confirmation_id);
                        }
                      }}
                    >
                      {t('chat.confirm.allow')}
                    </button>
<RejectWithComment
                      className={s.suggestMacroDismissBtn}
                      disabled={submittingConfirmationIds.has(conf.confirmation_id)}
                      onReject={async (comment) => {
                        if (!beginConfirmationSubmission(conf.confirmation_id)) return;
                        try {
                          await api.apiFetch('/api/v1/pc-commands/approve', {
                            method: 'POST',
                            body: JSON.stringify({ confirmation_id: conf.confirmation_id, approved: false, rejection_comment: comment }),
                          });
                          setBrowserActionConfirmations(prev => prev.filter(c => c.confirmation_id !== conf.confirmation_id));
                        } catch (error) {
                          toast.error(t('chat.browser.failed'));
                          if (error instanceof api.ApiError && (error.status === 404 || error.status === 500)) {
                            setBrowserActionConfirmations(prev => prev.filter(c => c.confirmation_id !== conf.confirmation_id));
                          }
                        } finally {
                          finishConfirmationSubmission(conf.confirmation_id);
                        }
                      }}
                    /></>} extraActions={<>{conf.origin && conf.action_type !== 'open' && (
                      <button
                        className={s.suggestMacroSaveBtn}
                        style={{ background: 'var(--bg-modal-hover)', color: 'var(--text-primary)', border: '1px solid var(--border-input)' }}
                        title={t('chat.browser.allowSiteSessionHint', { site: conf.origin })}
                        disabled={submittingConfirmationIds.has(conf.confirmation_id)}
                        onClick={async () => {
                          if (!beginConfirmationSubmission(conf.confirmation_id)) return;
                          try {
                            await api.apiFetch('/api/v1/pc-commands/approve', {
                              method: 'POST',
                              body: JSON.stringify({
                                confirmation_id: conf.confirmation_id,
                                approved: true,
                                allow_browser_site_session: true,
                              }),
                            });
                            toast.success(t('chat.browser.siteAllowedSession', { site: conf.origin }));
                            setBrowserActionConfirmations(prev => prev.filter(c => c.confirmation_id !== conf.confirmation_id));
                          } catch (error) {
                            toast.error(t('chat.browser.failed'));
                            if (error instanceof api.ApiError && (error.status === 404 || error.status === 500)) {
                              setBrowserActionConfirmations(prev => prev.filter(c => c.confirmation_id !== conf.confirmation_id));
                            }
                          } finally {
                            finishConfirmationSubmission(conf.confirmation_id);
                          }
                        }}
                      >
                        {t('chat.browser.allowSiteSession')}
                      </button>
                    )}</>} ><div className={s.suggestMacroCommands}>
                    <code className={s.suggestMacroCmd}>
                      {conf.action_type === 'close_tab'
                        ? t('chatWorkspace.closeChat', { title: conf.description })
                        : conf.action_type === 'open'
                          ? t('chat.browser.open', { target: conf.url || conf.description })
                          : conf.action_type === 'fill'
                            ? t('chat.browser.fill', { target: conf.description })
                            : conf.action_type === 'press_key'
                              ? conf.description
                              : t('chat.browser.click', { target: conf.description })}
                    </code>
                  </div>{conf.target_element && conf.action_type !== 'open' && (
                    <div style={{ fontSize: 'calc(12px * var(--appearance-ui-scale, 1))', color: 'var(--text-muted)', padding: 'calc(8px * var(--appearance-density, 1))', background: 'var(--bg-modal-hover)', borderRadius: 'var(--appearance-radius, 6px)', marginTop: '6px' }}>
                      <div>
                        {t('chat.browser.actualTarget')}: &lt;{conf.target_element.tag || 'element'}{conf.target_element.inputType ? ` type="${conf.target_element.inputType}"` : ''}{conf.target_element.role ? ` role="${conf.target_element.role}"` : ''}&gt;
                      </div>
                      {conf.target_element.href && (
                        <div style={{ marginTop: '4px', overflowWrap: 'anywhere' }}>{conf.target_element.href}</div>
                      )}
                    </div>
                  )}{conf.text && (
                    <div style={{ fontSize: 'calc(12px * var(--appearance-ui-scale, 1))', color: 'var(--text-muted)', padding: 'calc(8px * var(--appearance-density, 1))', background: 'var(--bg-modal-hover)', borderRadius: 'var(--appearance-radius, 6px)', marginTop: '6px', whiteSpace: 'pre-wrap' }}>
                      {conf.text}
                    </div>
                  )}{conf.origin && conf.action_type !== 'open' && (
                    <div style={{ fontSize: 'calc(11px * var(--appearance-ui-scale, 1))', color: 'var(--text-hint)', marginTop: '6px' }}>
                      {t('chat.browser.currentSite', { site: conf.origin })}
                    </div>
                  )}</ConfirmationCard>
              )),
...browserDownloadConfirmations.map((conf) => {
                const submitDownloadDecision = async (approved: boolean, comment = '') => {
                  if (!beginConfirmationSubmission(conf.confirmation_id)) return;
                  try {
                    const response = await api.apiFetch<any>('/api/v1/pc-commands/approve', {
                      method: 'POST',
                      body: JSON.stringify({
                        confirmation_id: conf.confirmation_id,
                        approved,
                        rejection_comment: comment,
                      }),
                    });
                    const decisionResult = response?.result;
                    setBrowserDownloadConfirmations(prev => prev.filter(c => c.confirmation_id !== conf.confirmation_id));
                    if (approved && decisionResult?.status === 'started') toast.success(t('chat.browserDownload.started'));
                  } catch (error) {
                    if (!(error instanceof api.ApiError) || (error.status !== 404 && error.status !== 500)) {
                      toast.error(t('chat.browserDownload.failed'));
                    }
                    setBrowserDownloadConfirmations(prev => prev.filter(c => c.confirmation_id !== conf.confirmation_id));
                  } finally {
                    finishConfirmationSubmission(conf.confirmation_id);
                  }
                };
                return (
                  <ConfirmationCard key={conf.confirmation_id} id={conf.confirmation_id} title={t('chat.browserDownload.confirmTitle')} summary={conf.filename} icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent-icon)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M12 3v12" />
                        <path d="m7 10 5 5 5-5" />
                        <path d="M5 21h14" />
                      </svg>}
 actions={<><button
                        className={s.suggestMacroSaveBtn}
                        disabled={submittingConfirmationIds.has(conf.confirmation_id)}
                        onClick={() => submitDownloadDecision(true)}
                      >
                        {t('chat.browserDownload.download')}
                      </button>
<RejectWithComment className={s.suggestMacroDismissBtn} disabled={submittingConfirmationIds.has(conf.confirmation_id)} onReject={comment => submitDownloadDecision(false, comment)} /></>}  ><div className={s.suggestMacroCommands}>
                      <code className={s.suggestMacroCmd}>{conf.filename}</code>
                    </div><div style={{ fontSize: 'calc(12px * var(--appearance-ui-scale, 1))', color: 'var(--text-muted)', padding: 'calc(8px * var(--appearance-density, 1))', background: 'var(--bg-modal-hover)', borderRadius: 'var(--appearance-radius, 6px)', marginTop: '6px' }}>
                      {conf.total_bytes && conf.total_bytes > 0 && (
                        <div>{t('chat.browserDownload.size', { size: conf.total_bytes < 1024 * 1024 ? `${(conf.total_bytes / 1024).toFixed(1)} KB` : `${(conf.total_bytes / (1024 * 1024)).toFixed(1)} MB` })}</div>
                      )}
                      {conf.mime_type && <div>{t('chat.browserDownload.type', { type: conf.mime_type })}</div>}
                      {conf.url && <div style={{ marginTop: '4px', overflowWrap: 'anywhere' }}>{conf.url}</div>}
                    </div></ConfirmationCard>
                );
              }),
...pcCommandConfirmations.map((conf, confIdx) => (
                <ConfirmationCard key={conf.confirmation_id} id={conf.confirmation_id} title={t('chat.confirm.pcCommand')} summary={conf.command} icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent-icon)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="2" y="3" width="20" height="14" rx="2" ry="2" />
                      <line x1="8" y1="21" x2="16" y2="21" />
                      <line x1="12" y1="17" x2="12" y2="21" />
                    </svg>}
 actions={<><button
                      className={s.suggestMacroSaveBtn}
                      disabled={submittingConfirmationIds.has(conf.confirmation_id)}
                      onClick={async () => {
                        if (!beginConfirmationSubmission(conf.confirmation_id)) return;
                        try {
                          await api.apiFetch('/api/v1/pc-commands/approve', {
                            method: 'POST',
                            body: JSON.stringify({ confirmation_id: conf.confirmation_id, approved: true }),
                          });
                          toast.success(t('chat.toasts.commandExecuted'));
                          setPcCommandConfirmations(prev => prev.filter(c => c.confirmation_id !== conf.confirmation_id));
                        } catch {
                          toast.error(t('chat.toasts.commandExecutionFailed'));
                        } finally {
                          finishConfirmationSubmission(conf.confirmation_id);
                        }
                      }}
                    >
                      {t('chat.confirm.allow')}
                    </button>
<RejectWithComment
                      className={s.suggestMacroDismissBtn}
                      disabled={submittingConfirmationIds.has(conf.confirmation_id)}
                      onReject={async (comment) => {
                        if (!beginConfirmationSubmission(conf.confirmation_id)) return;
                        try {
                          await api.apiFetch('/api/v1/pc-commands/approve', {
                            method: 'POST',
                            body: JSON.stringify({ confirmation_id: conf.confirmation_id, approved: false, rejection_comment: comment }),
                          });
                          setPcCommandConfirmations(prev => prev.filter(c => c.confirmation_id !== conf.confirmation_id));
                        } catch {
                          toast.error(t('chat.toasts.commandExecutionFailed'));
                        } finally {
                          finishConfirmationSubmission(conf.confirmation_id);
                        }
                      }}
                    /></>} extraActions={<><button
                      className={s.suggestMacroSaveBtn}
                      disabled={submittingConfirmationIds.has(conf.confirmation_id)}
                      style={{ background: 'var(--bg-modal-hover)', color: 'var(--text-primary)', border: '1px solid var(--border-input)' }}
                      onClick={async () => {
                        if (!beginConfirmationSubmission(conf.confirmation_id)) return;
                        try {
                          // Create auto-approve policy for this exact command
                          const escapedCmd = conf.command.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                          await api.apiFetch('/api/v1/pc-commands/policies', {
                            method: 'POST',
                            body: JSON.stringify({ pattern: `^${escapedCmd}$` }),
                          });
                          // Also approve current command
                          await api.apiFetch('/api/v1/pc-commands/approve', {
                            method: 'POST',
                            body: JSON.stringify({ confirmation_id: conf.confirmation_id, approved: true }),
                          });
                          toast.success(t('chat.toasts.commandAlwaysApproved'));
                          setPcCommandConfirmations(prev => prev.filter(c => c.confirmation_id !== conf.confirmation_id));
                        } catch {
                          toast.error(t('chat.toasts.policySaveFailed'));
                        } finally {
                          finishConfirmationSubmission(conf.confirmation_id);
                        }
                      }}
                    >
                      {t('chat.confirm.alwaysAllow')}
                    </button></>} reviewAction={<><button
                      className={s.suggestMacroSaveBtn}
                      disabled={conf._reviewing || submittingConfirmationIds.has(conf.confirmation_id)}
                      style={{ background: 'var(--bg-modal-hover)', color: 'var(--text-primary)', border: '1px solid var(--border-input)', opacity: conf._reviewing || submittingConfirmationIds.has(conf.confirmation_id) ? 0.6 : 1, minWidth: '80px' }}
                      onClick={async () => {
                        setPcCommandConfirmations(prev => prev.map((c, i) => i === confIdx ? { ...c, _reviewing: true } : c));
                        try {
                          const res = await api.apiFetch<{ verdict: string }>('/api/v1/devops/runbooks/review-commands', {
                            method: 'POST',
                            body: JSON.stringify({ commands: [conf.command] }),
                          });
                          setPcCommandConfirmations(prev => prev.map((c, i) => i === confIdx ? { ...c, _reviewing: false, _verdict: res.verdict } : c));
                        } catch (err) {
                          toast.error(api.getApiErrorMessage(err, t('chat.toasts.commandReviewFailed')));
                          setPcCommandConfirmations(prev => prev.map((c, i) => i === confIdx ? { ...c, _reviewing: false } : c));
                        }
                      }}
                    >
                      {conf._reviewing ? t('chat.confirm.reviewing') : t('chat.confirm.review')}
                    </button></>}><div className={s.suggestMacroCommands}>
                    {conf.description && <p className={s.roomCommandDescription}>{conf.description}</p>}
                    <code className={s.suggestMacroCmd}>{conf.command}</code>
                  </div>{conf.assessment && <CommandAssessment assessment={conf.assessment} />}{conf._verdict && (
                    <div style={{ fontSize: 'calc(12px * var(--appearance-ui-scale, 1))', color: 'var(--text-muted)', padding: 'calc(8px * var(--appearance-density, 1))', background: 'var(--bg-modal-hover)', borderRadius: 'var(--appearance-radius, 6px)', marginTop: '6px' }}><MarkdownRenderer content={conf._verdict} /></div>
                  )}</ConfirmationCard>
              )),
...fileActionConfirmations.map((conf, confIdx) => (
                <ConfirmationCard key={conf.confirmation_id} id={conf.confirmation_id} title={conf.action_type === 'write' ? t('chat.file.writingTitle', { append: conf.mode === 'append' ? t('chat.file.appendMarker') : '' }) : t('chat.file.reading')} icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent-icon)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                      <polyline points="14 2 14 8 20 8"/>
                    </svg>}
 actions={<><button
                      className={s.suggestMacroSaveBtn}
                      onClick={async () => {
                        try {
                          await api.apiFetch('/api/v1/pc-commands/approve', {
                            method: 'POST',
                            body: JSON.stringify({ confirmation_id: conf.confirmation_id, approved: true }),
                          });
                          toast.success(conf.action_type === 'write' ? t('chat.toasts.fileWritten') : t('chat.toasts.fileRead'));
                          setFileActionConfirmations(prev => prev.filter(c => c.confirmation_id !== conf.confirmation_id));
                        } catch {
                          toast.error(t('chat.toasts.commandExecutionFailed'));
                        }
                      }}
                    >
                      {conf.action_type === 'write' ? t('chat.file.write') : t('chat.file.read')}
                    </button>
<RejectWithComment
                      className={s.suggestMacroDismissBtn}
                      onReject={async (comment) => {
                        try {
                          await api.apiFetch('/api/v1/pc-commands/approve', {
                            method: 'POST',
                            body: JSON.stringify({ confirmation_id: conf.confirmation_id, approved: false, rejection_comment: comment }),
                          });
                        } catch (error) { toast.error(t('chat.approvals.failed')); throw error; }
                        setFileActionConfirmations(prev => prev.filter(c => c.confirmation_id !== conf.confirmation_id));
                      }}
                    /></>} extraActions={<>{conf.action_type === 'write' && (
                      <button
                        className={s.suggestMacroSaveBtn}
                        style={{ background: 'var(--bg-modal-hover)', color: 'var(--text-primary)', border: '1px solid var(--border-input)' }}
                        title={t('chat.file.allowFolderSessionHint')}
                        onClick={async () => {
                          try {
                            const selection = await window.electronAPI.grantSessionWriteFolder(conf.file_path);
                            if (selection.canceled || !selection.folder) return;
                            await api.apiFetch('/api/v1/pc-commands/approve', {
                              method: 'POST',
                              body: JSON.stringify({ confirmation_id: conf.confirmation_id, approved: true }),
                            });
                            autoApprovedFileIdsRef.current.add(conf.confirmation_id);
                            toast.success(t('chat.toasts.folderAllowedSession', { folder: selection.folder }));
                            setFileActionConfirmations(prev => prev.filter(c => c.confirmation_id !== conf.confirmation_id));
                          } catch {
                            toast.error(t('chat.toasts.commandExecutionFailed'));
                          }
                        }}
                      >
                        {t('chat.file.allowFolderSession')}
                      </button>
                    )}</>} ><div className={s.suggestMacroCommands}>
                    <code className={s.suggestMacroCmd}>{conf.file_path}</code>
                  </div>{conf.action_type === 'write' && conf.size_bytes !== undefined && (
                    <div style={{ fontSize: 'calc(12px * var(--appearance-ui-scale, 1))', color: 'var(--text-muted)', marginTop: '4px' }}>
                      {t('chat.file.sizeValue', { size: (conf.size_bytes / 1024).toFixed(1) })}
                      {conf.mode === 'append' ? t('chat.file.appendMode') : t('chat.file.overwriteMode')}
                    </div>
                  )}{conf.action_type === 'read' && conf.start_line !== undefined && (
                    <div style={{ fontSize: 'calc(12px * var(--appearance-ui-scale, 1))', color: 'var(--text-muted)', marginTop: '4px' }}>
                      {t('chat.file.lineRange', { start: conf.start_line, end: conf.start_line + (conf.max_lines || 500) - 1 })}
                    </div>
                  )}{conf.content_preview && (
                    <div style={{ fontSize: 'calc(12px * var(--appearance-ui-scale, 1))', color: 'var(--text-muted)', padding: 'calc(8px * var(--appearance-density, 1))', background: 'var(--bg-modal-hover)', borderRadius: 'var(--appearance-radius, 6px)', marginTop: '6px', maxHeight: '200px', overflow: 'auto' }}>
                      <pre style={{ whiteSpace: 'pre-wrap', margin: 0, fontFamily: 'inherit' }}>{conf.content_preview.slice(0, 1500)}</pre>
                    </div>
                  )}</ConfirmationCard>
              )),
...editFileLinesConfirmations.map((conf, confIdx) => (
                <ConfirmationCard key={conf.confirmation_id} id={conf.confirmation_id} title={t('chat.file.editingLines', { start: conf.start_line, end: conf.end_line })} expandable expandLabel={t('chat.approvals.expandDiff')} summary={conf.file_path} icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent-icon)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M12 20h9"/>
                      <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>
                    </svg>}
 actions={<><button
                      className={s.suggestMacroSaveBtn}
                      onClick={async () => {
                        try {
                          await api.apiFetch('/api/v1/pc-commands/approve', {
                            method: 'POST',
                            body: JSON.stringify({ confirmation_id: conf.confirmation_id, approved: true }),
                          });
                          toast.success(t('chat.toasts.linesReplaced'));
                          setEditFileLinesConfirmations(prev => prev.filter(c => c.confirmation_id !== conf.confirmation_id));
                        } catch {
                          toast.error(t('chat.toasts.commandExecutionFailed'));
                        }
                      }}
                    >
                      {t('common.apply')}
                    </button>
<RejectWithComment
                      className={s.suggestMacroDismissBtn}
                      onReject={async (comment) => {
                        try {
                          await api.apiFetch('/api/v1/pc-commands/approve', {
                            method: 'POST',
                            body: JSON.stringify({ confirmation_id: conf.confirmation_id, approved: false, rejection_comment: comment }),
                          });
                        } catch (error) { toast.error(t('chat.approvals.failed')); throw error; }
                        setEditFileLinesConfirmations(prev => prev.filter(c => c.confirmation_id !== conf.confirmation_id));
                      }}
                    /></>} extraActions={<><button
                      className={s.suggestMacroSaveBtn}
                      style={{ background: 'var(--bg-modal-hover)', color: 'var(--text-primary)', border: '1px solid var(--border-input)' }}
                      title={t('chat.file.allowFolderSessionHint')}
                      onClick={async () => {
                        try {
                          const selection = await window.electronAPI.grantSessionWriteFolder(conf.file_path);
                          if (selection.canceled || !selection.folder) return;
                          await api.apiFetch('/api/v1/pc-commands/approve', {
                            method: 'POST',
                            body: JSON.stringify({ confirmation_id: conf.confirmation_id, approved: true }),
                          });
                          autoApprovedFileIdsRef.current.add(conf.confirmation_id);
                          toast.success(t('chat.toasts.folderAllowedSession', { folder: selection.folder }));
                          setEditFileLinesConfirmations(prev => prev.filter(c => c.confirmation_id !== conf.confirmation_id));
                        } catch {
                          toast.error(t('chat.toasts.commandExecutionFailed'));
                        }
                      }}
                    >
                      {t('chat.file.allowFolderSession')}
                    </button></>} ><div className={s.suggestMacroCommands}>
                    <code className={s.suggestMacroCmd}>{conf.file_path}</code>
                  </div><ConfirmationFileDiff
                    oldContent={conf.old_content_preview || ''}
                    newContent={conf.new_content_preview || ''}
                  /></ConfirmationCard>
              )),
...webcamCaptureConfirmations.map((conf, confIdx) => (
                <ConfirmationCard key={conf.confirmation_id} id={conf.confirmation_id} title={t(conf.capture_type === 'screen' ? 'chat.screenCapture.title' : 'chat.webcam.title')} summary={conf.capture_type === 'screen' ? conf.display_id || t('chat.screenCapture.allDisplays') : conf.camera_name} icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent-icon)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <>{conf.capture_type === 'screen' ? <><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></> : <><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></>}</>
                    </svg>}
 actions={<><button
                      className={s.suggestMacroSaveBtn}
                      onClick={async () => {
                        try {
                          await api.apiFetch('/api/v1/pc-commands/approve', {
                            method: 'POST',
                            body: JSON.stringify({ confirmation_id: conf.confirmation_id, approved: true }),
                          });
                          toast.success(t(conf.capture_type === 'screen' ? 'chat.screenCapture.captured' : 'chat.toasts.photoCaptured'));
                          setWebcamCaptureConfirmations(prev => prev.filter(c => c.confirmation_id !== conf.confirmation_id));
                        } catch {
                          toast.error(t('chat.toasts.captureFailed'));
                        }
                      }}
                    >
                      {t('chat.confirm.allow')}
                    </button>
<RejectWithComment
                      className={s.suggestMacroDismissBtn}
                      onReject={async (comment) => {
                        try {
                          await api.apiFetch('/api/v1/pc-commands/approve', {
                            method: 'POST',
                            body: JSON.stringify({ confirmation_id: conf.confirmation_id, approved: false, rejection_comment: comment }),
                          });
                        } catch (error) { toast.error(t('chat.approvals.failed')); throw error; }
                        setWebcamCaptureConfirmations(prev => prev.filter(c => c.confirmation_id !== conf.confirmation_id));
                      }}
                    /></>}  ><div className={s.suggestMacroCommands}>
                    <code className={s.suggestMacroCmd}>{conf.capture_type === 'screen' ? t('chat.screenCapture.displayValue', { display: conf.display_id || t('chat.screenCapture.allDisplays') }) : t('chat.webcam.cameraValue', { camera: conf.camera_name })}</code>
                  </div><div style={{ fontSize: 'calc(12px * var(--appearance-ui-scale, 1))', color: 'var(--text-muted)', marginTop: '4px' }}>
                    {t('chat.webcam.taskValue', { task: conf.purpose })}
                  </div></ConfirmationCard>
              )),
...emailConfirmations.map((conf, confIdx) => (
                <ConfirmationCard key={conf.confirmation_id} id={conf.confirmation_id} title={t('chat.email.title')} summary={conf.subject} icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent-icon)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="2" y="4" width="20" height="16" rx="2" ry="2" />
                      <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
                    </svg>} expandable
 actions={<><button
                      className={s.suggestMacroSaveBtn}
                      onClick={async () => {
                        try {
                          await api.apiFetch('/api/v1/email/approve', {
                            method: 'POST',
                            body: JSON.stringify({ confirmation_id: conf.confirmation_id, approved: true }),
                          });
                          toast.success(t('chat.toasts.emailSent'));
                          setEmailConfirmations(prev => prev.filter(c => c.confirmation_id !== conf.confirmation_id));
                        } catch {
                          toast.error(t('chat.toasts.emailSendFailed'));
                        }
                      }}
                    >
                      {t('common.send')}
                    </button>
<RejectWithComment
                      className={s.suggestMacroDismissBtn}
                      onReject={async (comment) => {
                        try {
                          await api.apiFetch('/api/v1/email/approve', {
                            method: 'POST',
                            body: JSON.stringify({ confirmation_id: conf.confirmation_id, approved: false, rejection_comment: comment }),
                          });
                        } catch (error) { toast.error(t('chat.approvals.failed')); throw error; }
                        setEmailConfirmations(prev => prev.filter(c => c.confirmation_id !== conf.confirmation_id));
                      }}
                    /></>}  >{conf.from && (
                    <div style={{ fontSize: 'calc(11px * var(--appearance-ui-scale, 1))', color: 'var(--text-muted)', marginBottom: '2px' }}>
                      {t('chat.email.from')} <span style={{ color: 'var(--text-primary)' }}>{conf.from}</span>
                    </div>
                  )}<div style={{ fontSize: 'calc(11px * var(--appearance-ui-scale, 1))', color: 'var(--text-muted)', marginBottom: '2px' }}>
                    {t('chat.email.to')} <span style={{ color: 'var(--text-primary)' }}>{conf.to}</span>
                  </div><div style={{ fontSize: 'calc(11px * var(--appearance-ui-scale, 1))', color: 'var(--text-muted)', marginBottom: '6px' }}>
                    {t('chat.email.subject')} <span style={{ color: 'var(--text-primary)' }}>{conf.subject}</span>
                  </div>{conf.attachments.length > 0 && (
                    <div style={{ marginBottom: '8px' }}>
                      <div style={{ fontSize: 'calc(11px * var(--appearance-ui-scale, 1))', color: 'var(--text-muted)', marginBottom: '4px' }}>
                        {t('chat.email.attachments')}
                      </div>
                      {conf.attachments.map(attachment => (
                        <button
                          key={attachment.url}
                          type="button"
                          title={t('chat.attachmentPreview.open')}
                          onClick={() => handleOpenEmailAttachment(attachment)}
                          style={{
                            display: 'flex',
                            width: '100%',
                            justifyContent: 'space-between',
                            gap: 'calc(8px * var(--appearance-density, 1))',
                            padding: 'calc(6px * var(--appearance-density, 1)) calc(8px * var(--appearance-density, 1))',
                            marginBottom: '4px',
                            border: '1px solid var(--border-color)',
                            borderRadius: 'var(--appearance-radius, 6px)',
                            background: 'var(--bg-modal-hover)',
                            color: 'var(--text-primary)',
                            cursor: 'pointer',
                            textAlign: 'left',
                          }}
                        >
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{attachment.name}</span>
                          <span style={{ flexShrink: 0, color: 'var(--text-muted)' }}>
                            {attachment.size_bytes >= 1024 * 1024
                              ? `${(attachment.size_bytes / (1024 * 1024)).toFixed(1)} MB`
                              : `${Math.max(1, Math.ceil(attachment.size_bytes / 1024))} KB`}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}<ConfirmationEmailBody body={conf.body} /></ConfirmationCard>
              )),
...pendingCredsUpdates.map((upd, updIdx) => (
                <ConfirmationCard key={upd.confirmation_id || 'credentials-' + upd.server_id} id={upd.confirmation_id || 'credentials-' + upd.server_id} title={t('chat.credentials.title')} summary={upd.server_name} icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent-icon)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                    </svg>}
 actions={<><button
                      className={s.suggestMacroSaveBtn}
                      onClick={async () => {
                        try {
                          if (upd.confirmation_id) {
                            await api.apiFetch('/api/v1/devops/approve', {
                              method: 'POST',
                              body: JSON.stringify({ confirmation_id: upd.confirmation_id, approved: true }),
                            });
                          } else {
                            const body: Record<string, unknown> = {
                              username: upd.new_username,
                              use_ssh_key_for_login: upd.use_ssh_key,
                            };
                            if (upd.remove_password) body.password = '';
                            await api.apiFetch(`/api/v1/devops/servers/${upd.server_id}`, {
                              method: 'PUT',
                              body: JSON.stringify(body),
                            });
                          }
                          toast.success(`Учётные данные для "${upd.server_name}" обновлены`);
                          setPendingCredsUpdates(prev => prev.filter(c => (c.confirmation_id || 'credentials-' + c.server_id) !== (upd.confirmation_id || 'credentials-' + upd.server_id)));
                        } catch (err: any) {
                          toast.error(err?.body?.error || t('chat.toasts.credentialsUpdateFailed'));
                        }
                      }}
                    >
                      {t('common.apply')}
                    </button>
<RejectWithComment
                      className={s.suggestMacroDismissBtn}
                      onReject={async (comment) => {
                        if (upd.confirmation_id) {
                          try {
                            await api.apiFetch('/api/v1/devops/approve', {
                              method: 'POST',
                              body: JSON.stringify({ confirmation_id: upd.confirmation_id, approved: false, rejection_comment: comment }),
                            });
                          } catch (error) { toast.error(t('chat.approvals.failed')); throw error; }
                        }
                        setPendingCredsUpdates(prev => prev.filter(c => (c.confirmation_id || 'credentials-' + c.server_id) !== (upd.confirmation_id || 'credentials-' + upd.server_id)));
                      }}
                    /></>}  ><div className={s.suggestMacroName}>{upd.server_name}</div><div style={{ fontSize: 'calc(12px * var(--appearance-ui-scale, 1))', color: 'var(--text-body)', marginTop: '6px', lineHeight: '1.5' }}>
                    <div>{upd.reason}</div>
                    <div style={{ marginTop: '6px', display: 'flex', flexDirection: 'column', gap: 'calc(4px * var(--appearance-density, 1))' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 'calc(6px * var(--appearance-density, 1))' }}>
                        <span style={{ fontSize: 'calc(11px * var(--appearance-ui-scale, 1))', color: 'var(--text-muted)' }}>{t('chat.credentials.user')}</span>
                        <code style={{ fontSize: 'calc(11px * var(--appearance-ui-scale, 1))', color: 'var(--danger, #e53935)', textDecoration: 'line-through' }}>{upd.current_username}</code>
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinecap="round"><line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" /></svg>
                        <code style={{ fontSize: 'calc(11px * var(--appearance-ui-scale, 1))', color: 'var(--accent)' }}>{upd.new_username}</code>
                      </div>
                      {upd.use_ssh_key && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 'calc(6px * var(--appearance-density, 1))' }}>
                          <span style={{ fontSize: 'calc(11px * var(--appearance-ui-scale, 1))', color: 'var(--text-muted)' }}>{t('chat.credentials.authentication')}</span>
                          <span style={{ fontSize: 'calc(11px * var(--appearance-ui-scale, 1))', color: 'var(--accent)' }}>{t('chat.credentials.sshKey')}</span>
                        </div>
                      )}
                      {upd.remove_password && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 'calc(6px * var(--appearance-density, 1))' }}>
                          <span style={{ fontSize: 'calc(11px * var(--appearance-ui-scale, 1))', color: 'var(--text-muted)' }}>{t('chat.credentials.password')}</span>
                          <span style={{ fontSize: 'calc(11px * var(--appearance-ui-scale, 1))', color: 'var(--danger, #e53935)' }}>{t('chat.credentials.willBeRemoved')}</span>
                        </div>
                      )}
                    </div>
                  </div></ConfirmationCard>
              ))
];
  const pendingConfirmationIds = confirmationCards.map(confirmationCardId).join('\n');
  useEffect(() => {
    if (confirmationComposer.comment && !pendingConfirmationIds.split('\n').includes(confirmationComposer.comment.id)) confirmationComposer.cancel();
  }, [pendingConfirmationIds, confirmationComposer.comment?.id, confirmationComposer.busy]);

  const shellReturnButton = appearanceShell ? (
    <button type="button" className={s.roomTrigger} onClick={returnToAppearanceShell}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="m12 19-7-7 7-7M5 12h14" />
      </svg>
      {t('appearance.shellReturn')}
    </button>
  ) : null;
  const menuChat = contextMenuChatId === null ? undefined : chats.find(chat => chat.id === contextMenuChatId);
  const chatSidebar = (
      <motion.aside key="chat-list"
        id={tabsEnabled ? 'chat-library' : undefined}
        data-chat-library={tabsEnabled ? libraryOpen : undefined}
        ref={chatSidebarRef}
        onKeyDown={event => {
          if (event.key !== 'Escape' || !tabsEnabled || !libraryOpen || event.defaultPrevented) return;
          event.stopPropagation();
          closeChatLibrary();
        }}
        data-chat-list
        className={`${s.sidebar} ${sidebarCollapsed ? s.sidebarCollapsed : ''}`}
        initial={false}
        animate={{ width: sidebarCollapsed ? 65 : sidebarWidth }}
        transition={{ duration: 0.2, ease: 'easeInOut' }}
      >
        {tabsEnabled && shellReturnButton && (
          <div className={s.shellNavigation}>{shellReturnButton}</div>
        )}
        <div className={s.sidebarHeader}>
          <button className={s.burgerBtn} onClick={() => tabsEnabled ? closeChatLibrary() : setSidebarCollapsed(!sidebarCollapsed)} title={tabsEnabled ? t('common.close') : sidebarCollapsed ? t('chat.sidebar.expand') : t('chat.sidebar.collapse')} aria-label={tabsEnabled ? t('common.close') : undefined}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d={tabsEnabled ? 'm6 6 12 12M18 6 6 18' : 'M3 6h18M3 12h18M3 18h18'} />
            </svg>
          </button>
          <motion.div
            className={s.sidebarTitleGroup}
            animate={{ opacity: sidebarCollapsed ? 0 : 1 }}
            transition={{ duration: 0.15 }}
            style={{ pointerEvents: sidebarCollapsed ? 'none' : 'auto' }}
          >
            <span className={s.sidebarTitle}>{t('chat.sidebar.chats')}</span>
            <button
              className={`${s.sidebarActionBtn} ${demoFiltersOpen ? s.sidebarActionBtnActive : ''}`}
              onClick={() => {
                setDemoFiltersOpen((value) => !value);
                setDemoFolderCreatorOpen(false);
              }}
              title={t('chat.sidebar.filters.title')}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M4 5h16l-6.2 7.1v5.1l-3.6 1.8v-6.9L4 5z" />
              </svg>
            </button>
          </motion.div>
          <motion.div
            className={s.sidebarHeaderActions}
            animate={{ opacity: sidebarCollapsed ? 0 : 1 }}
            transition={{ duration: 0.15 }}
            style={{ pointerEvents: sidebarCollapsed ? 'none' : 'auto' }}
          >
            <button
              className={`${s.newChatBtn} ${demoFolderCreatorOpen ? s.newChatBtnActive : ''}`}
              onClick={() => {
                setDemoFolderCreatorOpen((value) => {
                  const next = !value;
                  if (next) setDemoFolderName(t('chat.sidebar.folders.new'));
                  return next;
                });
                setDemoFiltersOpen(false);
              }}
              title={t('chat.sidebar.folders.new')}
            >
              <FolderAddIcon />
            </button>

          </motion.div>
        </div>

        <button type="button" className={s.sidebarNewChat} onClick={() => void handleCreateChat()} title={t('chat.sidebar.newChat')}>
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <line x1="7" y1="1" x2="7" y2="13" />
            <line x1="1" y1="7" x2="13" y2="7" />
          </svg>
          <span>{t('chat.sidebar.newChat')}</span>
        </button>

        {/* Search input */}
        <motion.div
          className={s.searchContainer}
          animate={{ opacity: sidebarCollapsed ? 0 : 1 }}
          transition={{ duration: 0.15 }}
          style={{ pointerEvents: sidebarCollapsed ? 'none' : 'auto' }}
        >
          <svg className={s.searchIcon} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="11" cy="11" r="8" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          <input
            ref={librarySearch}
            className={s.searchInput}
            type="text"
            placeholder={t('chat.sidebar.searchPlaceholder')}
            value={searchQuery}
            onChange={(e) => handleSearchChange(e.target.value)}
          />
          {searchQuery && (
            <button className={s.searchClearBtn} onClick={handleSearchClear}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          )}
        </motion.div>

        <AnimatePresence initial={false}>
          {demoFiltersOpen && !sidebarCollapsed && (
            <motion.div
              className={s.demoFilterPanel}
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.16 }}
            >
              <div className={s.demoFilterGrid}>
                <label className={s.demoFilterField}>
                  <span>{t('chat.sidebar.filters.prompt')}</span>
                  <Select
                    value={demoPromptFilter}
                    onChange={setDemoPromptFilter}
                    options={[
                      { value: 'all', label: t('chat.sidebar.filters.all') },
                      ...chatFilterOptions.prompts.map((prompt) => ({
                        value: `${prompt.id}`,
                        label: chatFilterOptions.prompts.some((other) => other.id !== prompt.id && other.name === prompt.name)
                          ? `${prompt.name} · #${prompt.id}`
                          : prompt.name,
                      })),
                    ]}
                  />
                </label>
                <label className={s.demoFilterField}>
                  <span>{t('chat.sidebar.filters.model')}</span>
                  <Select
                    value={demoModelFilter}
                    onChange={setDemoModelFilter}
                    options={[
                      { value: 'all', label: t('chat.sidebar.filters.all') },
                      ...chatFilterOptions.models.map((model) => ({ value: model, label: model })),
                    ]}
                  />
                </label>
              </div>
              <div className={s.demoFilterChips}>
                <button
                  className={demoFilesFilter ? s.demoFilterChipActive : ''}
                  onClick={() => setDemoFilesFilter((value) => !value)}
                >
                  {t('chat.sidebar.filters.withFiles')}
                </button>
                <button
                  className={demoImagesFilter ? s.demoFilterChipActive : ''}
                  onClick={() => setDemoImagesFilter((value) => !value)}
                >
                  {t('chat.sidebar.filters.withImages')}
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence initial={false}>
          {demoFolderCreatorOpen && !sidebarCollapsed && (
            <motion.div
              className={s.demoFolderCreator}
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.16 }}
            >
              <FolderIcon />
              <input value={demoFolderName} onChange={(event) => setDemoFolderName(event.target.value)} autoFocus />
              <button
                title={t('chat.sidebar.folders.create')}
                disabled={libraryBusy}
                onClick={async () => {
                  if (await createSidebarFolder(demoFolderName)) {
                    setDemoFolderName(t('chat.sidebar.folders.new')); setDemoFolderCreatorOpen(false);
                  }
                }}
              >
                ✓
              </button>
              <button title={t('chat.sidebar.folders.cancel')} onClick={() => setDemoFolderCreatorOpen(false)}>×</button>
            </motion.div>
          )}
        </AnimatePresence>

        <motion.div
          ref={sidebarScrollRef}
          className={s.sidebarContentBody}
          animate={{ opacity: sidebarCollapsed ? 0 : 1 }}
          transition={{ duration: 0.15 }}
          style={{ pointerEvents: sidebarCollapsed ? 'none' : 'auto' }}
        >
          <VirtualRowsContext.Provider value={sidebarViewport}>
          {searchQuery.trim().length >= 3 ? (
            <div className={s.chatList}>
              {searchLoading && (
                <div className={s.emptyChats}>{t('chat.sidebar.searching')}</div>
              )}
              {!searchLoading && searchResults.length === 0 && (
                <div className={s.emptyChats}>{t('chat.sidebar.nothingFound')}</div>
              )}
              {!searchLoading && searchResults.map((result) => (
                <VirtualRow key={`${result.chat_id}-${result.message_id}`} id={`search-${result.chat_id}-${result.message_id}`}
                  revision={result}>
                {() => <div
                  className={`${s.chatItem} ${result.chat_id === viewChatId ? s.chatItemActive : ''}`}
                  onClick={() => {
                    setChats(prev => prev.some(chat => chat.id === result.chat_id)
                      ? prev
                      : [{ id: result.chat_id, title: result.chat_title, created_at: result.created_at, folder_id: result.folder_id ?? null }, ...prev]);
                    pendingMessageJumpRef.current = {
                      chatId: result.chat_id,
                      messageId: result.message_id,
                      query: searchQuery.trim(),
                    };
                    setHighlightedMessageId(null);
                    if (result.chat_id === viewChatId) {
                      if (libraryOpen) closeChatLibrary();
                      void loadMessages(result.chat_id);
                    } else void selectChat(result.chat_id);
                    handleSearchClear();
                  }}
                >
                  <div className={s.chatItemRow}>
                    <div className={s.chatItemTitle}>{result.chat_title}</div>
                  </div>
                  <div className={s.searchSnippet}>{renderSnippet(result.snippet)}</div>
                </div>}
                </VirtualRow>
              ))}
            </div>
          ) : (
          <DndContext
            collisionDetection={chatFolderCollisionDetection}
            onDragStart={handleDemoChatDragStart}
            onDragCancel={() => {
              setDemoDraggingChatId(null);
              setDemoDraggingChatSize(null);
            }}
            onDragEnd={handleDemoChatDragEnd}
          >
          <div className={s.chatList}>
            {demoFolders.map((folder) => {
              const expanded = demoExpandedFolders[folder.id] !== false;
              return (
                <DemoDroppableFolder folderId={folder.id} key={folder.id}>
                <div className={s.demoFolder}>
                  <div className={s.demoFolderHeader} onClick={() => toggleDemoFolder(folder.id)}>
                    <svg className={`${s.demoFolderChevron} ${expanded ? s.demoFolderChevronExpanded : ''}`} width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="9 18 15 12 9 6" />
                    </svg>
                    <FolderIcon />
                    {demoRenamingFolderId === folder.id ? (
                      <input
                        className={s.demoFolderRenameInput}
                        value={demoRenamingFolderName}
                        onChange={(event) => setDemoRenamingFolderName(event.target.value)}
                        onClick={(event) => event.stopPropagation()}
                        onBlur={finishDemoFolderRename}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') finishDemoFolderRename();
                          if (event.key === 'Escape') {
                            setDemoRenamingFolderId(null);
                            setDemoRenamingFolderName('');
                          }
                        }}
                        autoFocus
                      />
                    ) : <span className={s.demoFolderName}>{folder.name}</span>}
                    <span className={s.demoFolderCount}>{folder.chat_count}</span>
                    <div className={s.demoFolderActions}>
                      <button
                        className={s.kebabBtn}
                        onClick={(event) => toggleDemoFolderMenu(event, folder.id)}
                        title={t('chat.sidebar.folders.actions')}
                      >
                        <svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor">
                          <circle cx="8" cy="3" r="1.5" />
                          <circle cx="8" cy="8" r="1.5" />
                          <circle cx="8" cy="13" r="1.5" />
                        </svg>
                      </button>
                      <AnimatePresence>{demoFolderMenuId === folder.id && (
                        <PopoverSurface
                          className={s.contextMenu}
                          style={{ top: demoFolderMenuPos.y, left: demoFolderMenuPos.x }}
                          onClick={(event) => event.stopPropagation()}
                        >
                          <button disabled={libraryBusy} className={s.contextMenuItem} onClick={() => startDemoFolderRename(folder.id, folder.name)}>{t('chat.sidebar.folders.rename')}</button>
                          <button disabled={libraryBusy} className={`${s.contextMenuItem} ${s.contextMenuItemDanger}`} onClick={() => deleteDemoFolder(folder.id)}>{t('chat.sidebar.folders.delete')}</button>
                        </PopoverSurface>
                      )}</AnimatePresence>
                    </div>
                  </div>
                  <AnimatePresence initial={false}>
                    {expanded && (
                      <motion.div
                        className={s.demoFolderChats}
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.15 }}
                      >
                        {folder.chats.map((chat) => renderSidebarChat(chat, true))}
                        {folder.chats.length === 0 && folder.chat_count === 0 && <div className={s.demoEmptyFolder}>{t('chat.sidebar.folders.dropChat')}</div>}
                        {sectionPaging[`folder:${folder.id}`]?.loading && <div className={s.emptyChats}>{t('common.loading')}</div>}
                        <ChatSectionSentinel
                          disabled={!sectionPaging[`folder:${folder.id}`]?.hasMore || Boolean(sectionPaging[`folder:${folder.id}`]?.loading)}
                          onVisible={() => void loadChatSection(folder.id)}
                        />
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
                </DemoDroppableFolder>
              );
            })}
            <DemoDroppableFolder folderId="unfiled">
              <div className={s.demoUnfiledDropZone}>
              {unfiledDateGroups.map(group => (
                <React.Fragment key={group.key}>
                  <div className={s.chatDateHeading}><span>{group.month
                    ? group.month.toLocaleDateString(locale, { month: 'long', ...(group.month.getFullYear() !== chatGroupingNow.getFullYear() ? { year: 'numeric' as const } : {}) })
                    : t(`chat.sidebar.dateGroups.${group.key}`)}</span>
                    {dateGroupCounts && <span>{dateGroupCounts[group.key] ?? 0}</span>}
                  </div>
                  {group.chats.map(chat => renderSidebarChat(chat))}
                </React.Fragment>
              ))}
              {demoUnfiledChats.length === 0 && unfiledChatCount === 0 && <div className={s.demoEmptyUnfiled}>{t('chat.sidebar.folders.dropChat')}</div>}
              {sectionPaging.unfiled?.loading && <div className={s.emptyChats}>{t('common.loading')}</div>}
              <ChatSectionSentinel
                disabled={!sectionPaging.unfiled?.hasMore || Boolean(sectionPaging.unfiled?.loading)}
                onVisible={() => void loadChatSection(null)}
              />
              </div>
            </DemoDroppableFolder>
            {loadingChats && chats.length === 0 && (
              <div className={s.emptyChats}>{t('common.loading')}</div>
            )}
            {!loadingChats && chatFolders.reduce((total, folder) => total + folder.chat_count, unfiledChatCount) === 0 && (
              <div className={s.emptyChats}>{loadingChats ? t('common.loading') : t('chat.sidebar.noChats')}</div>
            )}
          </div>
          <DragOverlay zIndex={10001} dropAnimation={{ duration: 150, easing: 'ease-out' }}>
            {demoDraggingChat && (
              <div
                className={`${s.chatItem} ${demoDraggingChat.folder_id !== null ? s.chatItemNested : ''} ${demoDraggingChat.id === viewChatId ? s.chatItemActive : ''} ${s.demoChatDragOverlay}`}
                style={demoDraggingChatSize || undefined}
              >
                <div className={s.chatItemRow}>
                  <div className={s.chatItemTitle}>
                    {demoDraggingChat.title || t('chat.sidebar.newChat')}
                  </div>
                  {getUnread(demoDraggingChat.id) > 0 && (
                    <span className={s.unreadBadge}>{getUnread(demoDraggingChat.id)}</span>
                  )}
                  <div className={s.chatItemControls} aria-hidden="true">
                    <div className={s.kebabBtn}>
                      <svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor">
                        <circle cx="8" cy="3" r="1.5" />
                        <circle cx="8" cy="8" r="1.5" />
                        <circle cx="8" cy="13" r="1.5" />
                      </svg>
                    </div>
                    <div className={s.chatDragHandle}>
                      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M8 1.5v13M1.5 8h13" />
                        <polyline points="5.7 3.8 8 1.5 10.3 3.8" />
                        <polyline points="5.7 12.2 8 14.5 10.3 12.2" />
                        <polyline points="3.8 5.7 1.5 8 3.8 10.3" />
                        <polyline points="12.2 5.7 14.5 8 12.2 10.3" />
                      </svg>
                    </div>
                  </div>
                </div>
                <div className={s.chatItemTime}>{formatTime(demoDraggingChat.created_at)}</div>
              </div>
            )}
          </DragOverlay>
          </DndContext>
          )}
          </VirtualRowsContext.Provider>
        </motion.div>

        {/* Keep the menu outside panels that clip fixed descendants (e.g. backdrop-filter). */}
        {createPortal(<AnimatePresence>{contextMenuChatId !== null && !sidebarCollapsed && (!tabsEnabled || libraryOpen) && (
          <PopoverSurface
            key={contextMenuChatId}
            className={`${s.contextMenu} ${s.chatActionsMenu}`}
            style={{ '--menu-x': `${contextMenuPos.x}px`, '--menu-y': `${contextMenuPos.y}px` } as React.CSSProperties}
            onClick={(e) => e.stopPropagation()}
          >
            <button disabled={libraryBusy} className={s.contextMenuItem} onClick={() => handleStartRename(contextMenuChatId)}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
              </svg>
              {t('chat.sidebar.rename')}
            </button>
            <button disabled={libraryBusy} className={s.contextMenuItem} onClick={() => handleExportChat(contextMenuChatId)}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
              {t('chat.sidebar.downloadDocx')}
            </button>
            <div className={s.demoMoveMenuGroup}>
              <button
                disabled={libraryBusy}
                className={s.contextMenuItem}
                aria-expanded={demoMoveMenuOpen}
                onClick={() => setDemoMoveMenuOpen((value) => !value)}
              >
                <FolderIcon size={14} />
                <span>{t('chat.sidebar.folders.moveTo')}</span>
                <svg className={`${s.demoMoveMenuChevron} ${demoMoveMenuOpen ? s.demoMoveMenuChevronOpen : ''}`} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="9 18 15 12 9 6" />
                </svg>
              </button>
              <AnimatedCollapse open={demoMoveMenuOpen}>
                <div className={s.demoMoveMenuOptions}>
                  {demoFolders.map((folder) => (
                    <button
                      disabled={libraryBusy}
                      key={folder.id}
                      title={folder.name}
                      className={menuChat?.folder_id === folder.id ? s.demoMoveMenuOptionActive : ''}
                      onClick={() => void moveDemoChat(contextMenuChatId, folder.id)}
                    >
                      <span>{folder.name}</span>
                      {menuChat?.folder_id === folder.id && <span>✓</span>}
                    </button>
                  ))}
                  <button
                    disabled={libraryBusy}
                    className={menuChat?.folder_id == null ? s.demoMoveMenuOptionActive : ''}
                    onClick={() => void moveDemoChat(contextMenuChatId, null)}
                  >
                    <span>{t('chat.sidebar.folders.unfiled')}</span>
                    {menuChat?.folder_id == null && <span>✓</span>}
                  </button>
                </div>
              </AnimatedCollapse>
            </div>
            <button disabled={libraryBusy} className={s.contextMenuItem} onClick={() => handleToggleBotHidden(contextMenuChatId)}>
              {menuChat?.bot_hidden ? (
                <>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                    <circle cx="12" cy="12" r="3" />
                  </svg>
                  {t('chat.sidebar.showInBot')}
                </>
              ) : (
                <>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                    <line x1="1" y1="1" x2="23" y2="23" />
                  </svg>
                  {t('chat.sidebar.hideFromBot')}
                </>
              )}
            </button>
            {menuChat?.is_owner === false ? (
              <button disabled={libraryBusy} className={`${s.contextMenuItem} ${s.contextMenuItemDanger}`} onClick={() => void handleLeaveRoomFromSidebar(contextMenuChatId)}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                  <polyline points="16 17 21 12 16 7" />
                  <path d="M21 12H9" />
                </svg>
                {t('chat.room.leaveRoom')}
              </button>
            ) : (
              <button disabled={libraryBusy} className={`${s.contextMenuItem} ${s.contextMenuItemDanger}`} onClick={() => handleStartDelete(contextMenuChatId)}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="3 6 5 6 21 6" />
                  <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                </svg>
                {t('common.delete')}
              </button>
            )}
          </PopoverSurface>
        )}</AnimatePresence>, document.body)}

        <div className={s.sidebarFooter}>
          <button type="button" className={s.userInfo} onClick={() => setShowSettings(true)} title={t('settings.title')} aria-label={t('settings.title')}>
            <span className={s.avatar}>
              {(user?.name || user?.username || 'U')[0].toUpperCase()}
            </span>
            <motion.span
              className={s.userName}
              animate={{ opacity: sidebarCollapsed ? 0 : 1 }}
              transition={{ duration: 0.15 }}
            >
              {user?.name || user?.username || t('common.user')}
            </motion.span>
            <motion.svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="var(--text-muted)"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              animate={{ opacity: sidebarCollapsed ? 0 : 0.6 }}
              transition={{ duration: 0.15 }}
              className={s.gearIcon}
            >
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </motion.svg>
          </button>
          <motion.div
            className={s.footerBtns}
            animate={{ opacity: sidebarCollapsed ? 0 : 1 }}
            transition={{ duration: 0.15 }}
            style={{ pointerEvents: sidebarCollapsed ? 'none' : 'auto' }}
          >
            <button
              className={s.iconBtn} tabIndex={sidebarCollapsed ? -1 : 0}
              onClick={toggleNotifications}
              title={t(notificationsEnabled ? 'chat.sidebar.notificationsOn' : 'chat.sidebar.notificationsOff')}
              aria-pressed={notificationsEnabled}
            >
              {notificationsEnabled ? (
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--accent-icon)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
                  <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                </svg>
              ) : (
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--accent-icon)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                  <path d="M18.63 18H3c0-2 3-2 3-9a6 6 0 0 1 .38-2.1" />
                  <path d="M9.18 3.28A6 6 0 0 1 18 8c0 2.43.36 4.02.86 5.1" />
                  <path d="m2 2 20 20" />
                </svg>
              )}
            </button>
            <button className={s.iconBtn} tabIndex={sidebarCollapsed ? -1 : 0} onClick={handleLogout} title={t('chat.sidebar.logout')}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--accent-icon)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                <polyline points="16 17 21 12 16 7" />
                <line x1="21" y1="12" x2="9" y2="12" />
              </svg>
            </button>
          </motion.div>
        </div>
      </motion.aside>
  );

  const toolsTrigger = layout.tools === 'header'
    ? <ToolsHeaderButton className={s.chatFindTrigger} onOpen={() => setRoomOpen(false)} />
    : null;

  const nativeConfirmationRequired = confirmationBridge.cards.some(card => !card.customizable
    && confirmationCards.some(item => confirmationCardId(item) === card.id));
  const customConfirmationRendering = Boolean(appearanceShell && shellOpen && shellHandlesConfirmations && !nativeConfirmationRequired);
  const conversation = (
      <main key="conversation" className={s.main} ref={chatMainRef}>
        {appearanceShell && (
          <div className={s.shellNavigation}>
            {shellReturnButton}
          </div>
        )}
        {(tabsEnabled || layout.tools === 'toolbar') && (
          <ChatWorkspaceBar>
            {tabsEnabled && (
              <ChatWorkspaceTabs tabs={workspace.tabs} activeId={viewChatId}
                libraryOpen={libraryOpen} libraryTrigger={libraryTrigger}
                onToggleLibrary={() => setLibraryOpen(open => !open)}
                onSelect={id => void selectChat(id)} onClose={closeWorkspaceTab}
                onPin={workspace.togglePin} />
            )}
            {layout.tools === 'toolbar' && (
              <ToolsToolbar favorites={workspace.tools} onFavorite={workspace.setFavorite}
                activeChatId={viewChatId} onOpen={() => setRoomOpen(false)} />
            )}
          </ChatWorkspaceBar>
        )}
        {layoutPreview && (
          <ChatLayoutPreviewBar key={layoutPreview.proposalId ?? layoutPreview.profile.id} profile={layoutPreview.profile}
            layouts={layouts} fromSettings={!layoutPreview.proposalId}
            onClose={() => {
              if (!layoutPreview.proposalId) {
                setLayoutEditorDraft(layoutPreview.profile);
                setShowSettings(true);
              }
              setLayoutPreview(undefined);
            }}
            onApply={() => {
              if (layoutPreview.proposalId) resolveLayoutProposal(layoutPreview.proposalId);
              else setLayoutPreview(undefined);
            }}
          />
        )}
        {!viewChatId ? (
          <div className={s.emptyState}>
            {toolsTrigger && <div className={s.emptyToolsTrigger}>{toolsTrigger}</div>}
            <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="var(--accent-icon-placeholder)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
            </svg>
            <p className={s.emptyStateText}>{t('chat.empty.selectOrCreate')}</p>
          </div>
        ) : (
          <>
            <AnimatePresence>
              {chatFindOpen && (
                <motion.div
                  className={s.chatFindBar} data-native-overlay
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.12 }}
                >
                  <input
                    ref={chatFindInputRef}
                    className={s.chatFindInput}
                    value={chatFindQuery}
                    onChange={event => setChatFindQuery(event.target.value)}
                    onKeyDown={event => {
                      if (event.key !== 'Enter') return;
                      event.preventDefault();
                      navigateChatFind(event.shiftKey ? -1 : 1);
                    }}
                    placeholder={t('chat.find.placeholder')}
                    aria-label={t('chat.find.placeholder')}
                    autoFocus
                  />
                  <span className={s.chatFindCount} aria-live="polite">
                    {chatFindLoading
                      ? '…'
                      : chatFindQuery.trim()
                        ? `${chatFindIndex >= 0 ? chatFindIndex + 1 : 0} / ${chatFindResults.length}`
                        : ''}
                  </span>
                  <button
                    type="button"
                    className={s.chatFindButton}
                    onClick={() => navigateChatFind(-1)}
                    disabled={!chatFindResults.length}
                    title={t('chat.find.previous')}
                    aria-label={t('chat.find.previous')}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="18 15 12 9 6 15" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className={s.chatFindButton}
                    onClick={() => navigateChatFind(1)}
                    disabled={!chatFindResults.length}
                    title={t('chat.find.next')}
                    aria-label={t('chat.find.next')}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="6 9 12 15 18 9" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className={s.chatFindButton}
                    onClick={closeChatFind}
                    title={t('chat.find.close')}
                    aria-label={t('chat.find.close')}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <line x1="18" y1="6" x2="6" y2="18" />
                      <line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
            <div className={`${s.chatTopBar} ${compactTopBar ? s.chatTopBarCompact : ''}`}>
                <div className={s.headerIdentity}><h1 key={viewChatId} className={s.chatTitle} title={viewChatTitle}>{viewChatTitle || t('chat.sidebar.chats')}</h1><div className={s.headerWidgetSpace} data-widget-dock="top"/></div>
              <ModelSettingsPopover key={viewChatId} className={s.modelSettings}
                label={modelsCatalog.find(model => model.id === preferredModel)?.name || t('chat.reasoning.auto')}>
              <div className={s.modelControls}>
              <div className={s.modelSelector}>
                {modelsCatalog.length > 0 && (
                  <>
                    <label className={s.modelLabel}>{t('chat.model.label')}</label>
                    <div className={s.modelSelectWrap}>
                      <Select inline maxVisibleItems={5}
                        options={[
                          { value: '', label: t('chat.reasoning.auto'), hint: t('chat.model.automatic'), badge: (user?.plan === 'pro' ? autoSupportsVision.pro : autoSupportsVision.lite) ? { text: 'Vision', color: 'success' as const } : undefined },
                          ...modelsCatalog.map(m => {
                            const tps = (m.avg_tokens_per_second ?? 0) > 0 ? m.avg_tokens_per_second! : 0;
                            // Token display on -> exact t/s; off -> discrete scale, no numbers.
                            // Scale thresholds: <20 t/s = slow, <60 = average, >=60 = fast.
                            const speedTier = tps > 0 ? (tps >= 60 ? 3 : tps >= 20 ? 2 : 1) as 1 | 2 | 3 : undefined;
                            return {
                              value: m.id,
                              label: m.name,
                              hint: m.description || undefined,
                              badge: m.is_free
                                ? { text: t('chat.model.freeBadge'), color: 'info' as const }
                                : m.supports_vision
                                  ? { text: 'Vision', color: 'success' as const }
                                  : undefined,
                              meta: {
                                intel: m.intel_tier ?? undefined,
                                speedTps: showTokens && tps > 0 ? tps : undefined,
                                speed: !showTokens ? speedTier : undefined,
                                price: m.price_tier ?? undefined,
                              },
                            };
                          }),
                        ]}
                        value={preferredModel || ''}
                        disabled={modelsLoading || modelBusy}
                        onChange={val => { void selectPreferredModel(val || null); }}
                        placeholder={t('chat.reasoning.auto')}
                      />
                    </div>
                  </>
                )}
              </div>
                <AnimatedCollapse open={availableLevels.length > 1}>
                  <div className={s.reasoningControl}>
                    <Slider
                      mode="discrete"
                      label={t('chat.reasoning.label')}
                      values={availableLevels}
                      labels={LEVEL_LABELS}
                      value={reasoningLevel}
                      onChange={(v) => setReasoningLevel(v as api.ReasoningLevel | null)}
                      disabled={modelsLoading || modelBusy}
                      onCommit={() => { void selectReasoningLevel(reasoningLevel); }}
                    />
                  </div>
                </AnimatedCollapse>
              </div>
              </ModelSettingsPopover>
              <div className={s.chatTopActions}>
              {toolsTrigger}
              <button
                type="button"
                className={`${s.chatFindTrigger} ${chatFindOpen ? s.chatFindTriggerActive : ''}`}
                onClick={openChatFind}
                title={t('chat.find.open')}
                aria-label={t('chat.find.open')}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="11" cy="11" r="7" />
                  <path d="m20 20-3.8-3.8" />
                </svg>
              </button>
              <button
                type="button"
                className={`${s.roomTrigger} ${roomOpen ? s.roomTriggerActive : ''} ${!roomCreated ? s.roomTriggerEmpty : ''}`}
                onClick={() => {
                  setRoomOpen((open) => {
                    if (!open) setToolsPanelState({ isOpen: false });
                    return !open;
                  });
                }}
                title={t(!roomCreated ? 'chat.room.createRoom' : 'chat.room.open')}
              >
                {!roomCreated ? (
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                    <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
                    <circle cx="9" cy="7" r="4" />
                  </svg>
                ) : (
                  <>
                    <span className={s.roomAvatarStack} aria-hidden="true">
                      <span className={`${s.roomAvatar} ${s.roomAvatarHuman}`}>{(user?.name || user?.username || 'Y').trim().charAt(0).toUpperCase()}</span>
                      {otherRoomHumans.slice(0, 3).map((member) => (
                        <span key={`member-${member.user_id}`} className={`${s.roomAvatar} ${s.roomAvatarHuman}`}>{(member.name || 'U').trim().charAt(0).toUpperCase()}</span>
                      ))}
                      {roomCharacters.slice(0, 3).map((participant) => (
                        <span key={participant.id} className={`${s.roomAvatar} ${getRoomAvatarClass(participant.id)}`}>{getRoomInitial(participant.name)}</span>
                      ))}
                    </span>
                    <span className={s.roomTriggerText}>{t('chat.room.participantCount', { count: otherRoomHumans.length + roomCharacters.length + 1 })}</span>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <polyline points={roomOpen ? '18 15 12 9 6 15' : '9 18 15 12 9 6'} />
                    </svg>
                  </>
                )}
              </button>
              <MemoryPopover chatId={viewChatId} compactTrigger preferredModel={preferredModel} />
              {showTokens && layout.headerDetails === 'full' && (
                <div
                  className={s.contextTokensCompact}
                  title={!contextTokens ? undefined : contextTokens.latest_total_tokens > 0
                    ? t('chat.context.providerTooltip', {
                        input: contextTokens.latest_prompt_tokens.toLocaleString(locale),
                        cacheHit: contextTokens.latest_cache_hit_tokens.toLocaleString(locale),
                        cacheMiss: contextTokens.latest_cache_miss_tokens.toLocaleString(locale),
                        output: contextTokens.latest_completion_tokens.toLocaleString(locale),
                        reasoning: contextTokens.latest_reasoning_tokens.toLocaleString(locale),
                        model: contextTokens.latest_model_name || t('chat.model.automatic'),
                      })
                    : t('chat.context.tooltip', {
                        active: contextTokens.active_messages,
                        archived: contextTokens.archived_messages,
                        promptTokens: contextTokens.system_prompt_tokens.toLocaleString(locale),
                        reasoning: contextTokens.reasoning_tokens > 0 ? `\n${t('chat.context.reasoning')}: ${contextTokens.reasoning_tokens.toLocaleString(locale)} tk` : '',
                      })}
                >
                  <span className={s.contextTokensValue}>
                    {contextTokens?.current_context_tokens.toLocaleString(locale) ?? '—'}
                  </span>
                  <span className={s.contextTokensLabel}> tk</span>
                  <span className={s.contextCacheTokens}>
                    <span>{t('chat.context.cache')}</span>
                    <span className={s.contextCacheTrack} role="progressbar" aria-label={t('chat.context.cache')}
                      aria-valuemin={0} aria-valuemax={100} aria-valuenow={cachePercent ?? undefined}>
                      <span style={{ width: `${cachePercent ?? 0}%` }} />
                    </span>
                    <span className={s.contextCachePercent}>{cachePercent ?? '—'}%</span>
                  </span>
                </div>
              )}
              </div>
            </div>
            {/* Room turn controls */}
            {roomCreated && controllableRoomAgents.length > 0 && <div className={s.roomTurnBar}>
              {roomMode === 'manual' ? (
                <>
                  <span className={s.roomTurnLabel}>{t('chat.room.whoRespondsNext')}</span>
                  <div className={s.roomTurnParticipants}>
                    {controllableRoomAgents.map((participant) => (
                      <button
                        key={participant.id}
                        type="button"
                        className={`${s.roomTurnParticipant} ${nextRoomParticipant === participant.id ? s.roomTurnParticipantActive : ''}`}
                        onClick={() => void updateRoomSettings({ next_agent_id: participant.id })}
                      >
                        <span className={`${s.roomTurnAvatar} ${getRoomAvatarClass(participant.id)}`}>{getRoomInitial(participant.name)}</span>
                        <span>{participant.name}</span>
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    className={s.roomActionButton}
                    disabled={sending}
                    onClick={() => void runRoomAgentSequence([
                      controllableRoomAgents.some((participant) => participant.id === nextRoomParticipant)
                        ? nextRoomParticipant!
                        : controllableRoomAgents[0].id,
                    ])}
                  >
                    {t('chat.room.reply')}
                  </button>
                </>
              ) : (
                <>
                  <span className={s.roomTurnLabel}>{t('chat.room.roundOrder')}</span>
                  <div className={s.roomRoundOrder}>
                    {controllableRoomAgents.map((participant, index) => (
                      <React.Fragment key={participant.id}>
                        {index > 0 && <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m9 18 6-6-6-6" /></svg>}
                        <span><b>{index + 1}</b> {participant.name}</span>
                      </React.Fragment>
                    ))}
                  </div>
                  <button
                    type="button"
                    className={s.roomActionButton}
                    disabled={sending}
                    onClick={() => void runRoomAgentSequence(controllableRoomAgents.map((participant) => participant.id))}
                  >
                    {t('chat.room.startSequence')}
                  </button>
                </>
              )}
            </div>}

            <ChatMessagesScroll
              ref={messagesScrollRef}
              className={s.messages}
              contentClassName={s.messagesContent}
              resetKey={viewChatId}
              virtualize
              onReachStart={!loadingMessages && !loadingOlderMessages && !olderMessagesError
                && (hiddenMessagesCount > 0 || hasMoreMessages) ? showMoreHidden : undefined}
              positionScope={`${api.API_BASE}:${user?.id ?? ''}`}
              ready={historyReady}
            >
              {loadingMessages && (
                <div className={s.loadingRow}>{t('chat.messages.loading')}</div>
              )}
              {!loadingMessages && (loadingOlderMessages || olderMessagesError) && (
                <div className={`${s.loadingRow} ${s.historyStatus}`} role="status" aria-live="polite">
                  {olderMessagesError ? <>
                    <span>{t('chat.messages.loadOlderFailed')}</span>
                    <button className={s.loadOlderBtn} onClick={() => { void loadOlderMessages(); }}>
                      {t('common.tryAgain')}
                    </button>
                  </> : t('chat.messages.loading')}
                </div>
              )}
              {visibleMessages.map((msg, index) => (
                <VirtualMessage
                  key={msg.id}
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
                  questionnaire={msg.role === 'assistant' ? {
                    scope: JSON.stringify([api.API_BASE, user?.id, viewChatId]),
                    messageId: msg.id, variantIndex: msg.variant_index ?? 0, content: msg.content,
                    disabled: sending || switchingVariantId !== null || msg.id <= 0,
                    responses: messages.filter(m => m.id > 0 && m.role === 'user' && m.user_id === user?.id && m.questionnaire_response).map(m => m.questionnaire_response!),
                    onSubmit: handleQuestionnaireSubmit,
                  } : undefined}
                  authorName={msg.role === 'user' && msg.user_id && msg.user_id !== user?.id
                    ? (roomMembers.find((member) => member.user_id === msg.user_id)?.name || `#${msg.user_id}`)
                    : undefined}
                  isOwnUser={msg.role !== 'user' || !msg.user_id || msg.user_id === user?.id}
                  userPersonaImageUrl={effectivePersonaImageUrl}
                  isLastAssistant={msg.id === lastAssistantId}
                  isLiveAvatar={msg.id === liveAvatarMessageId}
                  avatarState={currentAvatarStateRef.current}
                  chatId={viewChatId}
                  canRegenerate={canRegenerateMessage(msg)}
                  isTtsPlaying={ttsPlayingId === msg.id}
                  isReasoningOpen={openReasoningId === msg.id}
                  isToolCallsOpen={openToolCallsId === msg.id}
                  isGenerating={msg.id === streamingMsgId && sending}
                  isRegenHintOpen={regenHintMsgId === msg.id}
                  isEditing={editingMsgId === msg.id}
                  isRegenerating={Boolean(
                    sending
                    && regeneratingMessageRef.current?.chatId === viewChatId
                    && regeneratingMessageRef.current.message.id === msg.id
                  )}
                  searchHighlightQuery={
                    chatFindOpen
                    && chatFindIndex >= 0
                    && chatFindResults[chatFindIndex]?.message_id === msg.id
                      ? chatFindQuery
                      : highlightedMessageId === msg.id
                        ? highlightedMessageQuery
                        : ''
                  }
                  streamingState={msg.id === streamingMsgId ? streamingState : 'idle'}
                  editingText={editingMsgId === msg.id ? editingText : ''}
                  editingWidth={editingMsgId === msg.id ? editingWidth : undefined}
                  sending={sending}
                  regenHintText={regenHintMsgId === msg.id ? regenHintText : ''}
                  showTokens={showTokens}
                  resolveImageUrl={resolveImageUrl}
                  onSetMessages={setMessages}
                  onMessageLink={openMessageLink}
                  onSetViewerImageSrc={openMessageImage}
                  onOpenAttachment={setViewerAttachment}
                  onDownloadImage={handleDownloadImage}
                  onToggleReasoning={handleToggleReasoning}
                  onToggleToolCalls={handleToggleToolCalls}
                  onRegenerate={handleRegenerate}
                  onCopyMessage={handleCopyMessage}
                  onOpenRegenHint={handleOpenRegenHint}
                  onCloseRegenHint={handleCloseRegenHint}
                  onSetRegenHintText={setRegenHintText}
                  onRegenerateWithHint={handleRegenerateWithHint}
                  onActivateVariant={handleActivateVariant}
                  variantSwitching={switchingVariantId === msg.id}
                  onMsgKebabClick={handleMsgKebabClick}
                  onSetEditingText={setEditingText}
                  onSaveEdit={handleSaveEdit}
                  onCancelEdit={handleCancelEdit}
                  onDeleteAttachment={handleDeleteAttachment}
                  onDeleteImage={requestImageDelete}
                />
                </VirtualMessage>
              ))}
              {false && messages.map((msg) => (
                <div key={msg.id} className={`${s.messageGroup} ${openReasoningId === msg.id ? s.messageGroupRaised : ''}`}>
                  <div className={s.metaRow}>
                    <span>{msg.role === 'user' ? 'You' : 'Chatter'} &bull; {formatTime(msg.created_at)}</span>
                    <button
                      className={`${s.playBtn} ${ttsPlayingId === msg.id ? s.playBtnPlaying : ''}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        ttsSpeak(msg.id, messageSpeechText(msg),
              messageSpeechText(msg) !== msg.content && !msg.audio?.source_text ? null : msg.audio, (id, audio) => {
                          setMessages(prev => prev.map(m => m.id === id ? { ...m, audio } : m));
                        });
                      }}
                      title={ttsPlayingId === msg.id ? t('chat.message.stopSpeaking') : t('chat.message.speak')}
                    >
                      {ttsPlayingId === msg.id ? (
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                          <rect x="6" y="4" width="4" height="16" rx="1" />
                          <rect x="14" y="4" width="4" height="16" rx="1" />
                        </svg>
                      ) : (
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                          <polygon points="5 3 19 12 5 21 5 3" />
                        </svg>
                      )}
                    </button>
                    {msg.role === 'assistant' && msg.reasoning_content?.trim() && (
                      msg.id === streamingMsgId && streamingState === 'reasoning' ? (
                        // Стрим reasoning — показываем текстовый индикатор.
                        <button
                          className={`${s.reasoningToggle} ${s.reasoningToggleStreaming} ${openReasoningId === msg.id ? s.reasoningToggleOpen : ''}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setOpenReasoningId((current) => current === msg.id ? null : msg.id);
                          }}
                          title={openReasoningId === msg.id ? t('chat.message.hideReasoning') : t('chat.message.showReasoning')}
                        >
                          <span className={s.streamingLabel}>{t('chat.message.reasoning')}</span>
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <polyline points="6 9 12 15 18 9" />
                          </svg>
                        </button>
                      ) : (
                        <button
                          className={`${s.reasoningToggle} ${openReasoningId === msg.id ? s.reasoningToggleOpen : ''}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setOpenReasoningId((current) => current === msg.id ? null : msg.id);
                          }}
                          title={openReasoningId === msg.id ? t('chat.message.hideReasoning') : t('chat.message.showReasoning')}
                        >
                          <span>{t('chat.message.reasoningLabel')}{showTokens && typeof msg.reasoning_tokens === 'number' && msg.reasoning_tokens > 0 ? ` · ${msg.reasoning_tokens} tk` : ''}</span>
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <polyline points="6 9 12 15 18 9" />
                          </svg>
                        </button>
                      )
                    )}
                    {msg.role === 'assistant' && msg.tool_calls && msg.tool_calls.length > 0 && (
                      <button
                        className={`${s.reasoningToggle} ${openToolCallsId === msg.id ? s.reasoningToggleOpen : ''}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpenToolCallsId((current) => current === msg.id ? null : msg.id);
                        }}
                        title={openToolCallsId === msg.id ? t('chat.message.hideTools') : t('chat.message.showTools')}
                      >
                        <span>{msg.tool_calls.length} {msg.tool_calls.length === 1 ? t('chat.message.tool_one') : msg.tool_calls.length < 5 ? t('chat.message.tool_few') : t('chat.message.tool_many')}</span>
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <polyline points="6 9 12 15 18 9" />
                        </svg>
                      </button>
                    )}
                    {/* Regeneration is hidden only for KNOWN foreign private
                        bots. Unknown agents (participants not loaded / bot
                        removed) keep the button — the server decides. */}
                    {msg.id === lastAssistantId
                      && canRegenerateMessage(msg)
                      && (
                      <>
                        <button
                          className={s.playBtn}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRegenerate(msg.id);
                          }}
                          title={t('chat.message.regenerate')}
                          disabled={sending}
                        >
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="23 4 23 10 17 10" />
                            <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
                          </svg>
                        </button>
                        {regenHintMsgId === msg.id ? (
                          <>
                            <div className={s.regenHintOverlay} onClick={() => { setRegenHintMsgId(null); setRegenHintText(''); }} />
                            <div className={s.regenHintPopup}>
                              <input
                                className={s.regenHintInput}
                                autoFocus
                                placeholder={t('chat.message.regenerateHintPlaceholder')}
                                value={regenHintText}
                                onChange={(e) => setRegenHintText(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' && regenHintText.trim()) {
                                    handleRegenerateWithHint(msg.id, regenHintText);
                                  } else if (e.key === 'Escape') {
                                    setRegenHintMsgId(null);
                                    setRegenHintText('');
                                  }
                                }}
                              />
                              <button
                                className={s.regenHintSend}
                                onClick={() => {
                                  if (regenHintText.trim()) handleRegenerateWithHint(msg.id, regenHintText);
                                }}
                                disabled={!regenHintText.trim() || sending}
                                title={t('common.send')}
                              >
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                                  <polygon points="5 3 19 12 5 21 5 3" />
                                </svg>
                              </button>
                            </div>
                          </>
                        ) : (
                          <button
                            className={s.playBtn}
                            onClick={(e) => {
                              e.stopPropagation();
                              setRegenHintMsgId(msg.id);
                              setRegenHintText('');
                            }}
                            title={t('chat.message.regenerateWithHint')}
                            disabled={sending}
                          >
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" />
                            </svg>
                          </button>
                        )}
                      </>
                    )}
                    {typeof msg.token_count === 'number' && msg.token_count > 0 && (
                      <span className={s.tokenBadge} title={t('chat.message.localTokenEstimate')}>
                        {msg.token_count} tk
                      </span>
                    )}
                  </div>
                  <div className={s.bubbleWrap}>
                    <div className={msg.role === 'user' ? s.bubbleUser : s.bubble}>
                      {msg.images && msg.images.length > 0 && (
                        <div className={s.messageImages}>
                          {msg.images.map((img, i) => {
                            const fullSrc = resolveImageUrl(img.url);
                            const thumbSrc = resolveImageUrl(img.url, 560);
                            return (
                              <div key={i} className={s.messageImageWrap}>
                                <img
                                  className={`${s.messageImage} ${img.type !== 'user_photo' ? s.generatedMessageImage : ''}`}
                                  src={thumbSrc}
                                  alt={img.type === 'user_photo' ? t('chat.image.photoAlt') : t('chat.image.generatedAlt')}
                                  loading="lazy"
                                  onClick={() => {
                                    setViewerImageSrc(fullSrc);
                                    setViewerImageMsgId(msg.id);
                                    setViewerImageUrl(img.url);
                                  }}
                                />
                                <button
                                  className={s.messageImageDownload}
                                  onClick={(e) => { e.stopPropagation(); handleDownloadImage(fullSrc); }}
                                  title={t('common.download')}
                                >
                                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                                    <polyline points="7 10 12 15 17 10" />
                                    <line x1="12" y1="15" x2="12" y2="3" />
                                  </svg>
                                </button>
                                {msg.id > 0 && <button
                                  className={s.messageImageDelete}
                                  onClick={(e) => { e.stopPropagation(); setImageDeleteTarget({ messageId: msg.id, url: img.url }); }}
                                  title={t('common.delete')}
                                >
                                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <polyline points="3 6 5 6 21 6" />
                                    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                                  </svg>
                                </button>}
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
                              <div key={i} className={s.attachmentCard}>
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
                                  <button className={s.attachmentDownload} onClick={(e) => { e.stopPropagation(); handleDownloadImage(downloadUrl); }} title={t('common.download')}>
                                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                                      <polyline points="7 10 12 15 17 10" />
                                      <line x1="12" y1="15" x2="12" y2="3" />
                                    </svg>
                                  </button>
                                )}
                                {msg.id > 0 && att.filename && (
                                  <button className={s.attachmentDelete} onClick={(e) => { e.stopPropagation(); handleDeleteAttachment(msg.id, att.filename); }} title={t('common.delete')}>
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
                      {msg.role === 'assistant'
                        ? <div className={`${s.bubbleText} ${msg.id === streamingMsgId && streamingState === 'content' ? s.bubbleTextStreaming : ''}`}><MarkdownRenderer content={msg.content} onImageClick={openMarkdownImage} onMessageLink={openMessageLink} /></div>
                        : <div className={s.bubbleTextPlain}>{msg.content}</div>
                      }
                    </div>
                    <AnimatePresence>
                      {msg.role === 'assistant' && msg.reasoning_content?.trim() && openReasoningId === msg.id && (
                        <motion.div
                          className={`${s.reasoningPanel} ${msg.id === streamingMsgId && (streamingState === 'reasoning' || streamingState === 'content') ? s.bubbleTextStreaming : ''}`}
                          variants={reasoningPanelVariants}
                          initial="hidden"
                          animate="visible"
                          exit="exit"
                        >
                          <MarkdownRenderer content={msg.reasoning_content} onImageClick={openMarkdownImage} />
                        </motion.div>
                      )}
                      {msg.role === 'assistant' && msg.tool_calls && msg.tool_calls.length > 0 && openToolCallsId === msg.id && (
                        <motion.div
                          className={s.reasoningPanel}
                          variants={reasoningPanelVariants}
                          initial="hidden"
                          animate="visible"
                          exit="exit"
                        >
                          {msg.tool_calls.map((tc, i) => {
                            const args = formatToolValue(tc.arguments);
                            const result = formatToolValue(tc.result_preview);
                            return (
                              <div key={tc.id || i} style={{ marginBottom: i < msg.tool_calls!.length - 1 ? '8px' : 0 }}>
                                <div style={{ fontWeight: 600, marginBottom: 2 }}>{tc.name}</div>
                                <div className={s.toolCallLabel}>{t('chat.message.arguments')}</div>
                                <pre style={{ margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word', opacity: 0.8 }}>
                                  {args || '{}'}
                                </pre>
                                {result && (
                                  <>
                                    <div className={s.toolCallLabel}>{t('chat.message.result')}</div>
                                    <pre style={{ margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word', opacity: 0.8 }}>
                                      {result}
                                    </pre>
                                  </>
                                )}
                              </div>
                            );
                          })}
                        </motion.div>
                      )}
                    </AnimatePresence>
                    <button
                      className={s.msgKebabBtn}
                      onClick={(e) => handleMsgKebabClick(e, msg.id)}
                      title={t('common.actions')}
                    >
                      <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                        <circle cx="8" cy="3" r="1.5" />
                        <circle cx="8" cy="8" r="1.5" />
                        <circle cx="8" cy="13" r="1.5" />
                      </svg>
                    </button>
                  </div>
                </div>
              ))}
              {showTyping && (
                <div className={`${s.messageGroup} ${s.messageGroupAssistant}`}>
                  <div className={s.messageLayout}>
                    <MessageAvatar
                      visible={typingIdentity !== null}
                      imageUrl={typingIdentity?.imageUrl ? resolveImageUrl(typingIdentity.imageUrl, 128) : null}
                      pixelated={!typingIdentity?.imageUrl}
                      live={liveAvatarMessageId === null}
                      thinking={sending && !typingIdentity?.imageUrl}
                      chatId={viewChatId}
                      state={currentAvatarStateRef.current}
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
              {/* Suggest Macro cards */}
              {pendingMacros.map((macro, macroIdx) => (
                <div key={macroIdx} className={s.suggestMacroCard}>
                  <div className={s.suggestMacroHeader}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent-icon)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="16 18 22 12 16 6" />
                      <polyline points="8 6 2 12 8 18" />
                    </svg>
                    <span className={s.suggestMacroTitle}>{t('chat.macro.title')}</span>
                    <button
                      className={s.suggestMacroClose}
                      onClick={() => setPendingMacros(prev => prev.filter((_, i) => i !== macroIdx))}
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
                    {macro.commands.map((cmd: string, i: number) => (
                      <code key={i} className={s.suggestMacroCmd}>{cmd}</code>
                    ))}
                  </div>
                  <div className={s.suggestMacroActions}>
                    <button
                      className={s.suggestMacroSaveBtn}
                      onClick={async () => {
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
                          setPendingMacros(prev => prev.filter((_, i) => i !== macroIdx));
                        } catch {
                          toast.error(t('chat.toasts.macroSaveFailed'));
                        }
                      }}
                    >
                      {t('chat.macro.save')}
                    </button>
                    <button
                      className={s.suggestMacroDismissBtn}
                      onClick={() => setPendingMacros(prev => prev.filter((_, i) => i !== macroIdx))}
                    >
                      {t('common.reject')}
                    </button>
                  </div>
                </div>
              ))}


































            </ChatMessagesScroll>

            {/* Message context menu */}
            <AnimatePresence>{msgMenuId !== null && (
              <PopoverSurface
                key={msgMenuId}
                className={s.contextMenu}
                style={{ top: msgMenuPos.y, left: msgMenuPos.x }}
                onClick={(e) => e.stopPropagation()}
                onMouseEnter={resetMsgMenuTimer}
                onMouseLeave={startMsgMenuTimer}
              >
                <button className={s.contextMenuItem} onClick={() => handleCopyMessage(msgMenuId)}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                  </svg>
                  {t('common.copy')}
                </button>
                <button className={s.contextMenuItem} onClick={() => handleDownloadDocx(msgMenuId)}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <polyline points="7 10 12 15 17 10" />
                    <line x1="12" y1="15" x2="12" y2="3" />
                  </svg>
                  {t('chat.sidebar.downloadDocx')}
                </button>
                {user?.telegram_linked && (
                  <button className={s.contextMenuItem} onClick={() => handleSendToTelegram(msgMenuId)}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <line x1="22" y1="2" x2="11" y2="13" />
                      <polygon points="22 2 15 22 11 13 2 9 22 2" />
                    </svg>
                    {t('chat.message.sendTelegram')}
                  </button>
                )}
                {otherRoomHumans.length === 0 && (
                <button className={s.contextMenuItem} onClick={() => handleForkFromMessage(msgMenuId)} disabled={forking} title={t('chat.message.branchTitle')}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="6" cy="6" r="2" />
                    <circle cx="6" cy="18" r="2" />
                    <circle cx="18" cy="6" r="2" />
                    <path d="M6 8v8" />
                    <path d="M18 8c0 4-4 4-6 6" />
                  </svg>
                  {t('chat.message.createBranch')}
                </button>
                )}
                {canEditMenuMessage && !messages.find(m => m.id === msgMenuId)?.questionnaire_response && (
                  <button className={s.contextMenuItem} onClick={() => handleStartEdit(msgMenuId)}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                      <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                    </svg>
                    {t('common.edit')}
                  </button>
                )}
                {canEditMenuMessage && (
                  <button className={`${s.contextMenuItem} ${s.contextMenuItemDanger}`} onClick={() => handleDeleteMessage(msgMenuId)}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="3 6 5 6 21 6" />
                      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                    </svg>
                    {t('common.delete')}
                  </button>
                )}
              </PopoverSurface>
            )}</AnimatePresence>

            <ChatComposerDock compact={compactComposer} mode={layout.composer}>
            <div className={`${s.composerWrap} ${compactComposer ? s.composerWrapCompact : ''}`}>
            {/* Image previews above input */}
            {attachedImages.length > 0 && (
              <div className={s.imagePreviews}>
                {attachedImages.map((img, i) => (
                  <div key={img.preview} className={s.imagePreviewItem}>
                    <img className={s.imagePreviewImg} src={img.preview} alt="" />
                    <button className={s.imagePreviewRemove} onClick={() => removeAttachedImage(i)}>
                      &times;
                    </button>
                  </div>
                ))}
                <button className={s.imageClearAll} onClick={clearAttachedImages}>
                  {t('common.clear')}
                </button>
              </div>
            )}

            {/* Document previews above input */}
            {attachedDocuments.length > 0 && (
              <div className={s.imagePreviews} style={{ flexDirection: 'column', alignItems: 'stretch', gap: 'calc(4px * var(--appearance-density, 1))' }}>
                {attachedDocuments.map((doc, i) => (
                  <div key={i} className={s.docPreviewItem} style={{ display: 'flex', alignItems: 'center', gap: 'calc(6px * var(--appearance-density, 1))', padding: 'calc(4px * var(--appearance-density, 1)) calc(8px * var(--appearance-density, 1))', borderRadius: 'var(--appearance-radius, 6px)', backgroundColor: 'var(--bg-secondary)', fontSize: 'calc(12px * var(--appearance-ui-scale, 1))' }}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--accent-icon)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                      <polyline points="14 2 14 8 20 8" />
                    </svg>
                    <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--text-primary)' }}>
                      {doc.filename}
                    </span>
                    <span style={{ color: 'var(--text-hint)', fontSize: 'calc(11px * var(--appearance-ui-scale, 1))' }}>
                      {(doc.size_bytes / 1024).toFixed(1)} KB
                    </span>
                    <button
                      style={{ border: 'none', background: 'transparent', color: 'var(--text-muted)', cursor: 'pointer', fontSize: 'calc(16px * var(--appearance-ui-scale, 1))', padding: "0 calc(4px * var(--appearance-density, 1))", lineHeight: 1 }}
                      onClick={() => setAttachedDocuments((prev) => prev.filter((_, idx) => idx !== i))}
                      title={t('common.delete')}
                    >
                      &times;
                    </button>
                  </div>
                ))}
                <button className={s.imageClearAll} onClick={() => setAttachedDocuments([])}>
                  {t('common.clear')}
                </button>
              </div>
            )}


            <div className={`${s.composerBody} ${confirmationCards.length ? s.composerWithConfirmations : ''}`}>
            <div className={s.composerReview}>
            <ConfirmationQueue items={confirmationCards} order={confirmationArrivalRef.current} composer={confirmationComposer} request={shellConfirmationRequest}
              bridge={hasWidgets || (appearanceShell && shellHandlesConfirmations) ? confirmationBridge.api : undefined} custom={customConfirmationRendering} />
            <ConfirmationCommentInput composer={confirmationComposer} />
            </div>
            <div
              className={s.inputArea}
              onDragEnter={handleFileDrag}
              onDragOver={handleFileDrag}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDraggingFiles(false);
              }}
              onDrop={(event) => {
                if (!event.dataTransfer.types.includes('Files')) return;
                event.preventDefault();
                setDraggingFiles(false);
                if (canDropFiles) void handleDroppedFiles(event.dataTransfer.files);
              }}
            >
              {draggingFiles && canDropFiles && (
                <div className={s.composerDropTarget}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 5v14" />
                    <path d="m19 12-7 7-7-7" />
                  </svg>
                  <span>{t('attach.drop')}</span>
                </div>
              )}
              {!roomCreated && !confirmationComposer.comment && (displayFollowups.length > 0 || conversationTurns.length > 0) && (
                <section className={s.followupQueue} aria-label={t('chat.composer.queuePending')}>
                  <div className={s.followupQueueTitle}><Icon name="queue" size={15} />{t('chat.composer.queuePending')}</div>
                  <ul className={s.followupQueueList}>
                    {conversationTurns.map(turn => (
                      <li key={turn.id} className={s.followupQueueItem}>
                        <div className={s.followupQueueText}>{turn.text}</div>
                        {turn.failed && <div className={s.followupQueueActions}>
                          <FollowupAction icon="check" label={t('common.retry')}
                            onClick={() => setConversationTurns(turns => turns.map(item => item.id === turn.id ? { ...item, failed: false } : item))} />
                          <FollowupAction icon="close" label={t('common.close')}
                            onClick={() => setConversationTurns(turns => turns.filter(item => item.id !== turn.id))} />
                        </div>}
                      </li>
                    ))}
                    {displayFollowups.map(item => (
                      <li key={item.id} className={s.followupQueueItem}>
                        {editingFollowup?.id === item.id ? (
                          <>
                            <textarea
                              autoFocus
                              className={s.followupEditor}
                              aria-label={t('chat.composer.queueEditing')}
                              value={editingFollowup.text}
                              rows={2}
                              disabled={followupBusy}
                              readOnly={!canSaveFollowup}
                              onChange={event => setFollowupEdit({ ...editingFollowup, text: event.target.value })}
                              onKeyDown={event => {
                                if (event.nativeEvent.isComposing) return;
                                if (event.key === 'Escape') {
                                  event.preventDefault();
                                  closeFollowupEditor();
                                } else if (event.key === 'Enter' && !event.shiftKey) {
                                  event.preventDefault();
                                  if (!event.repeat) saveFollowupEdit();
                                }
                              }}
                            />
                            {!canSaveFollowup && <div className={s.followupEditNotice} role="status">{t('chat.composer.queueEditUnavailable')}</div>}
                            <div className={s.followupQueueActions}>
                              {canSaveFollowup ? (
                                <FollowupAction icon="check" label={t('chat.composer.queueSave')} disabled={followupBusy || !editingFollowup.text.trim()} onClick={saveFollowupEdit} />
                              ) : (
                                <FollowupAction icon="copy" label={t('common.copy')} onClick={() => {
                                  const copied = window.electronAPI?.writeClipboardText
                                    ? window.electronAPI.writeClipboardText(editingFollowup.text)
                                    : navigator.clipboard.writeText(editingFollowup.text);
                                  void copied.then(
                                    () => toast.success(t('chat.toasts.copied')),
                                    () => toast.error(t('chat.toasts.copyFailed')),
                                  );
                                }} />
                              )}
                              <FollowupAction icon="close" label={t(canSaveFollowup ? 'chat.composer.queueCancelEdit' : 'common.close')} disabled={followupBusy} onClick={closeFollowupEditor} />
                            </div>
                          </>
                        ) : (
                          <>
                            <div className={s.followupQueueText}>{item.text.trim() || t('chat.composer.queueAttachments')}</div>
                            <div className={s.followupQueueActions}>
                              <FollowupAction icon="edit" label={t('chat.composer.queueEdit')} disabled={followupBusy || !!editingFollowup} onClick={() => setFollowupEdit({ epoch: composerEpoch, id: item.id, originalText: item.text, text: item.text })} />
                              <FollowupAction icon="sendNow" label={t('chat.composer.queuePromote')} disabled={followupBusy || !canQueue} onClick={() => {
                                if (!viewChatId || !activeReply || !canQueue) return;
                                void runFollowupAction(async () => {
                                  await api.promoteChatFollowup(viewChatId, item.id, activeReply.stream_id);
                                  focusComposer();
                                }, t('chat.composer.queueUnavailable'));
                              }} />
                              <FollowupAction icon="close" label={t('chat.composer.queueRemove')} disabled={followupBusy} onClick={() => {
                                if (!viewChatId) return;
                                void runFollowupAction(async () => {
                                  await api.cancelChatFollowup(viewChatId, item.id);
                                  focusComposer();
                                }, t('chat.composer.queueUnavailable'));
                              }} />
                            </div>
                          </>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {conversationActive && !confirmationComposer.comment ? (
                <div className={s.conversationBar}>
                  <svg ref={conversationMeterRef} className={s.conversationMeter} width="22" height="22" viewBox="0 0 24 24"
                    stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
                    <path d="M12 2v20" />
                    <path d="M7 5v14 M17 5v14" />
                    <path d="M3 9v6 M21 9v6" />
                  </svg>
                  <div ref={conversationCaptionRef} className={s.conversationCaption}>
                    <strong role="status">{conversationStatus}</strong>
                    {voicePartial && <output>{voicePartial}</output>}
                  </div>
                  <FollowupAction icon={conversationMuted ? 'micOff' : 'mic'} label={micLabel} onClick={toggleConversationMic} />
                  <FollowupAction icon="hangUp" label={endLabel} onClick={cancelRecording} />
                </div>
              ) : <>
              {/* Dice Roll Mode: круглый кубик d20 слева от иконки файлов */}
              {diceRollEnabled && (
                <div
                  className={
                    diceStatus === 'rolling' ? `${s.diceRoll} ${s.diceRolling}`
                    : diceStatus === 'crit' ? `${s.diceRoll} ${s.diceRollCrit}`
                    : diceStatus === 'success' ? `${s.diceRoll} ${s.diceRollSuccess}`
                    : diceStatus === 'fail' ? `${s.diceRoll} ${s.diceRollFail}`
                    : diceStatus === 'crit_fail' ? `${s.diceRoll} ${s.diceRollCritFail}`
                    : diceMode === 'always_one' ? `${s.diceRoll} ${s.diceRollForceFail}`
                    : diceMode === 'always_twenty' ? `${s.diceRoll} ${s.diceRollForceCrit}`
                    : `${s.diceRoll} ${s.diceRollIdle}`
                  }
                  onClick={cycleDiceMode}
                  style={{ cursor: 'pointer' }}
                  title={
                    diceStatus === 'rolling' ? t('chat.dice.rolling')
                    : diceStatus === 'crit' ? `Критический успех! (${diceValue})`
                    : diceStatus === 'success' ? `Успех (${diceValue})`
                    : diceStatus === 'fail' ? `Неудача (${diceValue})`
                    : diceStatus === 'crit_fail' ? `Критический провал! (${diceValue})`
                    : diceMode === 'always_one' ? t('chat.dice.alwaysOneTitle')
                    : diceMode === 'always_twenty' ? t('chat.dice.alwaysTwentyTitle')
                    : t('chat.dice.normalTitle')
                  }
                >
                  {diceRolling || diceValue !== null ? diceValue : (diceMode === 'always_one' ? '1' : diceMode === 'always_twenty' ? '20' : '🎲')}
                </div>
              )}

              <button type="button" className={s.inputIcon} onClick={() => setShowAttachModal(true)}
                aria-label={t('attach.title')} title={t('attach.title')}>
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  {maxImageBytes > 0 ? (
                    <path d="M21.44 11.05l-9.19 9.19a6 6 0 01-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
                  ) : (
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z M14 2v6h6 M8 13h8 M8 17h8" />
                  )}
                </svg>
              </button>

              <BackgroundActivityManager chatId={viewChatId} />
              <div className={s.composerInputSlot} data-preview={voicePreview ? true : undefined}>
                <textarea
                  ref={textareaRef}
                  className={s.textarea}
                  value={confirmationComposer.comment ? confirmationComposer.comment.text : input}
                  onChange={(e) => confirmationComposer.comment ? confirmationComposer.change(e.target.value) : setInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  onPaste={confirmationComposer.comment ? undefined : handlePaste}
                  placeholder={confirmationComposer.comment ? t('review.commentPlaceholder') : t('chat.composer.placeholder')}
                  rows={1}
                  disabled={confirmationComposer.comment ? confirmationComposer.busy : sending && !canFollowUp && confirmationCards.length === 0}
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
                <FollowupAction icon="queue" label={t('chat.composer.queue')} showLabel disabled={!canQueue || followupBusy} onClick={() => { void sendFollowup('next'); focusComposer(); }} />
              </div>}
              {sending && !confirmationComposer.comment && (
                <button
                  type="button"
                  className={s.sendIcon}
                  aria-label={t('chat.composer.stopResponse')}
                  onClick={() => {
                    if (viewChatId !== null) {
                      cancelVoiceReply(viewChatId);
                      api.stopRoomStream(viewChatId);
                    }
                  }}
                >
                  <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor">
                    <rect x="6" y="6" width="12" height="12" rx="2" />
                  </svg>
                </button>
              )}
              {(!sending || confirmationComposer.comment || canFollowUp) && (
                <button type="button" className={s.sendIcon} aria-label={t('common.send')} disabled={sendDisabled} onClick={() => { submitComposer(); focusComposer(); }}>
                  <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="22" y1="2" x2="11" y2="13" />
                    <polygon points="22 2 15 22 11 13 2 9 22 2" />
                  </svg>
                </button>
              )}

              {(conversationActive || (!roomCreated && !roomLoading && !confirmationComposer.comment)) && (
                <button
                  type="button"
                  className={s.conversationIcon}
                  title={t('chat.composer.voiceConversation')}
                  aria-label={t('chat.composer.voiceConversation')}
                  aria-pressed={conversationActive}
                  disabled={!conversationActive && (sending || voiceRequesting || isRecording || isTranscribing)}
                  onClick={toggleConversation}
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
                disabled={conversationActive || !!confirmationComposer.comment || (isTranscribing && !speechRecorderRef.current)}
                onClick={toggleRecording}
              >
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none"
                  stroke={isRecording ? 'var(--color-error)' : isTranscribing || voiceRequesting ? 'var(--accent)' : 'currentColor'}
                  strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
                  <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                  <path d="M12 19v4M8 23h8" />
                </svg>
              </button>
              </>}
            </div>
            </div>
            <div className={s.composerFootnote}>
              <span>{conversationActive ? '' : t('chat.composer.keyboardHint', { defaultValue: 'Enter to send · Shift + Enter for a new line' })}</span>
              <QuotaWidget variant="caption" />
            </div>
            </div>
            </ChatComposerDock>
          </>
        )}
      </main>
  );

  const roomSidebar = (
      <AnimatePresence key="room" initial={false}>
        {roomOpen && (
          <motion.aside
            className={s.roomPanel}
            initial={{ width: 0, opacity: 0 }}
            animate={{ width: 300, opacity: 1 }}
            exit={{ width: 0, opacity: 0 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className={s.roomPanelInner}>
              <div className={s.roomPanelHeader}>
                <div>
                  <div className={s.roomPanelTitle}>{t('chat.room.title')}</div>
                  <div className={s.roomPanelSubtitle}>{t('chat.room.subtitle')}</div>
                </div>
                <button type="button" className={s.roomCloseBtn} onClick={() => setRoomOpen(false)} aria-label={t('common.close')}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
                </button>
              </div>

              {roomLoading ? (
                <div className={s.roomCreateState}>{t('common.loading')}</div>
              ) : !roomCreated ? (
                <div className={s.roomCreateState}>
                  <button
                    type="button"
                    className={s.roomCreateButton}
                    disabled={!viewChatId || roomSaving}
                    onClick={() => void createRoom()}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
                    {t('chat.room.createRoom')}
                  </button>
                  <button
                    type="button"
                    className={s.roomJoinButton}
                    disabled={joinRoomBusy}
                    onClick={() => setJoinRoomOpen((open) => !open)}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 3h6v6M21 3l-7 7M10 14H3v7h7z" /></svg>
                    {t('chat.room.joinRoom')}
                  </button>
                  {joinRoomOpen && (
                    <div className={s.roomJoinPanel} onClick={(event) => event.stopPropagation()}>
                      <input
                        className={s.roomJoinInput}
                        value={joinRoomLink}
                        placeholder={t('chat.room.inviteLinkPlaceholder')}
                        onChange={(event) => setJoinRoomLink(event.target.value)}
                        onKeyDown={(event) => { if (event.key === 'Enter') void joinRoom(); }}
                        autoFocus
                      />
                      <button type="button" className={s.roomCreateButton} disabled={joinRoomBusy} onClick={() => void joinRoom()}>
                        {t('chat.room.joinSubmit')}
                      </button>
                    </div>
                  )}
                </div>
              ) : (
              <>
              <div className={s.roomSection}>
                <div className={s.roomSectionLabel}>{t('chat.room.mode')}</div>
                <div className={s.roomModeSwitch}>
                  <button type="button" disabled={roomSaving} className={roomMode === 'manual' ? s.roomModeActive : ''} onClick={() => void updateRoomSettings({ response_mode: 'manual' })}>
                    {t('chat.room.manual')}
                  </button>
                  <button type="button" disabled={roomSaving} className={roomMode === 'round' ? s.roomModeActive : ''} onClick={() => void updateRoomSettings({ response_mode: 'round' })}>
                    {t('chat.room.round')}
                  </button>
                </div>
                <div className={s.roomModeHint}>{t(roomMode === 'manual' ? 'chat.room.manualHint' : 'chat.room.roundHint')}</div>
                <div className={s.roomAutoRespondRow}>
                  <div className={s.roomAutoRespondText}>
                    <strong>{t('chat.room.autoRespond')}</strong>
                    <span>{t('chat.room.autoRespondHint')}</span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={roomAutoRespond}
                    className={`${s.roomToggle} ${roomAutoRespond ? s.roomToggleActive : ''}`}
                    disabled={roomSaving}
                    onClick={() => void updateRoomSettings({ auto_respond: !roomAutoRespond })}
                  >
                    <span />
                  </button>
                </div>
              </div>

              <div className={s.roomSection}>
                <div className={s.roomParticipantsHeader}>
                  <span className={s.roomSectionLabel}>{t('chat.room.participants')}</span>
                  <span className={s.roomParticipantTotal}>{roomMembers.length + roomCharacters.length}</span>
                </div>
                <DndContext
                  collisionDetection={closestCenter}
                  onDragStart={({ active }) => {
                    const kind = active.data.current?.kind;
                    const initialRect = active.rect.current.initial;
                    setDraggingRoomParticipantSize(initialRect ? { width: initialRect.width, height: initialRect.height } : null);
                    setRoomParticipantMenuId(null);
                    if (kind === 'member') {
                      const memberId = Number(active.data.current?.memberId);
                      setDraggingRoomMemberId(Number.isSafeInteger(memberId) ? memberId : null);
                      setDraggingRoomParticipantId(null);
                    } else {
                      const participantId = Number(active.data.current?.participantId);
                      setDraggingRoomParticipantId(Number.isSafeInteger(participantId) ? participantId : null);
                      setDraggingRoomMemberId(null);
                    }
                  }}
                  onDragCancel={() => {
                    setDraggingRoomParticipantId(null);
                    setDraggingRoomMemberId(null);
                    setDraggingRoomParticipantSize(null);
                  }}
                  onDragEnd={handleRoomParticipantDragEnd}
                >
                  <div className={s.roomParticipantList}>
                    {roomMembers.map((member) => {
                      const isSelf = member.user_id === user?.id;
                      const memberAgents = roomCharacters.filter((participant) => participant.owner_user_id === member.user_id);
                      const displayName = isSelf
                        ? (user?.name || user?.username || t('chat.room.you'))
                        : (member.name || `#${member.user_id}`);
                      return (
                        <React.Fragment key={`member-${member.user_id}`}>
                          <DemoDraggableRoomMember memberId={member.user_id}>
                            {(dragHandleProps) => (
                              <>
                                {isRoomAdmin && roomMembers.length > 1 && (
                                  <button type="button" className={s.roomParticipantDrag} aria-label={t('chat.room.reorder')} {...dragHandleProps}>
                                    <svg width="12" height="16" viewBox="0 0 12 16" fill="currentColor"><circle cx="3" cy="3" r="1"/><circle cx="9" cy="3" r="1"/><circle cx="3" cy="8" r="1"/><circle cx="9" cy="8" r="1"/><circle cx="3" cy="13" r="1"/><circle cx="9" cy="13" r="1"/></svg>
                                  </button>
                                )}
                                <span className={`${s.roomParticipantAvatar} ${s.roomAvatarHuman}`}>{displayName.trim().charAt(0).toUpperCase()}</span>
                                <div className={s.roomParticipantInfo}>
                                  <strong>{displayName}</strong>
                                  <span>{t('chat.room.human')}</span>
                                </div>
                                {isSelf && <span className={s.roomParticipantYou}>{t('chat.room.you')}</span>}
                                {isRoomAdmin && !isSelf && member.role !== 'admin' && (
                                  <>
                                    <button
                                      type="button"
                                      className={s.roomParticipantMenu}
                                      aria-label={t('common.actions')}
                                      onClick={(event) => {
                                        event.stopPropagation();
                                        setRoomParticipantMenuId(null);
                                        setRoomMemberMenuId((current) => current === member.user_id ? null : member.user_id);
                                      }}
                                    >
                                      <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><circle cx="8" cy="3" r="1.4"/><circle cx="8" cy="8" r="1.4"/><circle cx="8" cy="13" r="1.4"/></svg>
                                    </button>
                                    <AnimatePresence>{roomMemberMenuId === member.user_id && (
                                      <PopoverSurface className={s.roomParticipantContextMenu} onClick={(event) => event.stopPropagation()}>
                                        <button type="button" className={s.roomParticipantContextDanger} onClick={() => void removeRoomMemberAction(member.user_id)}>
                                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="m17 8 5 5M22 8l-5 5"/></svg>
                                          {t('chat.room.removeMember')}
                                        </button>
                                      </PopoverSurface>
                                    )}</AnimatePresence>
                                  </>
                                )}
                              </>
                            )}
                          </DemoDraggableRoomMember>
                          {memberAgents.map((participant, index) => (
                            <DemoDraggableRoomParticipant participantId={participant.id} key={participant.id}>
                              {(dragHandleProps) => (
                                <>
                                  {roomCharacters.length > 1 && (
                                    <button type="button" className={s.roomParticipantDrag} aria-label={t('chat.room.reorder')} {...dragHandleProps}>
                                      <svg width="12" height="16" viewBox="0 0 12 16" fill="currentColor"><circle cx="3" cy="3" r="1"/><circle cx="9" cy="3" r="1"/><circle cx="3" cy="8" r="1"/><circle cx="9" cy="8" r="1"/><circle cx="3" cy="13" r="1"/><circle cx="9" cy="13" r="1"/></svg>
                                    </button>
                                  )}
                                  <span className={s.roomParticipantIndex}>{index + 1}</span>
                                  <span className={`${s.roomParticipantAvatar} ${getRoomAvatarClass(participant.id)}`}>{getRoomInitial(participant.name)}</span>
                                  <div className={s.roomParticipantInfo}>
                                    {renamingRoomParticipantId === participant.id ? (
                                      <input
                                        className={s.roomParticipantRenameInput}
                                        value={renamingRoomParticipantName}
                                        maxLength={80}
                                        onChange={(event) => setRenamingRoomParticipantName(event.target.value)}
                                        onClick={(event) => event.stopPropagation()}
                                        onBlur={() => void finishRoomCharacterRename()}
                                        onKeyDown={(event) => {
                                          if (event.key === 'Enter') void finishRoomCharacterRename();
                                          if (event.key === 'Escape') {
                                            setRenamingRoomParticipantId(null);
                                            setRenamingRoomParticipantName('');
                                          }
                                        }}
                                        autoFocus
                                      />
                                    ) : (
                                      <strong>
                                        {participant.name}
                                        {participant.access === 'shared' && (
                                          <span className={s.roomSharedBadge} title={t('chat.room.sharedBadge')}>{t('chat.room.sharedBadge')}</span>
                                        )}
                                      </strong>
                                    )}
                                    <span>{index === 0 ? t('chat.room.mainAssistant') : t('chat.room.character')}</span>
                                  </div>
                                  {roomCharacters.length > 0 && (
                                    <button
                                      type="button"
                                      className={s.roomParticipantMenu}
                                      aria-label={t('common.actions')}
                                      onClick={(event) => {
                                        event.stopPropagation();
                                        setRoomMemberMenuId(null);
                                        setRoomParticipantMenuId((current) => current === participant.id ? null : participant.id);
                                      }}
                                    >
                                      <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><circle cx="8" cy="3" r="1.4"/><circle cx="8" cy="8" r="1.4"/><circle cx="8" cy="13" r="1.4"/></svg>
                                    </button>
                                  )}
                                  <AnimatePresence>{roomParticipantMenuId === participant.id && (
                                    <PopoverSurface className={s.roomParticipantContextMenu} onClick={(event) => event.stopPropagation()}>
                                      <button type="button" onClick={() => startRoomCharacterRename(participant)}>
                                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
                                        {t('chat.sidebar.rename')}
                                      </button>
                                      <button type="button" onClick={() => startRoomCharacterPromptChange(participant.id)}>
                                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 21v-7"/><path d="M4 10V3"/><path d="M12 21v-9"/><path d="M12 8V3"/><path d="M20 21v-5"/><path d="M20 12V3"/><path d="M1 14h6"/><path d="M9 8h6"/><path d="M17 16h6"/></svg>
                                        {t('chat.room.changePrompt')}
                                      </button>
                                      {participant.owner_user_id === user?.id && (
                                        <button type="button" onClick={() => void toggleRoomCharacterAccess(participant)}>
                                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg>
                                          {participant.access === 'shared' ? t('chat.room.makePrivate') : t('chat.room.makeShared')}
                                        </button>
                                      )}
                                      <button type="button" className={s.roomParticipantContextDanger} onClick={() => void removeRoomCharacter(participant.id)}>
                                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                                        {t('chat.room.removeParticipant')}
                                      </button>
                                    </PopoverSurface>
                                  )}</AnimatePresence>
                                </>
                              )}
                            </DemoDraggableRoomParticipant>
                          ))}
                        </React.Fragment>
                      );
                    })}
                  </div>
                  <DragOverlay zIndex={10002} dropAnimation={null}>
                    {draggingRoomMemberId && (() => {
                      const member = roomMembers.find((item) => item.user_id === draggingRoomMemberId);
                      if (!member) return null;
                      const isSelf = member.user_id === user?.id;
                      const displayName = isSelf
                        ? (user?.name || user?.username || t('chat.room.you'))
                        : (member.name || `#${member.user_id}`);
                      return (
                        <div className={`${s.roomParticipantCard} ${s.roomParticipantCardOverlay}`} style={draggingRoomParticipantSize || undefined}>
                          <button type="button" className={s.roomParticipantDrag} tabIndex={-1}>
                            <svg width="12" height="16" viewBox="0 0 12 16" fill="currentColor"><circle cx="3" cy="3" r="1"/><circle cx="9" cy="3" r="1"/><circle cx="3" cy="8" r="1"/><circle cx="9" cy="8" r="1"/><circle cx="3" cy="13" r="1"/><circle cx="9" cy="13" r="1"/></svg>
                          </button>
                          <span className={`${s.roomParticipantAvatar} ${s.roomAvatarHuman}`}>{displayName.trim().charAt(0).toUpperCase()}</span>
                          <div className={s.roomParticipantInfo}>
                            <strong>{displayName}</strong>
                            <span>{t('chat.room.human')}</span>
                          </div>
                          {isSelf && <span className={s.roomParticipantYou}>{t('chat.room.you')}</span>}
                        </div>
                      );
                    })()}
                    {draggingRoomParticipantId && (() => {
                      const participant = roomCharacters.find((item) => item.id === draggingRoomParticipantId);
                      if (!participant) return null;
                      const index = roomCharacters.findIndex((item) => item.id === participant.id);
                      return (
                        <div className={`${s.roomParticipantCard} ${s.roomParticipantCardOverlay}`} style={draggingRoomParticipantSize || undefined}>
                          <button type="button" className={s.roomParticipantDrag} tabIndex={-1}>
                            <svg width="12" height="16" viewBox="0 0 12 16" fill="currentColor"><circle cx="3" cy="3" r="1"/><circle cx="9" cy="3" r="1"/><circle cx="3" cy="8" r="1"/><circle cx="9" cy="8" r="1"/><circle cx="3" cy="13" r="1"/><circle cx="9" cy="13" r="1"/></svg>
                          </button>
                          <span className={s.roomParticipantIndex}>{index + 1}</span>
                          <span className={`${s.roomParticipantAvatar} ${getRoomAvatarClass(participant.id)}`}>{getRoomInitial(participant.name)}</span>
                          <div className={s.roomParticipantInfo}>
                            <strong>{participant.name}</strong>
                            <span>{index === 0 ? t('chat.room.mainAssistant') : t('chat.room.character')}</span>
                          </div>
                        </div>
                      );
                    })()}
                  </DragOverlay>
                </DndContext>
                <div className={s.roomAddParticipantWrap}>
                  <AnimatePresence>
                  {changingRoomParticipantPromptId !== null && (() => {
                    const participant = roomCharacters.find((item) => item.id === changingRoomParticipantPromptId);
                    if (!participant) return null;
                    return (
                      <PopoverSurface key="change" className={s.roomPromptPicker} onClick={(event) => event.stopPropagation()}>
                        <div className={s.roomPromptPickerTitle}>{t('chat.room.changePrompt')}</div>
                        <PromptSelector
                          options={roomPrompts}
                          value={participant.source_prompt_id}
                          onChange={(promptId) => void changeRoomCharacterPrompt(promptId)}
                          disabled={roomSaving}
                          placeholder={t('chat.room.choosePrompt')}
                          maxVisibleItems={5}
                          allowCreate={false}
                        />
                      </PopoverSurface>
                    );
                  })()}
                  {addParticipantKind === 'choose' && (
                    <PopoverSurface key="choose" className={s.roomPromptPicker} onClick={(event) => event.stopPropagation()}>
                      <div className={s.roomPromptPickerTitle}>{t('chat.room.addParticipantKind')}</div>
                      <button type="button" className={s.roomAddKindOption} disabled={roomSaving} onClick={() => { setAddParticipantKind('bot'); }}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="4" y="8" width="16" height="12" rx="2"/><path d="M12 8V4M8 4h8M9 14h.01M15 14h.01"/></svg>
                        {t('chat.room.addBot')}
                      </button>
                      {isRoomAdmin && (
                        <button type="button" className={s.roomAddKindOption} disabled={roomSaving} onClick={() => { setAddParticipantKind(null); void createInviteLink(); }}>
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6M22 11h-6"/></svg>
                          {t('chat.room.addHuman')}
                        </button>
                      )}
                    </PopoverSurface>
                  )}
                  {addParticipantKind === 'bot' && (
                    <PopoverSurface key="bot" className={s.roomPromptPicker} onClick={(event) => event.stopPropagation()}>
                      <div className={s.roomPromptPickerTitle}>{t('chat.room.choosePrompt')}</div>
                      <PromptSelector
                        options={roomPrompts}
                        value={null}
                        onChange={(promptId) => void addRoomCharacter(promptId)}
                        disabled={roomSaving}
                        placeholder={t('chat.room.choosePrompt')}
                        maxVisibleItems={5}
                        allowCreate={false}
                      />
                    </PopoverSurface>
                  )}
                  {inviteLink && (
                    <PopoverSurface key="invite" className={s.roomPromptPicker} onClick={(event) => event.stopPropagation()}>
                      <div className={s.roomPromptPickerTitle}>{t('chat.room.inviteLinkTitle')}</div>
                      <div className={s.roomInviteLink}>{inviteLink}</div>
                      <div className={s.roomInviteActions}>
                        <button type="button" className={s.roomCreateButton} onClick={() => void copyInviteLink()}>
                          {inviteCopied ? t('chat.room.inviteCopied') : t('chat.room.copyInvite')}
                        </button>
                        <button type="button" className={s.roomInviteClose} onClick={() => setInviteLink(null)} aria-label={t('common.close')}>
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
                        </button>
                      </div>
                      <div className={s.roomInviteHint}>{t('chat.room.inviteHint')}</div>
                    </PopoverSurface>
                  )}
                  </AnimatePresence>
                  <button
                    type="button"
                    className={s.roomAddParticipant}
                    disabled={roomSaving}
                    onClick={(event) => {
                      event.stopPropagation();
                      setChangingRoomParticipantPromptId(null);
                      setInviteLink(null);
                      // Only admins can invite people; members jump straight to bots.
                      setAddParticipantKind((kind) => {
                        const next = kind === 'choose' ? null : 'choose';
                        return !isRoomAdmin && next === 'choose' ? 'bot' : next;
                      });
                    }}
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
                    {t('chat.room.addParticipant')}
                  </button>
                  {isRoomAdmin && (
                    <button
                      type="button"
                      className={`${s.roomAddParticipant} ${s.roomInvitesToggle}`}
                      disabled={roomSaving}
                      onClick={(event) => {
                        event.stopPropagation();
                        void toggleRoomInvites();
                      }}
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg>
                      {t('chat.room.manageInvites')}
                    </button>
                  )}
                </div>
              </div>
              {roomMembers.some(m => m.user_id === user?.id && m.role === 'admin') && (
                <button
                  type="button"
                  className={s.roomDeleteButton}
                  disabled={roomSaving}
                  onClick={() => void deleteRoom()}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                  {t('chat.room.deleteRoom')}
                </button>
              )}
              {roomMembers.some(m => m.user_id === user?.id && m.role === 'member') && (
                <button
                  type="button"
                  className={s.roomDeleteButton}
                  disabled={roomSaving}
                  onClick={() => void leaveRoom()}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><path d="M21 12H9"/></svg>
                  {t('chat.room.leaveRoom')}
                </button>
              )}
              </>
              )}
            </div>
          </motion.aside>
        )}
      </AnimatePresence>

  );
  const toolsSidebar = (
    <ToolsPanel key="tools" placement={layout.tools} side={layout.chatSide === 'right' ? 'left' : 'right'}
      plan={user?.plan || 'free'} isAdmin={user?.is_admin || 0} activeChatId={viewChatId}
      onImageClick={(src, msgId, url) => {
        setViewerImageSrc(src);
        setViewerImageMsgId(msgId ?? null);
        setViewerImageUrl(url ?? null);
      }} onChatSelect={selectChat} />
  );

  const shellConfirmationsJSON = JSON.stringify(confirmationCards.map(card => confirmationBridge.cards.find(item => item.id === confirmationCardId(card)) ?? ({
    id: confirmationCardId(card), title: card.props.title ?? card.props.proposal?.profile?.name ?? t('common.confirm'),
    summary: card.props.summary ?? '', ready: false, revision: 0, busy: false, customizable: true, content: [], fields: [], actions: [],
  })));
  const shellConfirmations = useMemo<AppearanceShellState['confirmations']>(() => JSON.parse(shellConfirmationsJSON), [shellConfirmationsJSON]);
  const themeEffectsBridge=useThemeEffectsBridge(themeSettings.state.scopeId,appearanceShell?.assets,ttsPlayback.status==='playing'||ttsPlayback.status==='loading');
  const toolSurfaces=useThemeToolSurfaces(JSON.stringify([api.API_BASE,user?.id??null]),viewChatId,(!!appearanceShell&&shellOpen)||hasWidgets,t);
  const shellState = useMemo<AppearanceShellState>(() => {
    const palette = appearanceProfile?.[appearanceTheme];
    const conversationReady = !!viewChatId && messagesChatIdRef.current === viewChatId && !loadingMessages;
    const canCompose = conversationReady && !sending && !preparingAttachments && !confirmationComposer.comment;
    const voiceStatus = voiceRequesting ? 'requesting' : isRecording ? 'recording' : isTranscribing ? 'transcribing' : 'idle';
    const modelsCurrent = modelCatalogEpochRef.current === modelScopeRef.current.epoch;
    const configuredLimit = modelsCurrent ? selectedContextLimit : null;
    const modelContext = modelsCurrent ? modelsCatalog.find(model => model.id === preferredModel)?.context_length ?? null : null;
    const contextLimit = configuredLimit && modelContext ? Math.min(configuredLimit, modelContext) : configuredLimit || modelContext;
    const tokens = conversationReady && contextTokensEpochRef.current === composerScopeRef.current.epoch ? contextTokens : null;
    const visibleChats: api.ChatInfo[] = searchQuery.trim().length >= 3
      ? [...new Map(searchResults.map(result => [result.chat_id, {
          id: result.chat_id, title: result.chat_title, folder_id: result.folder_id,
          created_at: result.created_at,
        }])).values()]
      : chats;
    const knownChats = new Map(chats.map(chat => [chat.id, chat]));
    return {
      scopeId: themeSettings.state.scopeId,
      themeEffects:themeEffectsBridge.preferences,themeAudio:themeEffectsBridge.audio,
      chats: visibleChats.map(chat => {
        const known = knownChats.get(chat.id);
        const isOwner = typeof known?.is_owner === 'boolean' ? known.is_owner : null;
        return { id: chat.id, title: chat.title || t('chat.sidebar.newChat'), folderId: chat.folder_id,
          updatedAt: chat.updated_at || chat.created_at, isOwner, botHidden: Boolean(known?.bot_hidden),
          actions: isOwner === null ? [] : ['rename', 'downloadDocx', 'move', 'setBotHidden', isOwner ? 'delete' : 'leave'] as AppearanceShellState['chats'][number]['actions'] };
      }),
      folders: chatFolders.map(folder => ({ id: folder.id, name: folder.name, count: folder.chat_count, actions: ['rename', 'delete'] as ('rename'|'delete')[] })),
      library: { busy: libraryBusy, operation: libraryStatus.scope === libraryScope && libraryStatus.epoch === libraryEpochRef.current ? libraryStatus.operation : null,
        filters:{promptId:demoPromptFilter==='all'?null:Number(demoPromptFilter),model:demoModelFilter==='all'?null:demoModelFilter,hasFiles:demoFilesFilter,hasImages:demoImagesFilter},filterOptions:chatFilterOptions,
        error: libraryStatus.scope === libraryScope && libraryStatus.epoch === libraryEpochRef.current ? libraryStatus.error : null, canCreateFolder: Boolean(user?.id), limits: { chatTitle: 120, folderName: 80 } },
      sections: [
        ...chatFolders.map(folder => ({ folderId: folder.id, key: `folder:${folder.id}` as ChatSectionKey })),
        { folderId: null, key: 'unfiled' as ChatSectionKey },
      ].map(section => {
        const paging = sectionPaging[section.key];
        return {
          folderId: section.folderId, total: paging?.total ?? 0,
          loaded: paging?.offset ?? 0, hasMore: paging?.hasMore ?? false,
          loading: paging?.loading ?? false,
        };
      }),
      view: shellView, conversation:{viewId:desktopView.viewId,chatId:viewChatId}, activeChatId:viewChatId, query: searchQuery,
      messages: workspaceContent && messagesChatIdRef.current === viewChatId ? messages.map(message => ({
        id: message.id, role: message.role, createdAt: message.created_at,
        agentId:message.agent_id??null,agentName:message.prompt_name??null,
        authorId:message.role==='user'?message.user_id??null:null,
        authorName:message.role==='user'?(roomMembers.find(member=>member.user_id===message.user_id)?.name??(message.user_id===user?.id?user?.name:null)??null):null,
        isOwn:message.role==='user'&&(!message.user_id||message.user_id===user?.id),
        timelineIndex: message.timeline_index ?? null, archived: Boolean(message.archived),
        info: appearanceMessageInfo(message),
        ...appearanceMessageContent(message, sending && message.id === streamingMsgId,
          name => t(`toolActivity.names.${name}`, { defaultValue: name })),
        variantIndex: message.variant_index ?? 0, variantCount: message.variant_count ?? 1,
        ...(canEditChatMessage(message, user?.id) && !message.questionnaire_response ? { editableContent: message.content } : {}),
        actions: appearanceMessageActions(message, { sending, forking, switchingVariant: switchingVariantId !== null,
          canEdit: canEditChatMessage(message, user?.id), canRegenerate: canRegenerateMessage(message),
          canRegenerateSpeech: isServerSpeechModel(getTtsSettings().modelId) && Boolean(message.audio?.url) && ttsPlayback.messageId !== message.id,
          canFork: otherRoomHumans.length === 0, canTelegram: Boolean(user?.telegram_linked) }),
      })) : [],
      speech: messagesChatIdRef.current === viewChatId && messages.some(message => message.id === ttsPlayback.messageId) ? ttsPlayback : { messageId: null, status: 'idle' },
      models: { loading: modelsLoading || !modelsCurrent, busy: modelsCurrent && modelBusy, error: modelsCurrent ? modelError : null, selectedId: modelsCurrent ? preferredModel : null,
        automaticLabel: t('chat.reasoning.auto'), automaticSupportsVision: modelsCurrent && (user?.plan === 'pro' ? autoSupportsVision.pro : autoSupportsVision.lite),
        contextLimit: configuredLimit,
        reasoning: { label: t('chat.reasoning.label'), selectedLevel: modelsCurrent ? reasoningLevel : null,
          options: (modelsCurrent ? availableLevels : []).map(value => ({ value, label: LEVEL_LABELS[String(value)] || String(value) })) },
        items: (modelsCurrent ? modelsCatalog : []).map(model => ({ id: model.id, name: model.name, description: model.description,
          supportsVision: Boolean(model.supports_vision), isFree: Boolean(model.is_free), contextLength: model.context_length ?? null,
          averageTokensPerSecond: model.avg_tokens_per_second ?? null, intelligenceTier: model.intel_tier ?? null, priceTier: model.price_tier ?? null })) },
      context: { showTokens, limit: contextLimit, tokens: tokens?.current_context_tokens ?? null,
        source:tokens?.context_source??null,measurementStale:tokens?.context_measurement_stale??false,
        summary:workspaceContent?appearanceContextSummary(tokens?.context_summary,t('chat.contextSummary.title')):null,
        cachePercent: tokens && tokens.latest_prompt_tokens > 0 ? Math.max(0, Math.min(100, Math.round(tokens.latest_cache_hit_tokens / tokens.latest_prompt_tokens * 100))) : null,
        messagesTokens: tokens?.messages_tokens ?? null, reasoningTokens: tokens?.reasoning_tokens ?? null,
        systemPromptTokens: tokens?.system_prompt_tokens ?? null, activeMessages: tokens?.active_messages ?? null, archivedMessages: tokens?.archived_messages ?? null,
        latest: tokens ? { modelName: tokens.latest_model_name, promptTokens: tokens.latest_prompt_tokens, completionTokens: tokens.latest_completion_tokens,
          totalTokens: tokens.latest_total_tokens, cacheHitTokens: tokens.latest_cache_hit_tokens, cacheMissTokens: tokens.latest_cache_miss_tokens, reasoningTokens: tokens.latest_reasoning_tokens } : null },
      voice: { status: voiceStatus, canStart: Boolean(canCompose && voiceStatus === 'idle'), error: voiceError,
        partialText: voicePartial,
        transcript: voiceTranscript?.epoch === composerScopeRef.current.epoch ? { id: voiceTranscript.id, text: voiceTranscript.text } : null },
      dice: { enabled: diceRollEnabled, mode: diceMode, value: diceValue, status: diceStatus, canControl: true },
      settings: themeSettings.state,tools:toolSurfaces.state,
      room:viewChatId&&!roomLoading?publicChatRoom({enabled:roomCreated,response_mode:roomMode,auto_respond:roomAutoRespond,next_agent_id:nextRoomParticipant,agents:roomCharacters,members:roomMembers},viewChatId,user?.id):undefined,
      confirmations: shellConfirmations,
      messagesLoading: loadingMessages || messagesChatIdRef.current !== viewChatId,
      hasOlderMessages: hasMoreMessages, olderMessagesLoading: loadingOlderMessages,
      sending,
      canSend: Boolean(canCompose && voiceStatus === 'idle'),
      attachmentCount: attachedImages.length + attachedDocuments.length,
      composer: { busy: preparingAttachments, error: attachmentError,
        items: [...attachedImages.map(image => ({ id: pendingAttachmentId(image), kind: 'image' as const, name: image.file.name,
          mimeType: image.mime_type, sizeBytes: image.size_bytes })), ...attachedDocuments.map(file => ({ id: pendingAttachmentId(file), kind: 'document' as const,
          name: file.filename, mimeType: file.file.type, sizeBytes: file.size_bytes }))],
        limits: { maxImageCount, maxImageBytes, maxDocumentBytes: MAX_DOC_SIZE, imageFormats: ALLOWED_IMAGE_FORMATS, documentExtensions: ALLOWED_DOC_EXTENSIONS } },
      loading: searchQuery.trim().length >= 3 ? searchLoading : loadingChats,
      locale, dark: appearanceTheme === 'dark',
      palette: {
        background: palette?.background ?? '#101722', text: palette?.text ?? '#e4ebf3',
        accent: palette?.accent ?? '#7da6cf', surface: palette?.surface ?? palette?.background ?? '#101722',
      },
      labels: {
        newChat: t('chat.sidebar.newChat'), allChats: t('chatWorkspace.allChats'),
        settings: t('settings.title'), search: t('chat.sidebar.searchPlaceholder'),
        loadMore: t('appearance.shellLoadMore'), loading: t('common.loading'),
        empty: t('chat.sidebar.nothingFound'),
        workLog: t('workLog.title'), reasoning: t('chat.message.reasoning'),
        download: t('common.download'), image: t('chat.image.photoAlt'), imageLoadFailed: t('messageImages.loadFailed'),
        copy: t('common.copy'), downloadDocx: t('chat.sidebar.downloadDocx'), sendTelegram: t('chat.message.sendTelegram'),
        save: t('common.save'), cancel: t('common.cancel'),
        fork: t('chat.message.createBranch'), edit: t('common.edit'), delete: t('common.delete'),
        regenerate: t('chat.message.regenerate'), regenerateHint: t('chat.message.regenerateWithHint'),
        speak: t('chat.message.speak'), regenerateSpeech: t('chat.message.regenerateSpeech'), pauseSpeech: t('appearance.pauseSpeech'), resumeSpeech: t('appearance.resumeSpeech'),
        stopSpeech: t('chat.message.stopSpeaking'), reviewConfirmation: t('appearance.reviewConfirmation'),
        previousVariant: t('chat.message.previousVariant'), nextVariant: t('chat.message.nextVariant'),
        renameChat: t('chat.sidebar.rename'), moveChat: t('chat.sidebar.folders.moveTo'),
        hideFromBot: t('chat.sidebar.hideFromBot'), showInBot: t('chat.sidebar.showInBot'), leaveChat: t('chat.room.leaveRoom'),
        createFolder: t('chat.sidebar.folders.create'), renameFolder: t('chat.sidebar.folders.rename'), deleteFolder: t('chat.sidebar.folders.delete'),
        unfiled: t('chat.sidebar.folders.unfiled'),
      },
    };
  }, [chats, chatFolders, sectionPaging, viewChatId, searchQuery, searchResults,
    searchLoading, loadingChats, locale, appearanceProfile, appearanceTheme, shellView, t,
    desktopView.viewId, workspaceContent, workspaceContent ? messages : null, loadingMessages, hasMoreMessages, loadingOlderMessages, sending,
    attachedImages, attachedDocuments, preparingAttachments, attachmentError, maxImageCount, maxImageBytes, pendingAttachmentId, confirmationComposer.comment, ttsPlayback, shellConfirmations,
    libraryBusy, libraryStatus, libraryScope,chatFilterOptions,demoPromptFilter,demoModelFilter,demoFilesFilter,demoImagesFilter, user?.id, user?.name, user?.telegram_linked, roomCharacters,roomCreated,roomMode,roomAutoRespond,nextRoomParticipant,roomMembers,roomLoading, otherRoomHumans.length, forking, switchingVariantId, streamingMsgId,
    modelsCatalog, modelsLoading, modelBusy, modelError, preferredModel, reasoningLevel, availableLevels, selectedContextLimit, autoSupportsVision, user?.plan, modelScope,
    diceRollEnabled, diceMode, diceValue, diceStatus, contextTokens, showTokens, voiceRequesting, isRecording, isTranscribing, voiceError, voiceTranscript, voicePartial, composerScope, themeSettings.state,toolSurfaces.state,themeEffectsBridge.preferences,themeEffectsBridge.audio]);
  const hasExternalWidget = hasWidgets && widgets.data?.instances.some(instance => !instance.collapsed
    && (instance.placement === 'desktop' || instance.placement === 'tray' || instance.placement === 'taskbar'));
  useNativeWidgetSpeechPublisher(desktopView.scope, shellState, viewId === 'main' && Boolean(user && hasExternalWidget));
  const handleShellAction = (action: AppearanceShellAction, fromWidget = false) => {
    const workspaceActions = fromWidget || appearanceShell?.scope === 'workspace';
    if (fromWidget && !appearanceShell && action.type === 'home') action = { type: 'openLibrary' };
    if(action.type==='focusView'){desktopView.focus();return;}
    if(action.type==='toolAction'){if((fromWidget || appearanceShell)&&canRunAppearanceAction(shellState,action))void toolSurfaces.handle(action).catch(error=>toast.error(error.message));return;}
    if(action.type==='themeAudio'||action.type==='themePreferences'){if((fromWidget || appearanceShell)&&canRunAppearanceAction(shellState,action))themeEffectsBridge.handle(action);return;}
    if (action.type === 'settingsAction') {
      if ((fromWidget || appearanceShell) && canRunAppearanceAction(shellState, action)) void themeSettings.handle(action);
      return;
    }
    if (action.type === 'setDiceMode') {
      if ((fromWidget || appearanceShell) && canRunAppearanceAction(shellState, action)) changeDiceMode(action.mode);
      return;
    }
    if (action.type === 'selectModel') {
      if ((fromWidget || appearanceShell) && canRunAppearanceAction(shellState, action)) void selectPreferredModel(action.id);
      return;
    }
    if (action.type === 'selectReasoning') {
      if ((fromWidget || appearanceShell) && canRunAppearanceAction(shellState, action)) void selectReasoningLevel(action.level);
      return;
    }
    if (action.type === 'voiceAction') {
      if (!workspaceActions || !canRunAppearanceAction(shellState, action)) return;
      if (action.action === 'start') void startRecording('theme');
      else if (action.action === 'stop') stopRecording();
      else cancelRecording();
      return;
    }
    if (action.type === 'chatMenuAction' || action.type === 'folderMenuAction') {
      if ((!fromWidget && !appearanceShell) || !canRunAppearanceAction(shellState, action)) return;
      if (action.type === 'chatMenuAction') {
        if (!chats.some(chat => chat.id === action.id)) return;
        if (action.action === 'rename') void renameSidebarChat(action.id, action.title!);
        else if (action.action === 'downloadDocx') void handleExportChat(action.id);
        else if (action.action === 'move') void moveDemoChat(action.id, action.folderId!);
        else if (action.action === 'setBotHidden') void setSidebarBotHidden(action.id, action.hidden!);
        else if (action.confirmed) void removeSidebarChat(action.id, action.action === 'leave');
      } else if (action.action === 'create') void createSidebarFolder(action.name!);
      else if (action.action === 'rename') void renameSidebarFolder(action.id!, action.name!);
      else if (action.confirmed) void deleteDemoFolder(action.id!);
    } else if (action.type === 'pasteAttachments') {
      if (workspaceActions && action.chatId === viewChatIdRef.current
          && canRunAppearanceAction(shellState, action)) void chooseComposerAttachments(action.files);
    } else if (action.type === 'composerAction') {
      if (!workspaceActions || action.chatId !== viewChatIdRef.current
          || composerBusyRef.current || !canRunAppearanceAction(shellState, action)) return;
      if (action.action === 'choose') { void chooseComposerAttachments(); return; }
      setAttachedImages(images => images.filter(image => {
        const remove = action.action === 'clear' || pendingAttachmentId(image) === action.id;
        if (remove) URL.revokeObjectURL(image.preview);
        return !remove;
      }));
      setAttachedDocuments(files => action.action === 'clear' ? [] : files.filter(file => pendingAttachmentId(file) !== action.id));
      setAttachmentError(null);
    } else if (action.type === 'contentAction') {
      if (!workspaceActions || action.chatId !== viewChatIdRef.current
          || messagesChatIdRef.current !== action.chatId || !canRunAppearanceAction(shellState, action)) return;
      const original = messagesRef.current.find(message => message.id === action.messageId && (message.variant_index ?? 0) === action.variantIndex);
      const displayed = shellState.messages.find(message => message.id === action.messageId && message.variantIndex === action.variantIndex);
      if (!original || !displayed) return;
      const references = appearanceContentReferences({ ...displayed, ...appearanceMessageContent(original, displayed.streaming, name => name) });
      const run = async () => {
        if ((action.action === 'openImage' || action.action === 'downloadImage') && action.url
            && allowedAppearanceImage(action.url) && references.images.has(action.url)) {
          const source = resolveImageUrl(action.url);
          if (action.action === 'openImage') openMessageImage(source, original.images?.some(image => image.url === action.url) ? original.id : undefined,
            original.images?.some(image => image.url === action.url) ? action.url : undefined);
          else await handleDownloadImage(source);
        } else if ((action.action === 'openAttachment' || action.action === 'downloadAttachment') && action.index !== undefined) {
          const file = original.attachments?.[action.index];
          if (!file) return;
          if (action.action === 'openAttachment') handleOpenEmailAttachment(file);
          else await handleDownloadImage(resolveImageUrl(file.url));
        } else if (action.action === 'openLink' && action.url && references.links.has(action.url)) {
          const link = parseMessageLink(action.url);
          if (link) await openMessageLink(link);
          else if (/^https?:\/\//i.test(action.url)) window.open(action.url, '_blank', 'noopener,noreferrer');
        } else if (action.action === 'copyText' && action.text && references.texts.some(text => text.includes(action.text!))) {
          await window.electronAPI.writeClipboardText(action.text);
        }
      };
      void run().catch(error => toast.error(error.message));
    } else if (action.type === 'confirmationPresentation') {
      setShellHandlesConfirmations(action.custom);
    } else if (action.type === 'confirmationAction' || action.type === 'confirmationField') {
      if (!canRunAppearanceAction(shellState, action)) return;
      if (action.type === 'confirmationField') {
        try { confirmationBridge.api.change(action.id, action.fieldId, action.value); }
        catch (error: any) { toast.error(error.message); }
      } else void confirmationBridge.api.execute(action.id, action.actionId, action.revision, action.comment).catch(error => toast.error(error.message));
    } else if (action.type === 'reviewConfirmation') {
      if (!canRunAppearanceAction(shellState, action)) return;
      setShellConfirmationRequest({ id: action.id });
      setShellOpen(false);
    } else if (action.type === 'speechAction') {
      if (action.chatId !== viewChatIdRef.current || !canRunAppearanceAction(shellState, action)) return;
      const result = action.action === 'pause' ? ttsPause() : action.action === 'resume' ? ttsResume() : ttsStop();
      void result.catch(error => toast.error(error.message));
    } else if (action.type === 'messageAction') {
      if (!workspaceActions || action.chatId !== viewChatIdRef.current
          || messagesChatIdRef.current !== action.chatId || !canRunAppearanceAction(shellState, action)) return;
      const message = messagesRef.current.find(message => message.id === action.messageId);
      if (!message || (message.variant_index ?? 0) !== action.variantIndex) return;
      const pendingKey = `${action.chatId}:${action.messageId}:${action.action}`;
      if (shellMessageActionsPending.current.has(pendingKey)) return;
      shellMessageActionsPending.current.add(pendingKey);
      const run = async () => {
        if (action.action === 'copy') handleCopyMessage(message.id);
        else if (action.action === 'downloadDocx') await handleDownloadDocx(message.id);
        else if (action.action === 'sendTelegram') await handleSendToTelegram(message.id);
        else if (action.action === 'fork') await handleForkFromMessage(message.id);
        else if (action.action === 'delete') await handleDeleteMessage(message.id);
        else if (action.action === 'edit' && typeof action.text === 'string') await handleSaveEdit(message.id, action.text);
        else if ((action.action === 'edit' && action.nativeEditor) || action.action === 'regenerateHint') {
          setShellOpen(false);
          if (action.action === 'edit') handleStartEdit(message.id);
          else { setRegenHintMsgId(message.id); setRegenHintText(''); }
          requestAnimationFrame(() => messagesScrollRef.current?.scrollToMessage(message.id));
        } else if (action.action === 'regenerate') {
          if (action.hint !== undefined) await handleRegenerateWithHint(message.id, action.hint);
          else await handleRegenerate(message.id);
        } else if (action.action === 'activateVariant') await handleActivateVariant(message.id, action.index!);
        else if (action.action === 'speak' || action.action === 'regenerateSpeech') {
          if (action.action === 'regenerateSpeech' && (!isServerSpeechModel(getTtsSettings().modelId) || !message.audio?.url)) return;
          if (action.action === 'speak' && ttsPlayback.messageId === message.id) { if (ttsPlayback.status === 'paused') await ttsResume(); return; }
          const text = messageSpeechText(message);
          ttsSpeak(message.id, text, text !== message.content && !message.audio?.source_text ? null : message.audio,
            (id, audio) => { if (viewChatIdRef.current === action.chatId) setMessages(previous => previous.map(item => item.id === id && (item.variant_index ?? 0) === action.variantIndex ? { ...item, audio } : item)); },
            { regenerate: action.action === 'regenerateSpeech', messageContent: message.content, onError: () => toast.error(t('chat.message.speechFailed')) });
        }
      };
      void run().catch(error => toast.error(error.message)).finally(() => shellMessageActionsPending.current.delete(pendingKey));
    } else if (action.type === 'home') {
      setShellView('home');
      setShellOpen(true);
    } else if (action.type === 'openChat') {
      setShellView('conversation');
      const result = searchResults.find(result => result.chat_id === action.id);
      if (result) setChats(previous => previous.some(chat => chat.id === result.chat_id) ? previous : [
        { id: result.chat_id, title: result.chat_title, folder_id: result.folder_id, created_at: result.created_at },
        ...previous,
      ]);
      void selectChat(action.id);
    } else if (action.type === 'sendMessage') {
      if (!workspaceActions || action.chatId !== viewChatIdRef.current
          || !shellState.canSend || shellSendPending.current) return;
      shellSendPending.current = true;
      void handleSend(action.text).finally(() => { shellSendPending.current = false; });
    } else if (action.type === 'stopGeneration') {
      if (action.chatId === viewChatIdRef.current) {
        cancelVoiceReply(action.chatId);
        api.stopRoomStream(action.chatId);
      }
    } else if (action.type === 'loadOlderMessages') {
      if (action.chatId === viewChatIdRef.current) void loadOlderMessages();
    } else if (action.type === 'openConversation') { setShellOpen(false); if (fromWidget && libraryOpen) closeChatLibrary(); }
    else if (action.type === 'attachFiles') { void chooseComposerAttachments(); }
    else if (action.type === 'newChat') void handleCreateChat();
    else if (action.type === 'loadMore') void loadChatSection(action.folderId);
    else if (action.type === 'search') handleSearchChange(action.query,action.filters);
    else if (action.type === 'openSettings') {
      const target = action.sectionId ? nativeSettingsTarget(action.sectionId, action.target, user?.is_admin === 1 || user?.role === 'admin', key => t(key)) : null;
      if (action.sectionId && !target) return;
      setSettingsTarget(target); setShowSettings(true);
    }
    else if (action.type === 'openLibrary') {
      setShellOpen(false);
      setSidebarCollapsed(false);
      if (tabsEnabled) setLibraryOpen(true);
    }
  };
  const readShellDocument = async (request: AppearanceBridgeRequest, context: import('../../main/theme-ai-types').ThemeRequestContext, surface: 'shell' | 'widget' = 'shell') => {
    if (request.method === 'service' || request.method === 'ai') return readRuntimeRequest(request, context, shellState.activeChatId, surface);
    if (request.method === 'settings') return themeSettings.request(request,context.onProgress);
    if (messagesChatIdRef.current !== request.chatId || viewChatIdRef.current !== request.chatId || !canReadAppearanceDocument(shellState, request))
      throw new Error('attachment_scope_changed');
    const message = messagesRef.current.find(message => message.id === request.messageId && (message.variant_index ?? 0) === request.variantIndex);
    const file = message?.attachments?.[request.index];
    if (!file || file.url !== request.url) throw new Error('attachment_scope_changed');
    if (!allowedAppearanceImage(file.url)) throw new Error('attachment_source_unavailable');
    const source = resolveImageUrl(file.url);
    return request.method === 'renderAttachmentPage' ? renderAttachmentPage(file, source, request.page!, request.width!) : readAttachmentPreview(file, source);
  };
  const resolvePendingImage = (id: string) => {
    const image = composerContextRef.current?.images.find(image => pendingAttachmentId(image) === id);
    return image ? `data:${image.mime_type};base64,${image.base64}` : null;
  };
  const shellVisible = Boolean(appearanceShell && shellOpen && !showSettings && !libraryOpen
    && !showAttachModal && !nativeConfirmationRequired && (shellHandlesConfirmations || !confirmationCards.some(card =>
      card.type !== AppearanceConfirmation && card.type !== WidgetConfirmation && card.type !== ChatLayoutConfirmation)));

  useEffect(() => {
    if (shellVisible && conversationRef.current) cancelRecording();
  }, [shellVisible, cancelRecording]);

  const widgetView = shellVisible ? shellView : viewChatId && !libraryOpen ? 'conversation' : 'home';
  const widgetState = useMemo<AppearanceShellState>(() =>
    widgetView === shellState.view ? shellState : { ...shellState, view: widgetView }, [shellState, widgetView]);

  return (
    <div className={s.layout} data-chat-view={viewId} onPointerDownCapture={desktopView.focus} onFocusCapture={desktopView.focus} data-shell-open={shellVisible} data-layout-side={layout.chatSide} data-layout-column={layout.column}
      data-layout-density={layout.chatList} data-layout-messages={layout.messages}
      data-layout-custom={Boolean(activeLayout || layoutPreview)}
    >
      {createPortal(<WidgetsHost loadWidgets={false} bridge={{
        state: widgetState,
        onAction: action => handleShellAction(action, true),
        onRequest: (request, context) => readShellDocument(request, context, 'widget'),
        onCancelRequest: themeSettings.cancelRequest,
        onRequestComplete: request => { if (request.method === 'settings') themeSettings.completeRequest(request.requestId); },
        resolvePendingImage,
      }} />, document.body)}
      {appearanceShell && (
        <AppearanceShell key={`${api.API_BASE}:${user?.id}`} shell={appearanceShell} state={hasWidgets && appearanceShell.scope !== 'workspace'
          ? { ...shellState, messages: [], context: shellState.context && { ...shellState.context, summary: null } }
          : shellState}
          theme={appearanceProfile?{id:appearanceProfile.id,name:appearanceProfile.name,revision:appearanceProfile.revision}:undefined}
          onRetry={()=>setShellOpen(true)}
          visible={shellVisible} onAction={handleShellAction} onClose={() => setShellOpen(false)}
          onReadDocument={readShellDocument} resolvePendingImage={resolvePendingImage} onVisibility={themeEffectsBridge.setVisible}
          onCancelRequest={themeSettings.cancelRequest}
          onRequestComplete={request => { if (request.method === 'settings') themeSettings.completeRequest(request.requestId); }}
          onFailure={retained => {
            if(!retained)setShellOpen(false);
          }} />
      )}
      {tabsEnabled && <div className={s.chatLibraryBackdrop} data-open={libraryOpen} onPointerDown={closeChatLibrary} />}
      {/* The keys preserve mounted chat, folder and tool state when the sides swap. */}
      {layout.chatSide === 'right'
        ? [toolsSidebar, conversation, roomSidebar, chatSidebar]
        : [chatSidebar, conversation, roomSidebar, toolsSidebar]}
      <AnimatePresence>
        {showSettings && (
          <SettingsModal
            key="settings-modal"
            initialSection={settingsTarget?.section}
            initialTarget={settingsTarget?.result}
            widgetProjectId={settingsTarget?.widgetProjectId}
            chatLayouts={layouts}
            initialAppearanceDraft={appearanceEditorDraft}
            onAppearancePreview={profile => {
              setAppearanceEditorDraft(profile);
              setShellView('home');
              setShowSettings(false);
              setShellOpen(true);
            }}
            initialLayoutDraft={layoutEditorDraft}
            onLayoutPreview={profile => {
              setLayoutEditorDraft(undefined);
              setShowSettings(false);
              setLayoutPreview({ profile });
              void queryClient.invalidateQueries({ queryKey: chatPromptKey.slice(0, 3) });
            }}
            onClose={() => {
              setAppearanceEditorDraft(undefined);
              setLayoutEditorDraft(undefined);
              setShowSettings(false);
              void queryClient.invalidateQueries({ queryKey: chatPromptKey.slice(0, 3) });
            }}
            onAccountChanged={loadChats}
            onAskMcpHelp={handleCreateChat}
            onChatCreated={async (chatId) => {
              await loadChats();
              await selectChat(chatId);
            }}
            onAuthInvalidated={() => {
              setShowSettings(false);
              logout();
              navigate('/login', { replace: true });
            }}
          />
        )}

        <RoomInvitesModal
          open={roomInvitesOpen}
          invites={roomInvites}
          loading={roomInvitesLoading}
          onClose={() => setRoomInvitesOpen(false)}
          onRevoke={(token) => void revokeInvite(token)}
          onCopy={(invite) => void copyInviteTokenLink(invite)}
          onCreate={() => void createInviteFromModal()}
        />
        {showAttachModal && (
          <AttachModal
            key="attach-modal"
            onClose={() => setShowAttachModal(false)}
            onAttach={handleAttachFromModal}
            currentImageCount={attachedImages.length}
            maxImageCount={maxImageCount}
            currentImageBytes={attachedImageBytes}
            maxTotalImageBytes={maxImageBytes}
          />
        )}

        <ConfirmDialog
          key="confirm-logout"
          open={showLogoutConfirm}
          title={t('chat.logoutDialog.title')}
          text={t('chat.logoutDialog.message')}
          confirmLabel={t('chat.logoutDialog.confirm')}
          onCancel={() => setShowLogoutConfirm(false)}
          onConfirm={performLogout}
        />

        <ConfirmDialog
          key="confirm-delete-chat"
          open={deletingChatId !== null}
          title={t('chat.deleteChat.title')}
          text={t('chat.deleteChat.message')}
          onCancel={() => setDeletingChatId(null)}
          onConfirm={handleConfirmDelete}
        />

        <ConfirmDialog
          key="confirm-delete-image"
          open={imageDeleteTarget !== null}
          title={t('chat.deleteImage.title')}
          text={t('chat.deleteImage.message')}
          onCancel={() => setImageDeleteTarget(null)}
          onConfirm={() => imageDeleteTarget && handleDeleteImage(imageDeleteTarget.messageId, imageDeleteTarget.url)}
          confirmLabel={deletingImage ? '...' : t('common.delete')}
        />

        {viewerImageSrc && <ImageViewerModal
          key="image-viewer"
          src={viewerImageSrc}
          downloadLabel={t('common.download')}
          deleteLabel={t('common.delete')}
          closeLabel={t('common.close')}
          onClose={() => setViewerImageSrc(null)}
          onDownload={() => void handleDownloadImage(viewerImageSrc)}
          onDelete={viewerImageMsgId !== null && viewerImageMsgId > 0 && viewerImageUrl
            ? () => {
              setViewerImageSrc(null);
              setImageDeleteTarget({ messageId: viewerImageMsgId, url: viewerImageUrl });
            }
            : undefined}
        />}

        {viewerAttachment && (
          <motion.div
            key="attachment-viewer"
            className={s.documentViewerOverlay}
            role="dialog"
            aria-modal="true"
            aria-label={viewerAttachment.name}
            onClick={() => setViewerAttachment(null)}
            variants={{
              hidden: { opacity: 0 },
              visible: { opacity: 1 },
              exit: { opacity: 0 },
            }}
            initial="hidden"
            animate="visible"
            exit="exit"
          >
            <motion.div
              className={s.documentViewerPanel}
              onClick={(event) => event.stopPropagation()}
              initial={{ opacity: 0, scale: 0.98, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.98, y: 8 }}
            >
              <div className={s.documentViewerHeader}>
                <div className={s.documentViewerHeading}>
                  <span className={s.documentViewerName}>{viewerAttachment.name}</span>
                  <span className={s.documentViewerSize}>
                    {viewerAttachment.size_bytes < 1024 * 1024
                      ? `${(viewerAttachment.size_bytes / 1024).toFixed(1)} KB`
                      : `${(viewerAttachment.size_bytes / (1024 * 1024)).toFixed(1)} MB`}
                  </span>
                </div>
                <div className={s.documentViewerActions}>
                  {viewerAttachment.url && (
                    <button
                      className={s.documentViewerAction}
                      onClick={() => handleDownloadImage(resolveImageUrl(viewerAttachment.url))}
                      title={t('common.download')}
                    >
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                        <polyline points="7 10 12 15 17 10" />
                        <line x1="12" y1="15" x2="12" y2="3" />
                      </svg>
                    </button>
                  )}
                  <button
                    className={s.documentViewerAction}
                    onClick={() => setViewerAttachment(null)}
                    title={t('common.close')}
                  >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <line x1="18" y1="6" x2="6" y2="18" />
                      <line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                  </button>
                </div>
              </div>
              <div className={s.documentViewerBody}>
                {viewerAttachment.url && isPdfAttachment(viewerAttachment) ? (
                  <PdfAttachmentPreview
                    src={resolveImageUrl(viewerAttachment.url)}
                    cacheKey={viewerAttachment.filename || viewerAttachment.url}
                    loadingLabel={t('common.loading')}
                    errorLabel={t('chat.attachmentPreview.loadFailed')}
                  />
                ) : viewerAttachment.url && isDocxAttachment(viewerAttachment) ? (
                  <DocxAttachmentPreview
                    src={resolveImageUrl(viewerAttachment.url)}
                    cacheKey={viewerAttachment.filename || viewerAttachment.url}
                    loadingLabel={t('common.loading')}
                    errorLabel={t('chat.attachmentPreview.loadFailed')}
                  />
                ) : viewerAttachment.extracted_text && isSpreadsheetAttachment(viewerAttachment) ? (
                  <div className={s.documentViewerSpreadsheet}>
                    <MarkdownRenderer content={viewerAttachment.extracted_text} />
                  </div>
                ) : viewerAttachment.extracted_text ? (
                  <pre className={s.documentViewerText}>{formatTextAttachment(viewerAttachment)}</pre>
                ) : (
                  <div className={s.documentViewerEmpty}>{t('chat.attachmentPreview.unavailable')}</div>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
