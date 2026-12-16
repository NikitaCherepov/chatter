import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import * as api from '../lib/api';
import { Loader } from './Loader';
import s from '../pages/ChatPage.module.scss';
import styles from './RoomSessions.module.scss';

export function RoomSessions({ chatId, userId }: { chatId: number; userId: number }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={`${s.roomAddParticipant} ${s.roomInvitesToggle}`}
        aria-expanded={open} onClick={() => setOpen(v => !v)}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" aria-hidden>
          <path d="m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5" />
        </svg>
        {t('chat.room.sessions.title')}
      </button>
      {open && <SessionList chatId={chatId} userId={userId} />}
    </>
  );
}

function SessionList({ chatId, userId }: { chatId: number; userId: number }) {
  const { t } = useTranslation();
  const [confirm, setConfirm] = useState<string | null>(null);
  const list = useQuery({
    queryKey: ['room-sessions', api.API_BASE, userId, chatId],
    queryFn: ({ signal }) => api.listRoomSessions(chatId, signal),
    retry: false, gcTime: 0, staleTime: 0,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.deleteRoomSession(chatId, id),
    onSettled: () => { setConfirm(null); void list.refetch(); },
    retry: false,
  });
  const busy = remove.isPending || list.isFetching;
  const rows = list.data?.sessions ?? [];
  return (
    <section className={styles.sessions} aria-label={t('chat.room.sessions.title')}>
      <header className={styles['sessions__header']}>
        {list.isPending ? <Loader inline>{t('common.loading')}</Loader> :
          <span>{rows.length} / {list.data?.limit ?? 16}</span>}
        <button type="button" disabled={busy} onClick={() => { remove.reset(); setConfirm(null); void list.refetch(); }}>
          {t('chat.room.sessions.refresh')}
        </button>
      </header>
      {(list.isError || remove.isError) && <span role="alert">{t('chat.room.sessions.error')}</span>}
      {list.isSuccess && !rows.length && <span>{t('chat.room.sessions.empty')}</span>}
      {rows.length > 0 && <div className={s.roomInviteList}>
        {rows.map(row => (
          <div className={s.roomInviteItem} key={row.id}>
            <strong>{row.name}</strong>
            <span>{t('chat.room.sessions.online', { total: row.online })}{row.governed && ' · ' + t('chat.room.sessions.rules')}</span>
            {confirm === row.id && <span>{t('chat.room.sessions.confirm')}</span>}
            <div className={s.roomInviteItemActions}>
              {confirm === row.id && <button type="button" disabled={busy} onClick={() => setConfirm(null)}>{t('common.cancel')}</button>}
              <button type="button" disabled={busy} className={s.roomInviteRevoke}
                onClick={() => { if (confirm === row.id) remove.mutate(row.id); else setConfirm(row.id); }}>
                {remove.isPending && remove.variables === row.id ? <Loader inline /> : t('common.delete')}
              </button>
            </div>
          </div>
        ))}
      </div>}
    </section>
  );
}
