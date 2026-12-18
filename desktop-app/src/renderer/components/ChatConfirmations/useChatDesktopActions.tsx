import {
  useCallback,
  useEffect,
  useEffectEvent,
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
import { confirmationCardId, type ConfirmationComposer } from '../ConfirmationCard';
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
  confirmationComposer: ConfirmationComposer;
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
  confirmationComposer,
}: DesktopActionsOptions) {
  const { chatId: viewChatId, select: setViewChatId } = desktopView;
  const { openAttachment, openMessageImage } = dialogs;
  const [pendingMacros, setPendingMacros] = useState<
    Array<{ title: string; description?: string; commands: string[] }>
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
  }, [viewChatId, userId]);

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

  const { handleDesktopRequest, confirmationArrivalRef, pendingCards } = useChatConfirmations({
    viewChatId,
    setViewChatId,
    handleOpenEmailAttachment,
  });

  const recordArrival = (id: string) => {
    const order = confirmationArrivalRef.current;
    if (!order.has(id)) order.set(id, order.size);
  };

  const handleIncomingDesktopAction = (action: api.DesktopActionPayload) => {
    if (action.action === 'suggest_chat_layout' && action.value) {
      try {
        const value = action.value as ChatLayoutProposal;
        if (typeof value.proposal_id !== 'string') return;
        const profile = parseChatLayoutProfile(value.profile);
        recordArrival(value.proposal_id);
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
      recordArrival(value.proposal_id);
      setSkillProposals(items => [...items.filter(item => item.id !== value.id), value]);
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
      recordArrival(value.proposal_id);
      setWidgetProposals((items) => [
        ...items.filter((item) => item.projectId !== value.projectId || item.scope !== value.scope),
        value,
      ]);
      return;
    }
    if (action.action === 'suggest_appearance' && action.value) {
      try {
        const value = action.value as AppearanceProposal,
          profile = parseAppearanceProfile(value.profile);
        if (typeof value.proposal_id !== 'string') return;
        recordArrival(value.proposal_id);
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
          { title: val.title!, description: val.description, commands: val.commands! },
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

  const confirmationCards = [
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
    // Keep the proposal for cancel/restore, but remove both its native dialog
    // and projected theme card while the user is trying the proposed interface.
    ...appearanceProposals
      .filter((proposal) => proposal.profile.id !== appearancePreview?.id)
      .map((proposal) => (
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
  const pendingConfirmationIds = confirmationCards.map(confirmationCardId).join('\n');
  useEffect(() => {
    if (
      confirmationComposer.comment &&
      !pendingConfirmationIds.split('\n').includes(confirmationComposer.comment.id)
    )
      confirmationComposer.cancel();
  }, [pendingConfirmationIds, confirmationComposer.comment?.id, confirmationComposer.busy]);

  return {
    handleIncomingDesktopAction,
    handleOpenEmailAttachment,
    confirmationCards,
    confirmationArrivalRef,
    hasPendingRequests: pendingCards.length > 0,
    pendingMacros,
    setPendingMacros,
    resolveLayoutProposal,
    appearanceEditorDraft,
    setAppearanceEditorDraft,
  };
}
