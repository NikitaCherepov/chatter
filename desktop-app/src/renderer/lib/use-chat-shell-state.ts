import { useMemo, useEffect, type ReactElement } from 'react';
import { useComposerActivity } from './use-composer-activity';
import type { TFunction } from 'i18next';
import type { AppearanceShellState } from '../../main/appearance-shell-types';
import { confirmationCardId } from '../components/ConfirmationCard';
import type { useChatDialogs } from '../components/ChatDialogs';
import type { AuthResponse } from './api';
import type { AppearanceProfile } from './appearance-schema';
import { projectShellContext, projectShellMessages } from './chat-shell-content';
import type { useDesktopChatView } from './desktop-chat-view';
import { useNativeWidgetSpeechPublisher } from './native-widget-speech';
import { publicChatRoom } from './theme-room-requests';
import { useThemeToolSurfaces } from './theme-tool-surfaces';
import { getTtsSettings, isServerSpeechModel, type TtsPlaybackState } from './tts';
import type { useChatAttachments } from './use-chat-attachments';
import type { useChatDelivery } from './use-chat-delivery';
import type { useChatDice } from './use-chat-dice';
import type { useChatHistory } from './use-chat-history';
import type { useChatLibrary } from './use-chat-library';
import type { useChatMessageActions } from './use-chat-message-actions';
import type { useChatModels } from './use-chat-models';
import { useThemeEffectsBridge } from './use-theme-effects';
import type { useThemeSettings } from './use-theme-settings';
import type { useChatRoom } from './useChatRoom';
import type { useChatVoice } from './useChatVoice';
import type { useConfirmationBridge } from './useConfirmationBridge';
import type { useConfirmationComposer } from './useConfirmationComposer';
import type { useWidgets } from './widgets';

export type ChatShellBindings = {
  user: AuthResponse['user'] | null;
  t: TFunction;
  desktopView: ReturnType<typeof useDesktopChatView>;
  themeSettings: ReturnType<typeof useThemeSettings>;
  libraryOpen: boolean;
  library: ReturnType<typeof useChatLibrary>;
  history: ReturnType<typeof useChatHistory>;
  messageActions: ReturnType<typeof useChatMessageActions>;
  models: ReturnType<typeof useChatModels>;
  voice: ReturnType<typeof useChatVoice>;
  dice: ReturnType<typeof useChatDice>;
  attachments: ReturnType<typeof useChatAttachments>;
  dialogs: ReturnType<typeof useChatDialogs>;
  confirmationBridge: ReturnType<typeof useConfirmationBridge>;
  ttsPlayback: TtsPlaybackState;
};

type Options = ChatShellBindings & {
  locale: string;
  appearanceProfile: AppearanceProfile | null;
  appearanceTheme: 'light' | 'dark';
  shellOpen: boolean;
  shellView: AppearanceShellState['view'];
  shellHandlesConfirmations: boolean;
  widgets: ReturnType<typeof useWidgets>;
  hasWidgets: boolean;
  delivery: ReturnType<typeof useChatDelivery>;
  roomState: ReturnType<typeof useChatRoom>;
  confirmationComposer: ReturnType<typeof useConfirmationComposer>;
  confirmationCards: ReactElement<any>[];
  nativeConfirmationRequired: boolean;
  hasPendingRequests: boolean;
  sending: boolean;
  showTokens: boolean;
  diceRollEnabled: boolean;
  composerEpoch: number;
};

/** One view-scoped snapshot for the appearance shell, embedded widgets and native speech. */
export function useChatShellState(options: Options) {
  const {
    t,
    locale,
    desktopView,
    user,
    appearanceProfile,
    appearanceTheme,
    shellOpen,
    shellView,
    shellHandlesConfirmations,
    themeSettings,
    widgets,
    hasWidgets,
    libraryOpen,
    dialogs,
    confirmationBridge,
    confirmationComposer,
    confirmationCards,
    hasPendingRequests,
    nativeConfirmationRequired,
    sending,
    showTokens,
    diceRollEnabled,
    ttsPlayback,
    composerEpoch,
  } = options;
  const { chatId: viewChatId, viewId } = desktopView;
  const { shellLibrary } = options.library;
  const {
    messages,
    messagesChatIdRef,
    loadingMessages,
    loadingOlderMessages,
    hasMoreMessages,
    contextTokens,
  } = options.history;
  const { streamingMsgId, streamingState } = options.delivery;
  const { forking, switchingVariantId } = options.messageActions;
  const { shellModels, contextLimit } = options.models;
  const {
    sidebar: { room, loading: roomLoading },
    canRegenerateMessage,
    otherRoomHumans,
  } = options.roomState;
  const {
    conversationActive,
    conversationRef,
    cancelRecording,
    voiceRequesting,
    isRecording,
    isTranscribing,
    voiceError,
    voiceTranscript,
    voicePartial,
    callStatus,
    conversationStatus,
    conversationMuted,
  } = options.voice;
  const { diceMode, diceValue, diceStatus } = options.dice;
  const { preparingAttachments, shellComposer } = options.attachments;
  const appearanceShell = appearanceProfile?.shell;
  const workspaceContent = appearanceShell?.scope === 'workspace' || hasWidgets;
  const activity = useComposerActivity(viewId, viewChatId, !!(appearanceShell || hasWidgets || appearanceProfile?.effectSource));
  const shellConfirmationsJSON = JSON.stringify(
    confirmationCards.map(
      (card) =>
        confirmationBridge.cards.find((item) => item.id === confirmationCardId(card)) ?? {
          id: confirmationCardId(card),
          title: card.props.title ?? card.props.proposal?.profile?.name ?? t('common.confirm'),
          summary: card.props.summary ?? '',
          ready: false,
          revision: 0,
          busy: false,
          customizable: true,
          content: [],
          fields: [],
          actions: [],
        },
    ),
  );
  const shellConfirmations = useMemo<AppearanceShellState['confirmations']>(
    () => JSON.parse(shellConfirmationsJSON),
    [shellConfirmationsJSON],
  );
  const themeEffectsBridge = useThemeEffectsBridge(
    themeSettings.state.scopeId,
    appearanceShell?.assets,
    ttsPlayback.status === 'playing' || ttsPlayback.status === 'loading',
  );
  const toolSurfaces = useThemeToolSurfaces(
    desktopView.scope,
    viewChatId,
    (!!appearanceShell && shellOpen) || hasWidgets,
    t,
  );

  // Voice levels, dice ticks and library updates should not remap the entire conversation.
  const currentHistory = messagesChatIdRef.current === viewChatId;
  const published = workspaceContent && currentHistory ? messages : null;
  const hasAudio = useMemo(() => published?.some((message) => message.audio?.url), [published]);
  const serverSpeech = Boolean(hasAudio && isServerSpeechModel(getTtsSettings().modelId));
  const playingHere =
    currentHistory &&
    ttsPlayback.messageId !== null &&
    messages.some((message) => message.id === ttsPlayback.messageId);
  const shellMessages = useMemo(() => {
    if (!published?.length) return [];
    return projectShellMessages(published, {
      user,
      members: room.members,
      sending,
      streamingMsgId,
      forking,
      switchingVariant: switchingVariantId !== null,
      canRegenerateMessage,
      canFork: otherRoomHumans.length === 0,
      serverSpeech,
      playingMessageId: ttsPlayback.messageId,
      toolLabel: (name) => t(`toolActivity.names.${name}`, { defaultValue: name }),
    });
  }, [
    published,
    serverSpeech,
    // useChatRoom derives regeneration rights from this user and room.
    user?.id,
    user?.name,
    user?.telegram_linked,
    room,
    sending,
    streamingMsgId,
    forking,
    switchingVariantId,
    otherRoomHumans.length,
    ttsPlayback.messageId,
    t,
  ]);

  const labels = useMemo<AppearanceShellState['labels']>(
    () => ({
      newChat: t('chat.sidebar.newChat'),
      allChats: t('chatWorkspace.allChats'),
      tools: t('tools.panel.tools'),
      settings: t('settings.title'),
      search: t('chat.sidebar.searchPlaceholder'),
      loadMore: t('appearance.shellLoadMore'),
      loading: t('common.loading'),
      empty: t('chat.sidebar.nothingFound'),
      workLog: t('workLog.title'),
      reasoning: t('chat.message.reasoning'),
      download: t('common.download'),
      image: t('chat.image.photoAlt'),
      imageLoadFailed: t('messageImages.loadFailed'),
      copy: t('common.copy'),
      downloadDocx: t('chat.sidebar.downloadDocx'),
      sendTelegram: t('chat.message.sendTelegram'),
      save: t('common.save'),
      cancel: t('common.cancel'),
      fork: t('chat.message.createBranch'),
      edit: t('common.edit'),
      delete: t('common.delete'),
      regenerate: t('chat.message.regenerate'),
      regenerateHint: t('chat.message.regenerateWithHint'),
      speak: t('chat.message.speak'),
      regenerateSpeech: t('chat.message.regenerateSpeech'),
      pauseSpeech: t('appearance.pauseSpeech'),
      resumeSpeech: t('appearance.resumeSpeech'),
      stopSpeech: t('chat.message.stopSpeaking'),
      reviewConfirmation: t('appearance.reviewConfirmation'),
      previousVariant: t('chat.message.previousVariant'),
      nextVariant: t('chat.message.nextVariant'),
      renameChat: t('chat.sidebar.rename'),
      moveChat: t('chat.sidebar.folders.moveTo'),
      hideFromBot: t('chat.sidebar.hideFromBot'),
      showInBot: t('chat.sidebar.showInBot'),
      leaveChat: t('chat.room.leaveRoom'),
      createFolder: t('chat.sidebar.folders.create'),
      renameFolder: t('chat.sidebar.folders.rename'),
      deleteFolder: t('chat.sidebar.folders.delete'),
      unfiled: t('chat.sidebar.folders.unfiled'),
    }),
    [t, locale],
  );

  const shellState = useMemo<AppearanceShellState>(() => {
    const palette = appearanceProfile?.[appearanceTheme];
    const conversationReady = !!viewChatId && currentHistory && !loadingMessages;
    const canCompose =
      conversationReady &&
      !conversationActive &&
      !sending &&
      !preparingAttachments &&
      !confirmationComposer.comment;
    const voiceStatus = conversationActive
      ? 'idle'
      : voiceRequesting
        ? 'requesting'
        : isRecording
          ? 'recording'
          : isTranscribing
            ? 'transcribing'
            : 'idle';
    const tokens = conversationReady ? contextTokens : null;
    return {
      scopeId: themeSettings.state.scopeId,
      themeEffects: themeEffectsBridge.preferences,
      themeAudio: themeEffectsBridge.audio,
      ...shellLibrary,
      view: shellView,
      conversation: { viewId: desktopView.viewId, chatId: viewChatId },
      activeChatId: viewChatId,
      messages: shellMessages,
      speech: playingHere ? ttsPlayback : { messageId: null, status: 'idle' },
      models: shellModels,
      context: projectShellContext(
        tokens,
        contextLimit,
        showTokens,
        workspaceContent,
        t('chat.contextSummary.title'),
      ),
      voice: {
        status: voiceStatus,
        canStart: Boolean(canCompose && voiceStatus === 'idle'),
        error: voiceError,
        call: {
          status: callStatus,
          label: conversationStatus,
          muted: conversationMuted,
          canStart: Boolean(canCompose && voiceStatus === 'idle' && !room.enabled && !roomLoading),
        },
        partialText: voicePartial,
        transcript:
          voiceTranscript?.epoch === composerEpoch
            ? { id: voiceTranscript.id, text: voiceTranscript.text }
            : null,
      },
      dice: {
        enabled: diceRollEnabled,
        mode: diceMode,
        value: diceValue,
        status: diceStatus,
        canControl: true,
      },
      settings: themeSettings.state,
      tools: toolSurfaces.state,
      room: viewChatId && !roomLoading ? publicChatRoom(room, viewChatId, user?.id) : undefined,
      confirmations: shellConfirmations,
      messagesLoading: loadingMessages || !currentHistory,
      hasOlderMessages: hasMoreMessages,
      olderMessagesLoading: loadingOlderMessages,
      sending,
      // Agent completion can precede chat_queue_done. Don't flash "waiting" after the final token.
      ...activity,
      generation: !sending || streamingState === 'done' ? 'idle'
        : currentHistory && streamingMsgId != null && streamingState !== 'idle' ? streamingState : 'waiting',
      canSend: Boolean(canCompose && voiceStatus === 'idle'),
      attachmentCount: shellComposer.items.length,
      composer: shellComposer,
      locale,
      dark: appearanceTheme === 'dark',
      palette: {
        background: palette?.background ?? '#101722',
        text: palette?.text ?? '#e4ebf3',
        accent: palette?.accent ?? '#7da6cf',
        surface: palette?.surface ?? palette?.background ?? '#101722',
      },
      labels,
    };
  }, [
    shellLibrary,
    activity,
    viewChatId,
    locale,
    appearanceProfile,
    appearanceTheme,
    shellView,
    t,
    desktopView.viewId,
    workspaceContent,
    currentHistory,
    labels,
    playingHere,
    shellMessages,
    streamingState,
    streamingMsgId,
    loadingMessages,
    hasMoreMessages,
    loadingOlderMessages,
    sending,
    preparingAttachments,
    shellComposer,
    confirmationComposer.comment,
    ttsPlayback,
    shellConfirmations,
    user?.id,
    room,
    roomLoading,
    shellModels,
    contextLimit,
    diceRollEnabled,
    diceMode,
    diceValue,
    diceStatus,
    contextTokens,
    showTokens,
    voiceRequesting,
    isRecording,
    isTranscribing,
    voiceError,
    voiceTranscript,
    voicePartial,
    conversationActive,
    conversationMuted,
    callStatus,
    conversationStatus,
    composerEpoch,
    themeSettings.state,
    toolSurfaces.state,
    themeEffectsBridge.preferences,
    themeEffectsBridge.audio,
  ]);
  const hasExternalWidget =
    hasWidgets &&
    widgets.data?.instances.some(
      (instance) =>
        !instance.collapsed &&
        (instance.placement === 'desktop' ||
          instance.placement === 'tray' ||
          instance.placement === 'taskbar'),
    );
  useNativeWidgetSpeechPublisher(
    desktopView.scope,
    shellState,
    viewId === 'main' && Boolean(user && hasExternalWidget),
  );

  const shellVisible = Boolean(
    appearanceShell &&
    shellOpen &&
    !dialogs.blocksShell &&
    !libraryOpen &&
    !nativeConfirmationRequired &&
    (shellHandlesConfirmations || !hasPendingRequests),
  );
  useEffect(() => {
    if (shellVisible && conversationRef.current) cancelRecording();
  }, [shellVisible, conversationRef, cancelRecording]);

  const widgetView = shellVisible
    ? shellView
    : viewChatId && !libraryOpen
      ? 'conversation'
      : 'home';
  const widgetState = useMemo<AppearanceShellState>(
    () => (widgetView === shellState.view ? shellState : { ...shellState, view: widgetView }),
    [shellState, widgetView],
  );
  // A widget can need full chat data even while a home-only theme is mounted.
  const appearanceState = useMemo<AppearanceShellState>(() => {
    if (!appearanceShell || appearanceShell.scope === 'workspace') return shellState;
    return {
      ...shellState,
      messages: [],
      voice: shellState.voice && { ...shellState.voice, call: undefined },
      context: shellState.context && { ...shellState.context, summary: null },
    };
  }, [appearanceShell, shellState]);

  return { shellState, appearanceState, widgetState, shellVisible, toolSurfaces, themeEffectsBridge };
}
