import { useIsMutating, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { fetchTranscriptionStatus } from '../lib/api';
import type { SelectOption } from './Select';

export const modelStatusKey = ['speech-models', 'status'] as const;
export const downloadKey = ['speech-models', 'install'] as const;
export const modelLabels = {
  local: 'settings.voice.dictationWhisper',
  gigaam: 'settings.voice.dictationGigaBilingual',
  'gigaam-multi': 'settings.voice.dictationGigaMultilingual',
  server: 'settings.voice.recognitionSourceServer',
} as const;

export function useDictationEngines() {
  const { t } = useTranslation();
  const pendingDownloads = useIsMutating({ mutationKey: downloadKey });
  const statusQuery = useQuery({
    queryKey: modelStatusKey,
    enabled: typeof window.electronAPI?.speechModelStatus === 'function',
    networkMode: 'always',
    queryFn: () => window.electronAPI.speechModelStatus(),
    refetchInterval: query => pendingDownloads || Object.values(query.state.data ?? {}).some(model => model.downloading) ? 750 : false,
  });
  const serverQuery = useQuery({
    queryKey: ['transcription', 'status'],
    queryFn: fetchTranscriptionStatus,
    staleTime: 30_000,
  });

  const status = statusQuery.data;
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
  return { pendingDownloads, statusQuery, serverQuery, server, options };
}
