import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { deleteStoredFile, getStorage, type StorageInfo, type StoredFile } from '../lib/storage-api';
import { ConfirmDialog } from './ConfirmDialog';
import { Loader } from './Loader';
import shared from './SettingsModal.module.scss';
import s from './StorageSettings.module.scss';

const kinds = ['document', 'image', 'audio', 'video'] as const;
function bytes(value: number) {
  const unit = value >= 1024 ** 3 ? 'GiB' : value >= 1024 ** 2 ? 'MiB' : value >= 1024 ? 'KiB' : 'B';
  const divisor = unit === 'GiB' ? 1024 ** 3 : unit === 'MiB' ? 1024 ** 2 : unit === 'KiB' ? 1024 : 1;
  return `${(value / divisor).toLocaleString(undefined, { maximumFractionDigits: 1 })} ${unit}`;
}
export function StorageSettings({
  onOpenMessage,
}: {
  onOpenMessage?: (chatId: number, messageId?: number) => void | Promise<void>;
}) {
  const { t } = useTranslation();
  const [data, setData] = useState<StorageInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState<StoredFile | null>(null);
  const [deleting, setDeleting] = useState(false);
  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setFailed(false);
    try {
      const result = await getStorage(signal);
      if (!signal?.aborted) setData(result);
    } catch {
      if (!signal?.aborted) setFailed(true);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);
  const remove = async () => {
    if (!pending || deleting) return;
    setDeleting(true);
    try {
      await deleteStoredFile(pending.filename);
      setData((current) =>
        current
          ? {
              ...current,
              usedBytes: Math.max(0, current.usedBytes - pending.size_bytes),
              files: current.files.filter((file) => file.filename !== pending.filename),
            }
          : current,
      );
      setPending(null);
      await load();
    } catch {
      toast.error(t('storage.deleteFailed'));
    } finally {
      setDeleting(false);
    }
  };
  const limit = (data?.limitMiB ?? 0) * 1024 ** 2;
  const percent = limit && data ? (data.usedBytes / limit) * 100 : 0;
  return (
    <section className={shared.panel + ' ' + s.storage}>
      <header className={s.storage__header}>
        <h3 className={shared.panelTitle}>{t('settings.sections.storage')}</h3>
        <button className={shared.cancelBtn} disabled={loading || deleting} onClick={() => void load()}>
          {t('storage.refresh')}
        </button>
      </header>
      <p>{t('storage.description')}</p>
      {loading && <Loader />}
      {failed && <p role="alert">{t('storage.loadFailed')}</p>}
      {data && (
        <>
          <strong>
            {t('storage.used', {
              used: bytes(data.usedBytes),
              limit: limit ? bytes(limit) : t('storage.unlimited'),
            })}
          </strong>
          {limit > 0 && (
            <progress
              className={s.storage__progress}
              max={100}
              value={Math.min(100, percent)}
              aria-label={t('storage.usage')}
            />
          )}
          {percent >= 90 && (
            <p className={s.storage__warning} role="status">
              {t('storage.warning')}
            </p>
          )}
          <div className={s.storage__categories}>
            {kinds.map((kind) => (
              <div key={kind}>
                <span>{t(`storage.kinds.${kind}`)}</span>
                <strong>
                  {bytes(
                    data.files
                      .filter((file) => file.kind === kind)
                      .reduce((sum, file) => sum + file.size_bytes, 0),
                  )}
                </strong>
              </div>
            ))}
          </div>
          <p>{t('storage.fileLimits', data.config)}</p>
          <h4>{t('storage.largest')}</h4>
          {!data.files.length && <p>{t('storage.empty')}</p>}
          {[...data.files]
            .sort((a, b) => b.size_bytes - a.size_bytes)
            .map((file) => (
              <div className={s.storage__file} key={file.filename}>
                <div className={s.storage__details}>
                  <strong title={file.name}>{file.name}</strong>
                  <span>
                    {bytes(file.size_bytes)} · {t(`storage.kinds.${file.kind}`)}
                  </span>
                  {file.expiresAt && (
                    <span>{t('storage.expires', { date: new Date(file.expiresAt * 1000).toLocaleString() })}</span>
                  )}
                </div>
                <div className={s.storage__actions}>
                  {file.chatId && onOpenMessage && (
                    <button
                      className={shared.cancelBtn}
                      onClick={() => void onOpenMessage(file.chatId!, file.messageId ?? undefined)}
                    >
                      {t('storage.openMessage')}
                    </button>
                  )}
                  <button
                    className={shared.cancelBtn}
                    disabled={deleting || loading}
                    onClick={() => setPending(file)}
                  >
                    {t('common.delete')}
                  </button>
                </div>
              </div>
            ))}
        </>
      )}
      {pending && (
        <ConfirmDialog
          open
          title={t('storage.deleteTitle')}
          text={t('storage.deleteText', { name: pending.name })}
          confirmLabel={t('common.delete')}
          confirmDisabled={deleting}
          onConfirm={() => void remove()}
          onCancel={() => {
            if (!deleting) setPending(null);
          }}
        />
      )}
    </section>
  );
}
