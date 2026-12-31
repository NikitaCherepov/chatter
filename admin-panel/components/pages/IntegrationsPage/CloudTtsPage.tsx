import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { api } from '../../../lib/api';
import type { ApiKey, CloudTtsSettings, VaultTtsSettings } from '../../../lib/types';
import { FormField } from '../../ui/FormField/FormField';
import { Input } from '../../ui/Input/Input';
import { Select } from '../../ui/Select/Select';
import { IntegrationDetailPage } from './IntegrationDetailPage';
import { IntegrationSecretField } from './IntegrationSecretField';
import { usePanelDirty } from '../../../lib/hooks/usePanelDirty';
import { useTranslation } from 'react-i18next';
import { useIntegrationDraft } from './useIntegrationDraft';
import styles from './IntegrationsPage.module.css';

const CUSTOM_MODEL = '__custom__';
const CUSTOM_VOICE = '__custom__';
const PROVIDERS = {
  openrouter: { name: 'OpenRouter', baseUrl: '/api/cloud-tts' },
  elevenlabs: { name: 'ElevenLabs', baseUrl: '/api/elevenlabs-tts' },
} as const;
const PREVIEW_ERROR_KEYS: ReadonlyMap<string, string> = new Map([
  ['tts_openrouter_auth_error', 'integrations.cloudTts.previewAuthError'],
  ['tts_openrouter_rate_limit', 'integrations.cloudTts.previewRateLimit'],
  ['tts_openrouter_invalid_request', 'integrations.cloudTts.previewInvalidRequest'],
  ['tts_elevenlabs_permission_error', 'integrations.cloudTts.elevenlabsPermission'],
  ['tts_elevenlabs_invalid_key', 'integrations.cloudTts.elevenlabsInvalidKey'],
  ['tts_elevenlabs_access_denied', 'integrations.cloudTts.elevenlabsAccessDenied'],
  ['tts_catalog_error', 'integrations.cloudTts.catalogUnavailable'],
  ['tts_elevenlabs_library_voice_plan', 'integrations.cloudTts.libraryVoicePlan'],
  ['tts_elevenlabs_payment_required', 'integrations.cloudTts.paymentRequired'],
  ['tts_elevenlabs_auth_error', 'integrations.cloudTts.elevenlabsAuthError'],
  ['tts_elevenlabs_rate_limit', 'integrations.cloudTts.elevenlabsRateLimit'],
  ['tts_elevenlabs_invalid_request', 'integrations.cloudTts.elevenlabsInvalidRequest'],
]);

type CatalogItem = { id: string; name: string };
type SpeechModel = CatalogItem & { voices: string[] };
type ElevenLabsCatalog = { models: CatalogItem[]; voices: CatalogItem[]; errors?: { models?: string; voices?: string } };

export function CloudTtsPage({
  onDirtyChange, settings: savedSettings, onChange, onBack,
}: {
  onDirtyChange?: (dirty: boolean) => void;
  settings: CloudTtsSettings;
  onChange: (patch: Partial<CloudTtsSettings>) => void;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const [provider, setProvider] = useState('cartesia');
  const { settings, draft, patch, form, dirty } = useIntegrationDraft('cartesia', savedSettings, onChange,
    provider === 'cartesia' ? onDirtyChange : undefined);
  const canLeave = () => !form.saving && (!dirty || window.confirm(t('integrations.secretField.discard')));
  const providerSelect = (
    <FormField label={t('integrations.cloudTts.provider')}>
      <Select
        value={provider}
        onChange={setProvider}
        disabled={form.saving}
        options={[
          { value: 'cartesia', label: 'Cartesia' },
          { value: 'openrouter', label: 'OpenRouter' },
          { value: 'elevenlabs', label: 'ElevenLabs' },
        ]}
      />
    </FormField>
  );
  if (provider === 'openrouter' || provider === 'elevenlabs') {
    return <VaultTtsPage onDirtyChange={onDirtyChange} key={provider} provider={provider} providerSelect={providerSelect} onBack={onBack} />;
  }

  return (
    <IntegrationDetailPage
      title="Cloud TTS"
      description={t('integrations.cloudTts.pageDescription')}
      {...form}
      onBack={() => { if (canLeave()) onBack(); }}
    >
      <section className={styles.fieldSection}>
        <div className={styles.sectionTitle}>
          <h3>Cartesia</h3>
          <p>{t('integrations.cloudTts.sectionIntro')}</p>
        </div>
        <div className={styles.fields}>
          {providerSelect}
          <IntegrationSecretField
            label={t('integrations.cloudTts.apiKeyLabel')}
            value={settings.apiKey}
            configured={settings.hasApiKey}
            apiKeyId={settings.apiKeyId}
            unlink={draft.apiKeyId === null}
            onChange={(apiKey, apiKeyId) => patch({ apiKey, apiKeyId })}
          />
          <FormField label={t('integrations.cloudTts.modelLabel')}>
            <input
              value={settings.model}
              onChange={(event) => patch({ model: event.target.value })}
              placeholder="sonic-3.5"
              required
            />
          </FormField>
        </div>
      </section>
    </IntegrationDetailPage>
  );
}

function VaultTtsPage({ provider, providerSelect, onBack, onDirtyChange }: {
  onDirtyChange?: (dirty: boolean) => void;
  provider: keyof typeof PROVIDERS;
  providerSelect: ReactNode;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const { name, baseUrl } = PROVIDERS[provider];
  const isElevenLabs = provider === 'elevenlabs';
  const [saved, setSaved] = useState<VaultTtsSettings | null>(null);
  const [draft, setDraft] = useState<VaultTtsSettings | null>(null);
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [openRouterModels, setOpenRouterModels] = useState<SpeechModel[]>([]);
  const [elevenLabsCatalog, setElevenLabsCatalog] = useState<ElevenLabsCatalog | null>(null);
  const [customModel, setCustomModel] = useState(false);
  const [customVoice, setCustomVoice] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveState, setSaveState] = useState('');
  const [catalogError, setCatalogError] = useState('');
  const [previewing, setPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [previewText, setPreviewText] = useState('');
  const [audio, setAudio] = useState<Blob | null>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const previewRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void Promise.all([
      api<VaultTtsSettings>(`${baseUrl}/settings`, { signal }),
      api<ApiKey[]>('/api/api-keys', { signal }),
    ]).then(([settings, apiKeys]) => {
      if (signal.aborted) return;
      setSaved(settings);
      setDraft(settings);
      setKeys(apiKeys);
    }).catch((error: Error) => {
      if (!signal.aborted) setSaveState(error.message);
    });
    if (!isElevenLabs) {
      void api<{ data: SpeechModel[] }>('/api/openrouter/speech-models', { signal })
        .then(({ data }) => { if (!signal.aborted) setOpenRouterModels(data); })
        .catch((error: Error) => { if (!signal.aborted) setCatalogError(error.message); });
    }
    return () => {
      controller.abort();
      previewRequest.current?.abort();
    };
  }, [baseUrl, isElevenLabs]);

  const apiKeyId = draft?.apiKeyId;

  useEffect(() => {
    if (!isElevenLabs || !apiKeyId) return;
    const controller = new AbortController();
    const { signal } = controller;
    void api<ElevenLabsCatalog>(`${baseUrl}/catalog`, {
      method: 'POST',
      body: JSON.stringify({ apiKeyId }),
      signal,
    }).then((catalog) => {
      if (!signal.aborted) setElevenLabsCatalog(catalog);
    }).catch((error: Error) => {
      if (!signal.aborted) setCatalogError(error.message);
    });
    return () => controller.abort();
  }, [apiKeyId, baseUrl, isElevenLabs]);

  useEffect(() => {
    const player = audioRef.current;
    if (!player || !audio) return;
    const url = URL.createObjectURL(audio);
    player.src = url;
    void player.play().catch(() => undefined);
    return () => URL.revokeObjectURL(url);
  }, [audio]);

  const changed = JSON.stringify(draft) !== JSON.stringify(saved);
  usePanelDirty(onDirtyChange, changed);
  const models = isElevenLabs ? elevenLabsCatalog?.models ?? [] : openRouterModels;
  const selectedModel = models.find(({ id }) => id === draft?.model);
  const openRouterVoices = openRouterModels.find(({ id }) => id === draft?.model)?.voices ?? [];
  const voices = isElevenLabs
    ? elevenLabsCatalog?.voices ?? []
    : openRouterVoices.map((voice) => ({ id: voice, name: voice }));
  const useVoiceInput = !voices.length || customVoice || Boolean(draft?.voice && !voices.some(({ id }) => id === draft.voice));
  const modelError = catalogError || elevenLabsCatalog?.errors?.models;
  const voiceError = elevenLabsCatalog?.errors?.voices;
  const ready = Boolean(draft?.apiKeyId && draft.model.trim());
  const busy = saving || previewing;

  function patchDraft(patch: Partial<VaultTtsSettings>) {
    setDraft((current) => current && { ...current, ...patch });
    setSaveState('');
    setAudio(null);
    setPreviewError('');
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft || busy || !changed || (draft.apiKeyId && !ready)) return;
    setSaving(true);
    setSaveState('');
    try {
      const settings = await api<VaultTtsSettings>(`${baseUrl}/settings`, {
        method: 'PUT',
        body: JSON.stringify(draft),
      });
      setDraft(settings);
      setSaved(settings);
      setSaveState(t('integrations.transcription.saved'));
    } catch (error) {
      setSaveState((error as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function preview() {
    if (!ready || busy) return;
    const controller = new AbortController();
    previewRequest.current = controller;
    setPreviewing(true);
    setAudio(null);
    setPreviewError('');
    try {
      const options: RequestInit = {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...draft,
          text: previewText.trim() || t('integrations.cloudTts.previewSample'),
        }),
        signal: controller.signal,
      };
      if (location.protocol === 'chatter-admin:') {
        setAudio(await api<Blob>(baseUrl + '/preview', options));
        return;
      }
      const response = await fetch(baseUrl + '/preview', options);
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || `HTTP ${response.status}`);
      }
      setAudio(await response.blob());
    } catch (error) {
      if (!controller.signal.aborted) {
        const message = (error as Error).message;
        const key = PREVIEW_ERROR_KEYS.get(message);
        setPreviewError(key ? t(key) : message);
      }
    } finally {
      if (!controller.signal.aborted) setPreviewing(false);
    }
  }

  return (
    <IntegrationDetailPage
      title="Cloud TTS"
      description={t('integrations.cloudTts.pageDescription')}
      saving={saving}
      saveState={saveState}
      saveDisabled={!draft || !changed || busy || Boolean(draft.apiKeyId && !ready)}
      onBack={onBack}
      onSave={save}
    >
      <section className={styles.fieldSection}>
        <div className={styles.sectionTitle}>
          <h3>{name}</h3>
          <p>{t(isElevenLabs ? 'integrations.cloudTts.elevenlabsIntro' : 'integrations.cloudTts.openrouterIntro')}</p>
        </div>
        <div className={styles.fields}>
          {providerSelect}
          {draft && (
            <>
              <FormField label={t('security.apiKeySelect')}>
                <Select
                  disabled={busy}
                  value={draft.apiKeyId ? String(draft.apiKeyId) : 'none'}
                  onChange={(value) => {
                    const nextKeyId = value === 'none' ? null : Number(value);
                    if (nextKeyId === apiKeyId) return;
                    if (isElevenLabs) {
                      setElevenLabsCatalog(null);
                      setCatalogError('');
                      setCustomVoice(false);
                    }
                    patchDraft({ apiKeyId: nextKeyId, ...(isElevenLabs ? { voice: '' } : {}) });
                  }}
                  options={[
                    { value: 'none', label: t('security.apiKeySelectPlaceholder') },
                    ...keys.map((key) => ({ value: String(key.id), label: key.name, hint: key.key_prefix })),
                  ]}
                />
              </FormField>
              <FormField label={t('integrations.cloudTts.modelLabel')}>
                <Select
                  searchable
                  disabled={busy}
                  value={customModel || (draft.model && !selectedModel) ? CUSTOM_MODEL : draft.model}
                  options={[
                    ...models.map((model) => ({ value: model.id, label: model.name, hint: model.id })),
                    { value: CUSTOM_MODEL, label: t('integrations.imageGeneration.customModelLabel') },
                  ]}
                  onChange={(model) => {
                    setCustomModel(model === CUSTOM_MODEL);
                    if (model !== CUSTOM_MODEL && model !== draft.model) {
                      if (!isElevenLabs) setCustomVoice(false);
                      patchDraft({ model, ...(isElevenLabs ? {} : { voice: '' }) });
                    }
                  }}
                  placeholder={t('models.billing.searchModelPlaceholder')}
                  searchPlaceholder={t('models.billing.searchModelPlaceholder')}
                  emptyText={t('models.billing.noModelsFound')}
                />
                {(customModel || (draft.model && !selectedModel)) && (
                  <Input
                    className={styles.customModelInput}
                    disabled={busy}
                    value={draft.model}
                    onChange={(event) => patchDraft({ model: event.target.value, ...(isElevenLabs ? {} : { voice: '' }) })}
                    placeholder={isElevenLabs ? 'eleven_multilingual_v2' : 'provider/model'}
                    aria-label={t('integrations.imageGeneration.customModelLabel')}
                  />
                )}
                {modelError && (
                  <p className={styles.checkError} role="alert">
                    {t(PREVIEW_ERROR_KEYS.get(modelError) ?? modelError)}
                  </p>
                )}
              </FormField>
              <FormField label={t('integrations.cloudTts.voice')}>
                {voices.length > 0 && (
                  <Select
                    searchable
                    disabled={busy}
                    value={useVoiceInput ? CUSTOM_VOICE : draft.voice}
                    options={[
                      { value: '', label: t(isElevenLabs ? 'integrations.cloudTts.firstAccountVoice' : 'integrations.cloudTts.defaultVoice') },
                      ...voices.map(({ id, name }) => ({ value: id, label: name, hint: id === name ? undefined : id })),
                      { value: CUSTOM_VOICE, label: t('integrations.cloudTts.customVoice') },
                    ]}
                    onChange={(voice) => {
                      setCustomVoice(voice === CUSTOM_VOICE);
                      patchDraft({ voice: voice === CUSTOM_VOICE ? '' : voice });
                    }}
                    placeholder={t('integrations.cloudTts.selectVoice')}
                    searchPlaceholder={t('integrations.cloudTts.selectVoice')}
                    emptyText={t('integrations.cloudTts.noVoicesFound')}
                  />
                )}
                {useVoiceInput && (
                  <Input
                    className={voices.length > 0 ? styles.customModelInput : undefined}
                    disabled={busy}
                    value={draft.voice}
                    onChange={(event) => patchDraft({ voice: event.target.value })}
                    placeholder={t(isElevenLabs ? 'integrations.cloudTts.firstAccountVoice' : 'integrations.cloudTts.voicePlaceholder')}
                  />
                )}
                {voiceError && <p className={styles.checkError} role="alert">{t(PREVIEW_ERROR_KEYS.get(voiceError) ?? voiceError)}</p>}
              </FormField>
              <FormField label={t('integrations.cloudTts.previewText')}>
                <div className={styles.inputWithAction}>
                  <Input
                    disabled={busy}
                    value={previewText}
                    maxLength={300}
                    placeholder={t('integrations.cloudTts.previewSample')}
                    onChange={(event) => {
                      setPreviewText(event.target.value);
                      setAudio(null);
                      setPreviewError('');
                    }}
                  />
                  <button type="button" className={styles.checkButton} disabled={!ready || busy} onClick={() => void preview()}>
                    {t(previewing ? 'integrations.cloudTts.previewing' : 'integrations.cloudTts.listen')}
                  </button>
                </div>
                {audio && <audio ref={audioRef} controls />}
                {previewError && <span className={styles.checkError} role="alert">{previewError}</span>}
              </FormField>
            </>
          )}
        </div>
      </section>
    </IntegrationDetailPage>
  );
}
