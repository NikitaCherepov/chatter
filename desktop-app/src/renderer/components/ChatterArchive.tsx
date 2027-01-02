import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ApiError, trackDesktopOperation } from '../lib/api';
import { discardArchive, exportArchive, importArchive, previewArchive, type ArchiveCounts, type ArchivePreview } from '../lib/chatter-archive';
import { useInvalidateMemory } from '../lib/memory-queries';
import { ConfirmDialog } from './ConfirmDialog';
import { Icon } from './Icon';
import s from './SettingsModal.module.scss';

const prefix = 'settings.data.chatter.';
const errors = ['transfer_invalid', 'transfer_quota', 'transfer_token_quota', 'transfer_expired', 'transfer_busy',
  'transfer_too_large', 'transfer_memory_unavailable'];

export function ChatterArchive({ onImported }: { onImported: () => Promise<void> }) {
  const { t, i18n } = useTranslation();
  const invalidateMemory = useInvalidateMemory();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<'saving' | 'reading' | 'importing'>();
  const [preview, setPreview] = useState<ArchivePreview>();
  const [result, setResult] = useState<ArchiveCounts>();
  const reading = useRef<AbortController | undefined>(undefined);
  const pending = useRef<string | undefined>(undefined);

  function discard() {
    if (pending.current) void discardArchive(pending.current).catch(() => {});
    pending.current = undefined;
    setPreview(undefined);
  }
  useEffect(() => () => {
    reading.current?.abort();
    if (pending.current) void discardArchive(pending.current).catch(() => {});
  }, []);

  const summary = (data: ArchiveCounts) => t(prefix + 'summary', {
    ...data, size: new Intl.NumberFormat(i18n.language, { style: 'unit', unit: 'byte' }).format(data.bytes),
  });
  async function run(action: NonNullable<typeof busy>, task: () => Promise<void>) {
    setBusy(action);
    setResult(undefined);
    try { await trackDesktopOperation(task()); }
    catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return;
      const code = error instanceof ApiError && error.status === 413 ? 'transfer_too_large'
        : error instanceof ApiError && errors.includes(error.code) ? error.code : 'transfer_failed';
      toast.error(t(prefix + code));
    } finally { setBusy(undefined); }
  }
  async function read(file: File) {
    const controller = reading.current = new AbortController();
    const data = await previewArchive(file, controller.signal);
    if (controller.signal.aborted) return void discardArchive(data.importId).catch(() => {});
    pending.current = data.importId;
    setPreview(data);
  }
  async function apply() {
    if (!preview) return;
    pending.current = undefined;
    setPreview(undefined);
    const data = await importArchive(preview.importId);
    setResult(data);
    toast.success(t(prefix + 'done'));
    try { await Promise.all([invalidateMemory(), onImported()]); }
    catch { toast.info(t(prefix + 'refresh')); }
  }

  return <section className={s.dataImportCard} data-chatter-archive="">
    <div>
      <span className={s.dataImportIcon}><Icon name="database" size={18} /></span>
      <h4>{t(prefix + 'title')}</h4>
      <p>{t(prefix + 'help')}</p>
    </div>
    <div className={s.dataImportActions}>
      <button type="button" className={s.cancelBtn} data-action="export" disabled={!!busy || !!preview}
        onClick={() => void run('saving', async () => { if (await exportArchive()) toast.success(t(prefix + 'saved')); })}>
        {t(prefix + (busy === 'saving' ? busy : 'export'))}
      </button>
      <button type="button" className={s.saveBtn} data-action="import" disabled={!!busy || !!preview} onClick={() => input.current?.click()}>
        {t(prefix + (busy && busy !== 'saving' ? busy : 'import'))}
      </button>
      <input ref={input} hidden type="file" accept=".zip,application/zip" onChange={event => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (file) void run('reading', () => read(file));
      }} />
    </div>
    {result && <div className={s.dataImportResult} role="status"><span>{t(prefix + 'done')} {summary(result)}</span></div>}
    {preview && createPortal(<ConfirmDialog open title={t(prefix + 'confirm')}
      text={[summary(preview), t(prefix + 'merge'), preview.memories ? t(prefix + 'memory') : ''].join(' ')}
      confirmLabel={t(prefix + 'apply')} confirmTone="primary" onCancel={discard}
      onConfirm={() => void run('importing', apply)} />, document.body)}
  </section>;
}
