import { useEffect, useRef, useState } from 'react';
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { fetchTranscriptionStatus } from '../lib/api';
import {
  getDictationLanguageOptions,
  getDictationWarmOnStartup,
  setDictationWarmOnStartup,
  getSpeechRecognitionLanguage,
  getSpeechRecognitionSource,
  setSpeechRecognitionLanguage,
  setSpeechRecognitionSource,
  type SpeechRecognitionLanguage,
} from '../lib/speechRecognition';
import { Select, type SelectOption } from './Select';
import { ModelActionButton } from './ModelActionButton';
import s from './SettingsModal.module.scss';
import voiceStyles from './VoiceSettings.module.scss';
import toggleStyles from './MemoryPopover.module.scss';

type DownloadableModel = 'local' | 'gigaam-multi';
type ModelAction = 'cancel' | 'remove';

const modelStatusKey = ['speech-models', 'status'] as const;
const downloadKey = ['speech-models', 'install'] as const;
const modelLabels = {
  local: 'settings.voice.dictationWhisper',
  gigaam: 'settings.voice.dictationGigaBilingual',
  'gigaam-multi': 'settings.voice.dictationGigaMultilingual',
  server: 'settings.voice.recognitionSourceServer',
} as const;

function isDownloadable(source: string): source is DownloadableModel {
  return source === 'local' || source === 'gigaam-multi';
}

export function DictationSettings() {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const [language, setLanguage] = useState(() => getSpeechRecognitionLanguage());
  const [source, setSource] = useState(getSpeechRecognitionSource);
  const [warmOnStartup, setWarmOnStartup] = useState(getDictationWarmOnStartup);
  const [preview, setPreview] = useState<DownloadableModel | null>(null);
  const previewRef = useRef(preview);

  useEffect(() => {
    const sync = () => {
      setLanguage(getSpeechRecognitionLanguage());
      setSource(getSpeechRecognitionSource());
      setWarmOnStartup(getDictationWarmOnStartup());
    };
    window.addEventListener('chatter-voice-settings-changed', sync);
    return () => window.removeEventListener('chatter-voice-settings-changed', sync);
  }, []);

  const pendingDownloads = useIsMutating({ mutationKey: downloadKey });
  const statusQuery = useQuery({
    queryKey: modelStatusKey,
    networkMode: 'always',
    queryFn: () => window.electronAPI.speechModelStatus(),
    refetchInterval: query => pendingDownloads || Object.values(query.state.data ?? {}).some(model => model.downloading) ? 750 : false,
  });
  const serverQuery = useQuery({
    queryKey: ['transcription', 'status'],
    queryFn: fetchTranscriptionStatus,
    staleTime: 30_000,
  });

  const refreshStatus = () => queryClient.invalidateQueries({ queryKey: modelStatusKey });
  const install = useMutation({
    mutationKey: downloadKey,
    networkMode: 'always',
    mutationFn: (id: DownloadableModel) => window.electronAPI.speechModelAction(id, 'install'),
    onError: (error: Error) => {
      if (!error.message.includes('speech_download_cancelled')) {
        toast.error(t('settings.voice.dictationInstallFailed'), { description: error.message });
      }
    },
    onSettled: refreshStatus,
  });
  const manage = useMutation({
    networkMode: 'always',
    mutationFn: ({ id, action }: { id: DownloadableModel; action: ModelAction }) => window.electronAPI.speechModelAction(id, action),
    onSuccess: (_, { id, action }) => {
      if (action === 'remove' && getSpeechRecognitionSource() === id) {
        setSpeechRecognitionSource('gigaam');
      }
    },
    onError: (error: Error, { action }) => {
      if (error.message.includes('speech_model_in_use')) {
        toast.error(t('settings.voice.dictationModelInUse'));
        return;
      }
      toast.error(t(action === 'remove' ? 'settings.voice.dictationRemoveFailed' : 'settings.voice.dictationCancelFailed'), {
        description: error.message,
      });
    },
    onSettled: refreshStatus,
  });

  const selected = preview ?? source;
  const status = statusQuery.data;
  const selectedModel = isDownloadable(selected) ? selected : null;
  const selectedStatus = selectedModel ? status?.[selectedModel] : undefined;
  const unavailable = selectedStatus?.runtimeAvailable === false;
  const downloading = Boolean(selectedStatus?.downloading || (install.isPending && install.variables === selectedModel));
  const percent = selectedStatus && selectedStatus.total > 0
    ? Math.min(100, Math.floor(100 * selectedStatus.received / selectedStatus.total))
    : null;
  const size = selectedStatus && selectedStatus.total > 0
    ? new Intl.NumberFormat(i18n.resolvedLanguage, { style: 'unit', unit: 'megabyte', maximumFractionDigits: 0 })
      .format(selectedStatus.total / 1_000_000)
    : null;
  const server = serverQuery.data;
  const bundledUnavailable = status?.gigaam.installed === false;
  const options: SelectOption[] = [
    {
      value: 'gigaam',
      label: t(modelLabels.gigaam),
      hint: t('settings.voice.dictationGigaBilingualHint'),
      disabled: bundledUnavailable,
      badge: bundledUnavailable
        ? { text: t('settings.voice.dictationUnavailable'), color: 'warning' }
        : { text: t('settings.voice.dictationBundled'), color: 'success' },
    },
    ...(['gigaam-multi', 'local'] as const).map<SelectOption>(id => {
      const model = status?.[id];
      const unavailable = model?.runtimeAvailable === false;
      return {
        value: id,
        label: t(modelLabels[id]),
        hint: t(unavailable ? 'settings.voice.dictationRuntimeUnavailable'
          : id === 'local' ? 'settings.voice.dictationWhisperHint' : 'settings.voice.dictationGigaMultilingualHint'),
        disabled: unavailable,
        badge: model && {
          text: t(unavailable ? 'settings.voice.dictationUnavailable'
            : model.downloading ? 'settings.voice.dictationDownloading'
            : model.installed ? 'settings.voice.dictationInstalled' : 'settings.voice.dictationDownloadRequired'),
          color: unavailable ? 'warning' : model.installed ? 'success' : 'info',
        },
      };
    }),
    {
      value: 'server',
      label: t(modelLabels.server),
      hint: server?.available
        ? t('settings.voice.recognitionSourceServerReady', { model: server.model })
        : t('settings.voice.recognitionSourceServerUnavailable'),
      disabled: !server?.available,
      badge: serverQuery.isPending ? undefined : {
        text: t(server?.available ? 'settings.voice.dictationOnline' : 'settings.voice.dictationUnavailable'),
        color: server?.available ? 'success' : 'warning',
      },
    },
  ];
  const details = options.find(option => option.value === selected)?.hint;
  const canChooseLanguage = preview === null && (selected === 'server'
    ? server?.available === true
    : selectedStatus?.installed === true && !unavailable);
  let languagePlaceholder = 'settings.voice.dictationUnavailable';
  if (!unavailable && selectedStatus?.installed === false) {
    languagePlaceholder = downloading ? 'settings.voice.dictationDownloading' : 'settings.voice.dictationDownloadModelFirst';
  }
  const languageOptions = canChooseLanguage ? [
    { value: 'auto', label: t('settings.voice.recognitionAuto') },
    ...getDictationLanguageOptions(selected, i18n.resolvedLanguage ?? i18n.language),
  ] : [];

  function selectModel(next: string) {
    if (isDownloadable(next) && !status?.[next]?.installed) {
      previewRef.current = next;
      setPreview(next);
      return;
    }
    if (next === 'gigaam' || next === 'server' || isDownloadable(next)) {
      previewRef.current = null;
      setPreview(null);
      setSpeechRecognitionSource(next);
    }
  }

  function download(id: DownloadableModel) {
    const activeAtStart = getSpeechRecognitionSource();
    install.mutate(id, { onSuccess: () => {
      if (previewRef.current === id && getSpeechRecognitionSource() === activeAtStart) {
        previewRef.current = null;
        setPreview(null);
        setSpeechRecognitionSource(id);
      }
    } });
  }

  return (
    <section className={voiceStyles.block}>
      <h3>{t('settings.voice.recognitionTitle')}</h3>
      <div className={voiceStyles.grid}>
        <div className={s.fieldGroup}>
          <label className={s.fieldLabel}>{t('settings.voice.recognitionSource')}</label>
          <div className={voiceStyles.modelRow}>
            <Select className={voiceStyles.modelSelect} options={options} value={selected} onChange={selectModel} ariaLabel={t('settings.voice.recognitionSource')} />
            {selectedModel && !unavailable && (selectedStatus || downloading) && (
              <div className={voiceStyles.modelActions}>
                {downloading ? (
                  <>
                    <span className={voiceStyles.modelProgress} role="status" aria-label={t('settings.voice.dictationDownloading')}>
                      {percent === null ? '…' : `${percent}%`}
                    </span>
                    <ModelActionButton icon="close" label={t('settings.voice.dictationCancelDownload')}
                      disabled={!selectedStatus?.downloading || manage.isPending}
                      onClick={() => manage.mutate({ id: selectedModel, action: 'cancel' })} />
                  </>
                ) : selectedStatus?.installed ? (
                  <>
                    {preview && <ModelActionButton icon="check" label={t('settings.voice.dictationUseModel')} onClick={() => selectModel(selectedModel)} />}
                    <ModelActionButton icon="trash" label={t('settings.voice.dictationRemoveDownload')} disabled={manage.isPending}
                      onClick={() => manage.mutate({ id: selectedModel, action: 'remove' })} />
                  </>
                ) : (
                  <ModelActionButton icon="download" caption={size ?? undefined}
                    label={size ? t('settings.voice.dictationDownloadWithSize', { size }) : t('settings.voice.dictationDownload')}
                    disabled={pendingDownloads > 0 || manage.isPending} onClick={() => download(selectedModel)} />
                )}
              </div>
            )}
          </div>
          <div className={voiceStyles.hint}>
            {preview && source !== preview ? t('settings.voice.dictationCurrentlyUsing', { model: t(modelLabels[source]) }) : details}
          </div>
          {selectedModel && statusQuery.isError && !selectedStatus && (
            <div className={voiceStyles.hint} role="status">{t('settings.voice.dictationStatusFailed')}</div>
          )}
        </div>
        <div className={s.fieldGroup}>
          <label className={s.fieldLabel}>{t('settings.voice.recognitionLanguage')}</label>
          <Select
            options={languageOptions}
            value={language}
            displayLabel={canChooseLanguage ? undefined : t(languagePlaceholder)}
            disabled={!canChooseLanguage}
            onChange={value => setSpeechRecognitionLanguage(value as SpeechRecognitionLanguage, selected)}
            ariaLabel={t('settings.voice.recognitionLanguage')}
            searchable
            maxVisibleItems={6}
          />
          {canChooseLanguage && <div className={voiceStyles.hint}>{t('settings.voice.recognitionHint')}</div>}
        </div>
        {!preview && source !== 'server' && (
          <div className={s.fieldGroup} style={{ gridColumn: '1 / -1' }}>
            <div className={voiceStyles.activationToggle}>
              <span id="dictation-warmup-label">{t('settings.voice.dictationWarmOnStartup')}</span>
              <button type="button" role="switch" aria-checked={warmOnStartup} aria-labelledby="dictation-warmup-label"
                aria-describedby="dictation-warmup-help"
                className={`${toggleStyles.toggle} ${warmOnStartup ? toggleStyles.toggleActive : ''}`}
                onClick={() => setDictationWarmOnStartup(!getDictationWarmOnStartup())}><span /></button>
            </div>
            <p id="dictation-warmup-help" className={voiceStyles.hint}>{t('settings.voice.dictationWarmOnStartupHelp')}</p>
          </div>
        )}
      </div>
    </section>
  );
}
