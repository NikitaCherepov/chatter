import { useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence } from 'framer-motion';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { SavedTranscript, TranscriptEntry } from '../../main/voice-transcription-contract';
import { timecode } from '../lib/transcript';
import { ConfirmDialog } from './ConfirmDialog';
import { Icon } from './Icon';
import s from './TranscriptionTool.module.scss';

export function DeleteTranscript({ scope, entry, onDeleted }: {
  scope: string; entry: TranscriptEntry; onDeleted: () => void;
}) {
  const { t } = useTranslation();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  async function remove() {
    setBusy(true);
    try {
      await window.electronAPI.transcripts!.remove(scope, entry.id);
      onDeleted();
    } catch { toast.error(t('tools.transcription.deleteFailed')); }
    finally { setBusy(false); setConfirm(false); }
  }
  return <>
    <button className={s.trash} onClick={() => setConfirm(true)} title={t('common.delete')}
      aria-label={t('tools.transcription.deleteName', { name: entry.name })}>
      <Icon name="trash" size={16}/>
    </button>
    {createPortal(<AnimatePresence>
      {confirm && <ConfirmDialog open title={t('tools.transcription.deleteTitle')}
        text={t('tools.transcription.deleteText', { name: entry.name })}
        onCancel={() => !busy && setConfirm(false)} onConfirm={() => void remove()} confirmDisabled={busy}/>}
    </AnimatePresence>, document.body)}
  </>;
}

export function TranscriptHistory({ scope, restore }: { scope: string; restore: (item: SavedTranscript) => void }) {
  const { t, i18n } = useTranslation();
  const archive = window.electronAPI.transcripts!;
  const [opening, setOpening] = useState(false);
  const history = useQuery({
    queryKey: ['transcripts', scope], queryFn: () => archive.list(scope), networkMode: 'always',
    refetchOnWindowFocus: 'always', gcTime: 0, retry: false,
  });
  async function open(id: string) {
    setOpening(true);
    try { restore(await archive.open(scope, id)); }
    catch { toast.error(t('tools.transcription.openFailed')); void history.refetch(); }
    finally { setOpening(false); }
  }
  if (history.isError) return <div role="alert" className={s.error}>{t('tools.transcription.openFailed')}</div>;
  if (!history.data?.length) return null;
  const date = new Intl.DateTimeFormat(i18n.resolvedLanguage, { dateStyle: 'medium', timeStyle: 'short' });
  return <section className={s.history}>
    <div className={s.row}>
      <strong>{t('tools.transcription.history')} · {history.data.length}</strong>
      <button className={s.folder} onClick={() => void archive.showFolder(scope).catch(() => toast.error(t('tools.transcription.openFailed')))}>
        <Icon name="folder" size={15}/>{t('tools.transcription.folder')}
      </button>
    </div>
    {history.data.map(entry => <div key={entry.id} className={s.entry}>
      <button className={s.open} disabled={opening} onClick={() => void open(entry.id)}>
        <span className={s.art}><Icon name={entry.audioUrl ? 'voice' : 'file'} size={18}/></span>
        <span className={s.file}>
          <strong title={entry.name}>{entry.name}</strong>
          <small>{timecode(entry.processed)} · {date.format(entry.createdAt)}
            {entry.status !== 'done' && ' · ' + t('tools.transcription.' + entry.status)}
          </small>
        </span>
      </button>
      <DeleteTranscript scope={scope} entry={entry} onDeleted={() => void history.refetch()}/>
    </div>)}
  </section>;
}
