import { useTranslation } from 'react-i18next';
import { ModelActionButton } from './ModelActionButton';
import { Select, type SelectProps } from './Select';
import s from './VoiceSettings.module.scss';

type Props = SelectProps & {
  model?: { installed: boolean; total: number; received: number; downloading: boolean };
  downloading: boolean;
  managing: boolean;
  downloadDisabled?: boolean;
  onDownload: () => void;
  onCancel: () => void;
  onUse?: () => void;
  onRemove?: () => void;
};

export function DownloadableModelSelect({ model, downloading, managing, downloadDisabled,
  onDownload, onCancel, onUse, onRemove, ...select }: Props) {
  const { t, i18n } = useTranslation();
  const size = model && model.total > 0 ? new Intl.NumberFormat(i18n.resolvedLanguage, {
    style: 'unit', unit: 'megabyte', maximumFractionDigits: 0,
  }).format(model.total / 1_000_000) : undefined;
  const disabled = managing || select.disabled;
  return <div className={s.modelRow}>
    <Select {...select} className={s.modelSelect} />
    {(downloading || (model && (!model.installed || onUse || onRemove))) && (
      <div className={s.modelActions}>
        {downloading ? <>
          <span className={s.modelProgress} role="status" aria-label={t('settings.voice.dictationDownloading')}>
            {model && model.total > 0 ? Math.min(100, Math.floor(100 * model.received / model.total)) + '%' : '…'}
          </span>
          <ModelActionButton icon="close" label={t('settings.voice.dictationCancelDownload')}
            disabled={!model?.downloading || disabled} onClick={onCancel} />
        </> : model?.installed ? <>
          {onUse && <ModelActionButton icon="check" label={t('settings.voice.dictationUseModel')} disabled={disabled} onClick={onUse} />}
          {onRemove && <ModelActionButton icon="trash" label={t('settings.voice.dictationRemoveDownload')} disabled={disabled} onClick={onRemove} />}
        </> : <ModelActionButton icon="download" caption={size}
          label={size ? t('settings.voice.dictationDownloadWithSize', { size }) : t('settings.voice.dictationDownload')}
          disabled={downloadDisabled || disabled} onClick={onDownload} />}
      </div>
    )}
  </div>;
}
