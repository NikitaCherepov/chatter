import { useChatWindow } from '../lib/chat-window-context';
import { Loader } from './Loader';
import { RoomSessions } from './RoomSessions';
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { DndContext, DragOverlay, closestCenter, useDraggable, useDroppable, type DragEndEvent } from '@dnd-kit/core';
import { AnimatePresence, motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import * as api from '../lib/api';
import { useAuth } from '../lib/auth';
import { useChatDraft } from '../lib/desktop-chat-view';
import { ChatDraftInput } from './ChatDraft';
import { PopoverSurface } from './PopoverSurface';
import { PromptSelector, type PromptOption } from './PromptSelector';
import s from '../pages/ChatPage.module.scss';

type Props = {
  open: boolean;
  chatId: number | null;
  room: api.ChatRoom;
  loading: boolean;
  saving: boolean;
  onClose: () => void;
  onCreate: () => void;
  onJoin: (chatId: number) => Promise<void>;
  onDelete: () => void;
  onLeave: () => void;
  onUpdateSettings: (patch: Parameters<typeof api.updateChatRoomSettings>[1]) => void;
  onAddAgent: (promptId: number) => void;
  onUpdateAgent: (agentId: number, patch: Parameters<typeof api.updateChatAgent>[2]) => void;
  onRemoveAgent: (agentId: number) => void;
  onRemoveMember: (memberId: number) => void;
  onReorder: (event: DragEndEvent) => void;
  onCreateInvite: () => Promise<string | undefined>;
  onManageInvites: () => void;
};

type Participant = { kind: 'member' | 'agent'; id: number };
type DraggedParticipant = Participant & { size?: { width: number; height: number } };

function DragHandleIcon() {
  return <svg width="12" height="16" viewBox="0 0 12 16" fill="currentColor"><circle cx="3" cy="3" r="1"/><circle cx="9" cy="3" r="1"/><circle cx="3" cy="8" r="1"/><circle cx="9" cy="8" r="1"/><circle cx="3" cy="13" r="1"/><circle cx="9" cy="13" r="1"/></svg>;
}

function DraggableParticipant({ kind, id, canDrag, children }: Participant & {
  canDrag: boolean;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const prefix = kind === 'member' ? 'room-member' : 'room-participant';
  const data = kind === 'member' ? { kind, memberId: id } : { kind, participantId: id };
  const { attributes, listeners, setNodeRef: dragRef, isDragging } = useDraggable({
    id: `${prefix}-drag-${id}`, data,
  });
  const { setNodeRef: dropRef, isOver } = useDroppable({
    id: `${prefix}-drop-${id}`, data,
  });

  return (
    <div
      ref={(node) => { dragRef(node); dropRef(node); }}
      className={`${s.roomParticipantCard} ${isDragging ? s.roomParticipantCardDragging : ''} ${isOver && !isDragging ? s.roomParticipantCardDropTarget : ''}`}
    >
      {canDrag && (
        <button type="button" className={s.roomParticipantDrag} aria-label={t('chat.room.reorder')} {...attributes} {...listeners}>
          <DragHandleIcon />
        </button>
      )}
      {children}
    </div>
  );
}

export function getRoomAvatarClass(participantId: number) {
  const variant = Math.abs(participantId) % 3;
  if (variant === 1) return s.roomAvatarAlice;
  if (variant === 2) return s.roomAvatarDetective;
  return s.roomAvatarVega;
}

export const getRoomInitial = (name: string) => name.trim().charAt(0).toUpperCase() || 'C';

export function ChatRoomSidebar({
  open, chatId, room, loading, saving, onClose, onCreate, onJoin, onDelete, onLeave,
  onUpdateSettings, onAddAgent, onUpdateAgent, onRemoveAgent, onRemoveMember, onReorder,
  onCreateInvite, onManageInvites,
}: Props) {
  const { t } = useTranslation();
  const window = useChatWindow();
  const { user } = useAuth();
  const { agents: roomCharacters, members: roomMembers, response_mode: roomMode, auto_respond: roomAutoRespond } = room;
  const myRole = roomMembers.find(member => member.user_id === user?.id)?.role;
  const isRoomAdmin = myRole === 'admin';
  const [dragging, setDragging] = useState<DraggedParticipant | null>(null);
  const [menu, setMenu] = useState<Participant | null>(null);
  const [changingRoomParticipantPromptId, setChangingRoomParticipantPromptId] = useState<number | null>(null);
  const [renamingRoomParticipantId, setRenamingRoomParticipantId] = useState<number | null>(null);
  const renamingRoomParticipantName = useChatDraft();
  const [addParticipantKind, setAddParticipantKind] = useState<'choose' | 'bot' | null>(null);
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [inviteCopied, setInviteCopied] = useState(false);
  const [joinRoomOpen, setJoinRoomOpen] = useState(false);
  const joinRoomLink = useChatDraft();
  const [joinRoomBusy, setJoinRoomBusy] = useState(false);
  const [roomPrompts, setRoomPrompts] = useState<PromptOption[]>([]);

  useEffect(() => {
    setAddParticipantKind(null);
    setChangingRoomParticipantPromptId(null);
    setMenu(null);
    setDragging(null);
    setRenamingRoomParticipantId(null);
    renamingRoomParticipantName.set('');
    setInviteLink(null);
    setInviteCopied(false);
  }, [chatId, renamingRoomParticipantName]);

  useEffect(() => {
    if (!menu && addParticipantKind === null && changingRoomParticipantPromptId === null) return;
    const dismiss = () => {
      setMenu(null);
      setAddParticipantKind(null);
      setChangingRoomParticipantPromptId(null);
    };
    window.addEventListener('click', dismiss);
    return () => window.removeEventListener('click', dismiss);
  }, [menu, addParticipantKind, changingRoomParticipantPromptId]);

  useEffect(() => {
    if (!inviteCopied) return;
    const timer = window.setTimeout(() => setInviteCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [inviteCopied]);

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

  const toggleMenu = (kind: Participant['kind'], id: number) => {
    setMenu(current => current?.kind === kind && current.id === id ? null : { kind, id });
  };

  const startRoomCharacterRename = (participant: api.ChatAgent) => {
    setMenu(null);
    setRenamingRoomParticipantId(participant.id);
    renamingRoomParticipantName.set(participant.name);
  };

  const finishRoomCharacterRename = () => {
    if (!chatId || !renamingRoomParticipantId || saving) return;
    const name = renamingRoomParticipantName.read().trim();
    setRenamingRoomParticipantId(null);
    renamingRoomParticipantName.set('');
    if (name) onUpdateAgent(renamingRoomParticipantId, { name });
  };

  const startRoomCharacterPromptChange = (participantId: number) => {
    setMenu(null);
    setAddParticipantKind(null);
    setChangingRoomParticipantPromptId(participantId);
  };

  const changeRoomCharacterPrompt = (promptId: number) => {
    if (!chatId || changingRoomParticipantPromptId === null || saving) return;
    setChangingRoomParticipantPromptId(null);
    onUpdateAgent(changingRoomParticipantPromptId, { prompt_id: promptId });
  };

  const createInviteLink = async () => {
    setAddParticipantKind(null);
    const link = await onCreateInvite();
    if (link) {
      setInviteCopied(false);
      setInviteLink(link);
    }
  };

  const copyInviteLink = async () => {
    if (!inviteLink) return;
    try {
      await navigator.clipboard.writeText(inviteLink);
      setInviteCopied(true);
    } catch {
      toast.error(t('auth.error.generic'));
    }
  };

  const joinRoom = async () => {
    if (joinRoomBusy) return;
    const token = api.parseRoomInviteToken(joinRoomLink.read());
    if (!token) {
      toast.error(t('chat.room.invalidInviteLink'));
      return;
    }
    setJoinRoomBusy(true);
    try {
      const { chat_id } = await api.joinRoomByInvite(token);
      setJoinRoomOpen(false);
      joinRoomLink.set('');
      await onJoin(chat_id);
      toast.success(t('chat.room.joined'));
    } catch (error) {
      console.error('Failed to join room:', error);
      toast.error(t('chat.room.joinFailed'));
    } finally {
      setJoinRoomBusy(false);
    }
  };

  return (
    <AnimatePresence initial={false}>
      {open && (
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
              <button type="button" className={s.roomCloseBtn} onClick={onClose} aria-label={t('common.close')}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
              </button>
            </div>

            {loading ? (
              <div className={s.roomCreateState}><Loader inline>{t('common.loading')}</Loader></div>
            ) : !room.enabled ? (
              <div className={s.roomCreateState}>
                <button
                  type="button"
                  className={s.roomCreateButton}
                  disabled={!chatId || saving}
                  onClick={onCreate}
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
                    <ChatDraftInput
                      className={s.roomJoinInput}
                      draft={joinRoomLink}
                      placeholder={t('chat.room.inviteLinkPlaceholder')}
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
                  <button type="button" disabled={saving} className={roomMode === 'manual' ? s.roomModeActive : ''} onClick={() => onUpdateSettings({ response_mode: 'manual' })}>
                    {t('chat.room.manual')}
                  </button>
                  <button type="button" disabled={saving} className={roomMode === 'round' ? s.roomModeActive : ''} onClick={() => onUpdateSettings({ response_mode: 'round' })}>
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
                    disabled={saving}
                    onClick={() => onUpdateSettings({ auto_respond: !roomAutoRespond })}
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
                    const { kind, memberId, participantId } = active.data.current ?? {};
                    const id = Number(kind === 'member' ? memberId : participantId);
                    const rect = active.rect.current.initial;
                    setDragging(Number.isSafeInteger(id) ? {
                      kind, id, size: rect ? { width: rect.width, height: rect.height } : undefined,
                    } : null);
                    setMenu(null);
                  }}
                  onDragCancel={() => setDragging(null)}
                  onDragEnd={event => {
                    setDragging(null);
                    onReorder(event);
                  }}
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
                          <DraggableParticipant kind="member" id={member.user_id} canDrag={isRoomAdmin && roomMembers.length > 1}>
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
                                    toggleMenu('member', member.user_id);
                                  }}
                                >
                                  <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><circle cx="8" cy="3" r="1.4"/><circle cx="8" cy="8" r="1.4"/><circle cx="8" cy="13" r="1.4"/></svg>
                                </button>
                                <AnimatePresence>{menu?.kind === 'member' && menu.id === member.user_id && (
                                  <PopoverSurface className={s.roomParticipantContextMenu} onClick={(event) => event.stopPropagation()}>
                                    <button type="button" className={s.roomParticipantContextDanger} onClick={() => { setMenu(null); onRemoveMember(member.user_id); }}>
                                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="m17 8 5 5M22 8l-5 5"/></svg>
                                      {t('chat.room.removeMember')}
                                    </button>
                                  </PopoverSurface>
                                )}</AnimatePresence>
                              </>
                            )}
                          </DraggableParticipant>
                          {memberAgents.map((participant, index) => (
                            <DraggableParticipant kind="agent" id={participant.id} key={participant.id} canDrag={roomCharacters.length > 1}>
                              <span className={s.roomParticipantIndex}>{index + 1}</span>
                              <span className={`${s.roomParticipantAvatar} ${getRoomAvatarClass(participant.id)}`}>{getRoomInitial(participant.name)}</span>
                              <div className={s.roomParticipantInfo}>
                                {renamingRoomParticipantId === participant.id ? (
                                  <ChatDraftInput
                                    className={s.roomParticipantRenameInput}
                                    draft={renamingRoomParticipantName}
                                    maxLength={80}
                                    onClick={(event) => event.stopPropagation()}
                                    onBlur={finishRoomCharacterRename}
                                    onKeyDown={(event) => {
                                      if (event.key === 'Enter') finishRoomCharacterRename();
                                      if (event.key === 'Escape') {
                                        setRenamingRoomParticipantId(null);
                                        renamingRoomParticipantName.set('');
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
                                    toggleMenu('agent', participant.id);
                                  }}
                                >
                                  <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><circle cx="8" cy="3" r="1.4"/><circle cx="8" cy="8" r="1.4"/><circle cx="8" cy="13" r="1.4"/></svg>
                                </button>
                              )}
                              <AnimatePresence>{menu?.kind === 'agent' && menu.id === participant.id && (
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
                                    <button type="button" onClick={() => onUpdateAgent(participant.id, { access: participant.access === 'shared' ? 'private' : 'shared' })}>
                                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg>
                                      {participant.access === 'shared' ? t('chat.room.makePrivate') : t('chat.room.makeShared')}
                                    </button>
                                  )}
                                  <button type="button" className={s.roomParticipantContextDanger} onClick={() => { setMenu(null); onRemoveAgent(participant.id); }}>
                                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                                    {t('chat.room.removeParticipant')}
                                  </button>
                                </PopoverSurface>
                              )}</AnimatePresence>
                            </DraggableParticipant>
                          ))}
                        </React.Fragment>
                      );
                    })}
                  </div>
                  {createPortal(<DragOverlay zIndex={10002} dropAnimation={null}>
                    {dragging?.kind === 'member' && (() => {
                      const member = roomMembers.find((item) => item.user_id === dragging.id);
                      if (!member) return null;
                      const isSelf = member.user_id === user?.id;
                      const displayName = isSelf
                        ? (user?.name || user?.username || t('chat.room.you'))
                        : (member.name || `#${member.user_id}`);
                      return (
                        <div className={`${s.roomParticipantCard} ${s.roomParticipantCardOverlay}`} style={dragging.size}>
                          <button type="button" className={s.roomParticipantDrag} tabIndex={-1}>
                            <DragHandleIcon />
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
                    {dragging?.kind === 'agent' && (() => {
                      const participant = roomCharacters.find((item) => item.id === dragging.id);
                      if (!participant) return null;
                      const index = roomCharacters.findIndex((item) => item.id === participant.id);
                      return (
                        <div className={`${s.roomParticipantCard} ${s.roomParticipantCardOverlay}`} style={dragging.size}>
                          <button type="button" className={s.roomParticipantDrag} tabIndex={-1}>
                            <DragHandleIcon />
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
                  </DragOverlay>, window.document.body)}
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
                          onChange={changeRoomCharacterPrompt}
                          disabled={saving}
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
                      <button type="button" className={s.roomAddKindOption} disabled={saving} onClick={() => setAddParticipantKind('bot')}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="4" y="8" width="16" height="12" rx="2"/><path d="M12 8V4M8 4h8M9 14h.01M15 14h.01"/></svg>
                        {t('chat.room.addBot')}
                      </button>
                      {isRoomAdmin && (
                        <button type="button" className={s.roomAddKindOption} disabled={saving} onClick={() => void createInviteLink()}>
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
                        onChange={(promptId) => { setAddParticipantKind(null); onAddAgent(promptId); }}
                        disabled={saving}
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
                    disabled={saving}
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
                      disabled={saving}
                      onClick={(event) => {
                        event.stopPropagation();
                        onManageInvites();
                      }}
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg>
                      {t('chat.room.manageInvites')}
                    </button>
                  )}
                  {isRoomAdmin && chatId && user && <RoomSessions key={chatId} chatId={chatId} userId={user.id} />}
                </div>
              </div>
              {isRoomAdmin && (
                <button
                  type="button"
                  className={s.roomDeleteButton}
                  disabled={saving}
                  onClick={onDelete}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                  {t('chat.room.deleteRoom')}
                </button>
              )}
              {myRole === 'member' && (
                <button
                  type="button"
                  className={s.roomDeleteButton}
                  disabled={saving}
                  onClick={onLeave}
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
}
