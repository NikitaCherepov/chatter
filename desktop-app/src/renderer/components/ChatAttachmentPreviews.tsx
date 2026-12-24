import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useIsPresent } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { ALLOWED_IMAGE_FORMATS, formatSize, getExt, isDraftImage } from '../lib/attachment-files';
import type { useChatAttachments } from '../lib/use-chat-attachments';
import { AnimatedCollapse } from './AnimatedDisclosure';
import { Loader } from './Loader';
import { Icon } from './Icon';
import { Tooltip } from './Tooltip';
import s from './ChatAttachmentPreviews.module.scss';

type Props = ReturnType<typeof useChatAttachments>['previews'];

function Thumbnail({ file, preview }: { file: File; preview?: string }) {
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    if (preview || !ref.current) return;
    const url = URL.createObjectURL(file);
    ref.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file, preview]);
  return <img ref={ref} src={preview} alt="" loading="lazy" />;
}

export function AttachmentCard({ file, preview, pending, percent, error, limits, onRemove }: {
  file: File;
  preview?: string;
  pending?: boolean;
  percent?: number;
  error?: string;
  limits: Props['limits'];
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const image = !!preview || ALLOWED_IMAGE_FORMATS.includes(file.type);
  const large = !image && file.size > (limits?.analysisMiB ?? 25) * 1024 * 1024;
  const extension = getExt(file.name);
  const onDemand = limits?.onDemandExtensions?.includes(extension);
  const note = error || (large && (onDemand ? t('attach.onDemand')
    : t('attach.analysisWarning', { size: limits?.analysisMiB ?? 25 })));
  const busy = pending || percent != null;
  const details = (
    <>
      <div>{file.name} · {formatSize(file.size)}</div>
      {note && <div>{note}</div>}
    </>
  );
  return (
    <Tooltip content={details} delayDuration={350}>
      <div className={s.card} role="group" aria-label={file.name} aria-busy={!!busy}>
        {image ? <Thumbnail file={file} preview={preview} /> : !busy && (
          <>
            <Icon name="file" size={22} />
            {extension && <span className={s.card__extension}>{extension.toUpperCase()}</span>}
          </>
        )}
        {busy && (
          <span className={s.card__loader} role="progressbar" aria-valuenow={percent}
            aria-label={pending ? t('attach.preparing') : file.name}>
            <Loader size={19} />
            {percent != null && <span>{percent}%</span>}
          </span>
        )}
        {note && !busy && (
          <span className={s.card__note} role={error ? 'alert' : 'img'} aria-label={note}
            data-warning={!!error || !onDemand}>
            <Icon name={error || !onDemand ? 'warning' : 'info'} size={13} />
          </span>
        )}
        <button className={s.card__remove} type="button" aria-label={t('common.delete')} onClick={onRemove}>
          <Icon name="close" size={12} />
        </button>
      </div>
    </Tooltip>
  );
}

export function ChatAttachmentPreviews(props: Props) {
  return (
    <AnimatedCollapse open={props.items.length > 0}>
      <AttachmentTray {...props} />
    </AnimatedCollapse>
  );
}

function AttachmentTray({ items, progress, limits, onRemove }: Props) {
  const { t } = useTranslation();
  const present = useIsPresent();
  const transfer = useSyncExternalStore(progress.subscribe, progress.read);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const container = list.current;
    if (!container) return;
    const index = items.findIndex(item => item === transfer?.item);
    const card = container.children[index < 0 ? items.length - 1 : index] as HTMLElement | undefined;
    if (!card) return;
    if (card.offsetTop < container.scrollTop) container.scrollTop = card.offsetTop;
    else if (card.offsetTop + card.offsetHeight > container.scrollTop + container.clientHeight)
      container.scrollTop = card.offsetTop + card.offsetHeight - container.clientHeight;
  }, [items.length, transfer?.item]);
  return (
    <div className={s.tray} inert={!present}>
      <div ref={list} className={s.tray__list}>
        {items.map(item => {
          const status = transfer?.item === item ? transfer : null;
          return <AttachmentCard key={item.id} file={item.file} limits={limits}
            preview={isDraftImage(item) ? item.preview : undefined} pending={'pending' in item}
            percent={status?.percent} error={status?.error} onRemove={() => onRemove(item.id)} />;
        })}
      </div>
      <button type="button" className={s.tray__clear} onClick={() => onRemove()}>{t('common.clear')}</button>
    </div>
  );
}
