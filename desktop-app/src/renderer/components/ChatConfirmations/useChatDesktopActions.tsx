import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import * as api from '../../lib/api';
import { APPEARANCE_APPLIED_EVENT } from '../../lib/appearance-runtime';
import { parseAppearanceProfile, type AppearanceProfile } from '../../lib/appearance-schema';
import type { ChatLayouts } from '../../lib/chat-layout-service';
import { parseChatLayoutProfile, type ChatLayoutProfile } from '../../lib/chat-layout-schema';
import { dispatchMapData, openTool } from '../../lib/tools';
import type { useChatLibrary } from '../../lib/use-chat-library';
import type { useChatHistory } from '../../lib/use-chat-history';
import type { useDesktopChatView } from '../../lib/desktop-chat-view';
import type { WidgetProposal } from '../../lib/widget-preview';
import type { useChatDialogs } from '../ChatDialogs';
import type { AppearanceProposal } from '../AppearanceConfirmation';
import type { ChatLayoutProposal } from '../ChatLayoutPanel';
import { confirmationCardId } from '../ConfirmationCard';
import { lazyView } from '../LazyView';
import { WidgetConfirmation } from '../WidgetConfirmation';
import type { SkillPrompt } from '../SkillConfirmation';
import { useChatConfirmations } from './useChatConfirmations';
import type { EmailAttachment } from './types';

const SkillConfirmation = lazyView(() => import('../SkillConfirmation').then(m => m.SkillConfirmation));
const AppearanceConfirmation = lazyView(() =>
  import('../AppearanceConfirmation').then((m) => m.AppearanceConfirmation),
);
const ChatLayoutConfirmation = lazyView(() =>
  import('../ChatLayoutPanel').then((m) => m.ChatLayoutConfirmation),
);

export type ChatLayoutPreview = { profile: ChatLayoutProfile; proposalId?: string };

type DesktopActionsOptions = {
  desktopView: ReturnType<typeof useDesktopChatView>;
  userId?: number;
  dialogs: ReturnType<typeof useChatDialogs>;
  messagesRef: ReturnType<typeof useChatHistory>['messagesRef'];
  setChats: ReturnType<typeof useChatLibrary>['setChats'];
  layouts: ChatLayouts;
  setLayoutPreview: Dispatch<SetStateAction<ChatLayoutPreview | undefined>>;
  appearancePreview: AppearanceProfile | null;
  fallbackChatId: number | null;
};

/** Direct desktop requests and actions forwarded from a chat stream share the same review queue. */
export function useChatDesktopActions({
  desktopView,
  userId,
  dialogs,
  messagesRef,
  setChats,
  layouts,
  setLayoutPreview,
  appearancePreview,
  fallbackChatId,
}: DesktopActionsOptions) {
  const { chatId: viewChatId, select: setViewChatId } = desktopView;
  const { openAttachment, openMessageImage } = dialogs;
  const [pendingMacros, setPendingMacros] = useState<
    Array<{ chatId?: number; title: string; description?: string; commands: string[] }>
  >([]);
  const [appearanceProposals, setAppearanceProposals] = useState<AppearanceProposal[]>([]);
  const [widgetProposals, setWidgetProposals] = useState<WidgetProposal[]>([]);
  const [skillProposals, setSkillProposals] = useState<SkillPrompt[]>([]);
  const [layoutProposals, setLayoutProposals] = useState<ChatLayoutProposal[]>([]);
  useEffect(() => {
    setAppearanceProposals([]);
    setWidgetProposals([]);
    setSkillProposals([]);
    setLayoutProposals([]);
    setPendingMacros([]);
  }, [userId]);

  const resolveLayoutProposal = (id: string) => {
    setLayoutProposals((items) => items.filter((item) => item.proposal_id !== id));
    setLayoutPreview((preview) => (preview?.proposalId === id ? undefined : preview));
  };
  const [appearanceEditorDraft, setAppearanceEditorDraft] = useState<AppearanceProfile>();
  useEffect(() => {
    const done = (event: Event) => {
      setAppearanceEditorDraft(undefined);
      const { id, revision } = (event as CustomEvent).detail;
      // A previewed proposal is temporarily absent from the queue, so its card
      // cannot receive the applied event. Resolve it here while it is suspended.
      setAppearanceProposals((items) =>
        items.filter((item) => item.profile.id !== id || item.profile.revision !== revision),
      );
    };
    window.addEventListener(APPEARANCE_APPLIED_EVENT, done);
    return () => window.removeEventListener(APPEARANCE_APPLIED_EVENT, done);
  }, []);
  useEffect(() => setAppearanceEditorDraft(undefined), [userId, api.API_BASE]);

  const handleOpenEmailAttachment = useCallback(
    (attachment: EmailAttachment) => {
      if (attachment.mime_type.toLowerCase().startsWith('image/')) {
        openMessageImage(api.resolveImageUrl(attachment.url));
        return;
      }

      const existingAttachment = messagesRef.current
        .flatMap((message) => message.attachments || [])
        .find((candidate) => candidate.url === attachment.url);

      const encodedFilename = attachment.url.split('/').pop()?.split(/[?#]/)[0] || attachment.name;
      let filename = encodedFilename;
      try {
        filename = decodeURIComponent(encodedFilename);
      } catch {
        // Keep the encoded filename when the URL contains malformed escaping.
      }

      openAttachment({
        ...attachment,
        filename: existingAttachment?.filename || filename,
        extracted_text: existingAttachment?.extracted_text || '',
      });
    },
    [messagesRef, openMessageImage, openAttachment],
  );

  const { handleDesktopRequest, arrivals, recordArrival, pendingCards } = useChatConfirmations({
    setViewChatId,
    handleOpenEmailAttachment,
  });

  const handleIncomingDesktopAction = (action: api.DesktopActionPayload) => {
    if (action.chat_id !== undefined && (!Number.isSafeInteger(action.chat_id) || action.chat_id <= 0 || api.isNewspaperChat(action.chat_id)))
      action = { ...action, chat_id: undefined };
    if (action.action === 'suggest_chat_layout' && action.value) {
      try {
        const value = action.value as ChatLayoutProposal;
        if (typeof value.proposal_id !== 'string') return;
        const profile = parseChatLayoutProfile(value.profile);
        recordArrival(value.proposal_id, action.chat_id);
        setLayoutProposals((items) =>
          items.some((item) => item.proposal_id === value.proposal_id)
            ? items
            : [...items, { proposal_id: value.proposal_id, profile }],
        );
      } catch {
        /* Ignore invalid payloads from an incompatible server. */
      }
      return;
    }
    if (action.action === 'suggest_skill' && action.value) {
      const value = action.value as SkillPrompt;
      if (!value.proposal_id || !value.id || !value.version || value.scope !== api.localSkillScope()) return;
      recordArrival(value.proposal_id, action.chat_id);
      setSkillProposals(items => [...items.filter(item => item.id !== value.id || arrivals.current.get(item.proposal_id)?.chatId !== action.chat_id), value]);
      return;
    }
    if (action.action === 'suggest_widget' && action.value) {
      const value = action.value as WidgetProposal;
      if (
        typeof value.proposal_id !== 'string' ||
        typeof value.projectId !== 'string' ||
        typeof value.version !== 'string' ||
        typeof value.scope !== 'string'
      )
        return;
      recordArrival(value.proposal_id, action.chat_id);
      setWidgetProposals((items) => [
        ...items.filter((item) => item.projectId !== value.projectId || item.scope !== value.scope ||
          arrivals.current.get(item.proposal_id)?.chatId !== action.chat_id),
        value,
      ]);
      return;
    }
    if (action.action === 'suggest_appearance' && action.value) {
      try {
        const value = action.value as AppearanceProposal,
          profile = parseAppearanceProfile(value.profile);
        if (typeof value.proposal_id !== 'string') return;
        recordArrival(value.proposal_id, action.chat_id);
        setAppearanceProposals((items) =>
          items.some((item) => item.proposal_id === value.proposal_id)
            ? items
            : [
                ...items,
                { proposal_id: value.proposal_id, profile, local_draft: value.local_draft },
              ],
        );
      } catch {
        /* Ignore invalid proposals from an incompatible server. */
      }
      return;
    }
    if (action.action === 'suggest_macro' && action.value) {
      const val = action.value as { title?: string; description?: string; commands?: string[] };
      if (val.title && val.commands?.length) {
        setPendingMacros((prev) => [
          ...prev,
          { chatId: action.chat_id, title: val.title!, description: val.description, commands: val.commands! },
        ]);
      }
    }
    if (action.action === 'chat_title_update' && action.value) {
      const val = action.value as { chat_id?: number; title?: string };
      if (val.chat_id && val.title) {
        setChats((prev) =>
          prev.map((c) => (c.id === val.chat_id ? { ...c, title: val.title! } : c)),
        );
      }
    }
    handleDesktopRequest(action);
  };

  const onDesktopAction = useEffectEvent(handleIncomingDesktopAction);
  useEffect(() => api.onDesktopAction((action) => onDesktopAction(action)), []);

  useEffect(() => {
    const open = (event: Event) => {
      openTool((event as CustomEvent<{ toolId?: string }>).detail?.toolId);
    };
    window.addEventListener('chatter:open-tool', open);
    const unsubscribe = api.onMapUpdate((data) => {
      openTool('map');
      dispatchMapData(data);
    });
    return () => {
      unsubscribe();
      window.removeEventListener('chatter:open-tool', open);
    };
  }, []);

  // A preview temporarily hides the proposal from both the queue and the sidebar.
  const visibleAppearances = useMemo(() => appearanceProposals.filter(
    proposal => proposal.profile.id !== appearancePreview?.id,
  ), [appearanceProposals, appearancePreview?.id]);

  // Keep the memoized chat list stable while replies are streaming.
  const pendingCounts = useMemo(() => {
    const counts = new Map<number, number>();
    const count = (id?: number) => {
      if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
    };
    for (const card of pendingCards) count(arrivals.current.get(confirmationCardId(card))?.chatId);
    for (const proposal of [...skillProposals, ...layoutProposals, ...widgetProposals, ...visibleAppearances]) {
      count(arrivals.current.get(proposal.proposal_id)?.chatId);
    }
    for (const macro of pendingMacros) count(macro.chatId);
    return counts.size ? counts : undefined;
  }, [arrivals, pendingCards, skillProposals, layoutProposals, widgetProposals, visibleAppearances, pendingMacros]);

  const cards = [
    ...skillProposals.map(proposal => (
      <SkillConfirmation key={proposal.proposal_id} proposal={proposal}
        onResolved={() => setSkillProposals(items => items.filter(item => item.proposal_id !== proposal.proposal_id))} />
    )),
    ...layoutProposals.map((proposal) => (
      <ChatLayoutConfirmation
        key={proposal.proposal_id}
        proposal={proposal}
        layouts={layouts}
        onPreview={() =>
          setLayoutPreview({ profile: proposal.profile, proposalId: proposal.proposal_id })
        }
        onResolved={() => resolveLayoutProposal(proposal.proposal_id)}
      />
    )),
    ...widgetProposals.map((proposal) => (
      <WidgetConfirmation
        key={proposal.proposal_id}
        proposal={proposal}
        onResolved={() =>
          setWidgetProposals((items) =>
            items.filter((item) => item.proposal_id !== proposal.proposal_id),
          )
        }
      />
    )),
    ...visibleAppearances.map((proposal) => (
      <AppearanceConfirmation
        key={proposal.proposal_id}
        proposal={proposal}
        onResolved={() =>
          setAppearanceProposals((items) =>
            items.filter((item) => item.proposal_id !== proposal.proposal_id),
          )
        }
      />
    )),
    ...pendingCards,
  ];
  // Keep requests alive across pane changes. The null group belongs to the app dialog.
  const arrival = (card: typeof cards[number]) => arrivals.current.get(confirmationCardId(card));
  const byChat = new Map<number | null, typeof cards>();
  cards.sort((a, b) => (arrival(a)?.order ?? Infinity) - (arrival(b)?.order ?? Infinity));
  for (const card of cards) {
    const id = arrival(card)?.chatId ?? null;
    const group = byChat.get(id) ?? [];
    group.push(card);
    byChat.set(id, group);
  }
  const macrosFor = (chatId: number | null) => {
    const items = pendingMacros.filter(item => (item.chatId ?? fallbackChatId) === chatId);
    return { items, onDismiss: (index: number) => setPendingMacros(all => all.filter(item => item !== items[index])) };
  };

  return {
    handleIncomingDesktopAction,
    handleOpenEmailAttachment,
    cardsFor: (chatId: number) => byChat.get(chatId) ?? [],
    globalCards: byChat.get(null) ?? [],
    pendingCounts,
    hasPendingRequests: pendingCards.some(card => arrival(card)?.chatId === viewChatId),
    macrosFor,
    resolveLayoutProposal,
    appearanceEditorDraft,
    setAppearanceEditorDraft,
  };
}
