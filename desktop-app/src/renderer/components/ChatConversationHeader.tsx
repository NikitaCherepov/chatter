import React, { type ReactNode } from 'react';
import { AnimatePresence } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import type { ChatLayout } from '../lib/chat-layout-schema';
import { setToolsPanelState } from '../lib/tools';
import type { useChatHistory } from '../lib/use-chat-history';
import type { useChatModels } from '../lib/use-chat-models';
import type { useChatRoom } from '../lib/useChatRoom';
import { ChatFindBar } from './ChatFindBar';
import { PaneControls } from './ChatWindows';
import { Icon } from './Icon';
import { ChatContextUsage, ChatModelControls } from './ChatModelControls';
import { getRoomAvatarClass, getRoomInitial } from './ChatRoomSidebar';
import { MemoryPopover } from './MemoryPopover';
import s from '../pages/ChatPage.module.scss';

export function ChatEmptyState({ toolsTrigger, children }: { toolsTrigger: ReactNode; children?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className={s.emptyState}>
      {toolsTrigger && <div className={s.emptyToolsTrigger}>{toolsTrigger}</div>}
      <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="var(--accent-icon-placeholder)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
      </svg>
      <p className={s.emptyStateText}>{t('chat.empty.selectOrCreate')}</p>
      {children}
    </div>
  );
}

export function ChatPanePicker({ chats, activeId, onSelect, onCreate, onClose }: {
  chats: readonly { id: number; title: string }[];
  activeId: number | null;
  onSelect: (id: number) => void;
  onCreate: () => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [creating, setCreating] = React.useState(false);
  const close = t('chatWindows.close');
  return <ChatEmptyState toolsTrigger={
    <button type="button" className={s.chatFindTrigger} onClick={onClose} title={close} aria-label={close}>
      <Icon name="close" size={16} />
    </button>
  }>
    <div className={s.paneChoices}>
      <button type="button" className={s.sidebarNewChat} disabled={creating} onClick={async () => {
        setCreating(true);
        try { await onCreate(); } finally { setCreating(false); }
      }}>
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="M7 1v12M1 7h12" />
        </svg>
        <span>{t('chat.sidebar.newChat')}</span>
      </button>
      {chats.filter(chat => chat.id !== activeId).slice(0, 3).map(chat =>
        <button key={chat.id} type="button" className={s.chatItem} onClick={() => onSelect(chat.id)}>
          <Icon name="chat" size={15} />
          <span className={s.chatItemTitle}>{chat.title || t('chat.sidebar.newChat')}</span>
          <Icon name="next" size={13} />
        </button>
      )}
    </div>
  </ChatEmptyState>;
}

type HeaderProps = {
  chatId: number;
  title?: string;
  userName?: string | null;
  locale: string;
  showTokens: boolean;
  headerDetails: ChatLayout['headerDetails'];
  toolsTrigger: ReactNode;
  history: Pick<ReturnType<typeof useChatHistory>, 'chatFind' | 'contextTokens'>;
  modelControls: ReturnType<typeof useChatModels>['controls'];
  roomState: Pick<ReturnType<typeof useChatRoom>, 'sidebar' | 'controllableRoomAgents' | 'otherRoomHumans'>;
  roomOpen: boolean;
  setRoomOpen: (open: boolean) => void;
  sending: boolean;
  runRoomAgentSequence: (ids: number[]) => Promise<void>;
};

export function ChatConversationHeader({
  chatId, title, userName, locale, showTokens, headerDetails, toolsTrigger,
  history: { chatFind, contextTokens }, modelControls, roomState, roomOpen, setRoomOpen,
  sending, runRoomAgentSequence,
}: HeaderProps) {
  const { t } = useTranslation();
  const { sidebar, otherRoomHumans } = roomState;
  const { enabled: roomCreated, agents: roomCharacters } = sidebar.room;
  return (
    <>
      <AnimatePresence>
        {chatFind.open && <ChatFindBar find={chatFind} />}
      </AnimatePresence>
      <div className={s.chatTopBar}>
        <div className={s.headerIdentity}>
          <PaneControls>
            <h1 key={chatId} className={s.chatTitle} title={title}>{title || t('chat.sidebar.chats')}</h1>
          </PaneControls>
          <div className={s.headerWidgetSpace} data-widget-dock="top" />
        </div>
        <ChatModelControls key={chatId} {...modelControls} showTokens={showTokens} />
        <div className={s.chatTopActions}>
          {toolsTrigger}
          <button
            type="button"
            className={`${s.chatFindTrigger} ${chatFind.open ? s.chatFindTriggerActive : ''}`}
            onClick={chatFind.show}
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
              if (!roomOpen) setToolsPanelState({ isOpen: false });
              setRoomOpen(!roomOpen);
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
                  <span className={`${s.roomAvatar} ${s.roomAvatarHuman}`}>{(userName || 'Y').trim().charAt(0).toUpperCase()}</span>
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
          <MemoryPopover chatId={chatId} compactTrigger preferredModel={modelControls.preferredModel} />
          {showTokens && headerDetails === 'full' && (
            <ChatContextUsage contextTokens={contextTokens} locale={locale} />
          )}
        </div>
      </div>
      {roomCreated && roomState.controllableRoomAgents.length > 0 && (
        <RoomTurnBar roomState={roomState} sending={sending} runRoomAgentSequence={runRoomAgentSequence} />
      )}
    </>
  );
}

function RoomTurnBar({ roomState, sending, runRoomAgentSequence }: Pick<HeaderProps, 'roomState' | 'sending' | 'runRoomAgentSequence'>) {
  const { t } = useTranslation();
  const { sidebar, controllableRoomAgents } = roomState;
  const { response_mode: roomMode, next_agent_id: nextRoomParticipant } = sidebar.room;
  return (
    <div className={s.roomTurnBar}>
      {roomMode === 'manual' ? (
        <>
          <span className={s.roomTurnLabel}>{t('chat.room.whoRespondsNext')}</span>
          <div className={s.roomTurnParticipants}>
            {controllableRoomAgents.map((participant) => (
              <button
                key={participant.id}
                type="button"
                className={`${s.roomTurnParticipant} ${nextRoomParticipant === participant.id ? s.roomTurnParticipantActive : ''}`}
                onClick={() => void sidebar.onUpdateSettings({ next_agent_id: participant.id })}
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
    </div>
  );
}
