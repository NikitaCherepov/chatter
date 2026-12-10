import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { api } from '../../../lib/api';
import type { ApiKey, CloudTtsSettings, OpenRouterTtsSettings } from '../../../lib/types';
import { FormField } from '../../ui/FormField/FormField';
import { Input } from '../../ui/Input/Input';
import { Select } from '../../ui/Select/Select';
import { IntegrationDetailPage } from './IntegrationDetailPage';
import { IntegrationSecretField } from './IntegrationSecretField';
import { useTranslation } from 'react-i18next';
import styles from './IntegrationsPage.module.css';

const CUSTOM_MODEL = '__custom__';
const CUSTOM_VOICE = '__custom__';
const SETTINGS_URL = '/api/cloud-tts/settings';
const PREVIEW_ERROR_KEYS: ReadonlyMap<string, string> = new Map([
  ['tts_openrouter_auth_error', 'integrations.cloudTts.previewAuthError'],
  ['tts_openrouter_rate_limit', 'integrations.cloudTts.previewRateLimit'],
  ['tts_openrouter_invalid_request', 'integrations.cloudTts.previewInvalidRequest'],
]);

type SpeechModel = { id: string; name: string; voices: string[] };

export function CloudTtsPage({
  settings,
  onChange,
  saving,
  saveState,
  onBack,
  onSave,
}: {
  settings: CloudTtsSettings;
  onChange: (patch: Partial<CloudTtsSettings>) => void;
  saving: boolean;
  saveState: string;
  onBack: () => void;
  onSave: (event: FormEvent) => void;
}) {
  const { t } = useTranslation();
  const [provider, setProvider] = useState('cartesia');
  const providerSelect = (
    <FormField label={t('integrations.cloudTts.provider')}>
      <Select
        value={provider}
        onChange={setProvider}
        disabled={saving}
        options={[
          { value: 'cartesia', label: 'Cartesia' },
          { value: 'openrouter', label: 'OpenRouter' },
        ]}
      />
    </FormField>
  );
  if (provider === 'openrouter') {
    return <OpenRouterTtsPage providerSelect={providerSelect} onBack={onBack} />;
  }

  return (
    <IntegrationDetailPage
      title="Cloud TTS"
      description={t('integrations.cloudTts.pageDescription')}
      saving={saving}
      saveState={saveState}
      onBack={onBack}
      onSave={onSave}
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
            onChange={(apiKey) => onChange({ apiKey })}
          />
          <FormField label={t('integrations.cloudTts.modelLabel')}>
            <input
              value={settings.model}
              onChange={(event) => onChange({ model: event.target.value })}
              placeholder="sonic-3.5"
              required
            />
          </FormField>
        </div>
      </section>
    </IntegrationDetailPage>
  );
}

function OpenRouterTtsPage({ providerSelect, onBack }: { providerSelect: ReactNode; onBack: () => void }) {
  const { t } = useTranslation();
  const [saved, setSaved] = useState<OpenRouterTtsSettings | null>(null);
  const [draft, setDraft] = useState<OpenRouterTtsSettings | null>(null);
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [models, setModels] = useState<SpeechModel[]>([]);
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
      api<OpenRouterTtsSettings>(SETTINGS_URL, { signal }),
      api<ApiKey[]>('/api/api-keys', { signal }),
    ]).then(([settings, apiKeys]) => {
      if (signal.aborted) return;
      setSaved(settings);
      setDraft(settings);
      setKeys(apiKeys);
    }).catch((error: Error) => {
      if (!signal.aborted) setSaveState(error.message);
    });
    void api<{ data: SpeechModel[] }>('/api/openrouter/speech-models', { signal })
      .then(({ data }) => { if (!signal.aborted) setModels(data); })
      .catch((error: Error) => { if (!signal.aborted) setCatalogError(error.message); });
    return () => {
      controller.abort();
      previewRequest.current?.abort();
    };
  }, []);

  useEffect(() => {
    const player = audioRef.current;
    if (!player || !audio) return;
    const url = URL.createObjectURL(audio);
    player.src = url;
    void player.play().catch(() => undefined);
    return () => URL.revokeObjectURL(url);
  }, [audio]);

  const changed = JSON.stringify(draft) !== JSON.stringify(saved);
  const selectedModel = models.find(({ id }) => id === draft?.model);
  const voices = selectedModel?.voices ?? [];
  const useVoiceInput = !voices.length || customVoice || Boolean(draft?.voice && !voices.includes(draft.voice));
  const ready = Boolean(draft?.apiKeyId && draft.model.trim());
  const busy = saving || previewing;

  function patchDraft(patch: Partial<OpenRouterTtsSettings>) {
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
      const settings = await api<OpenRouterTtsSettings>(SETTINGS_URL, {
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
      const response = await fetch('/api/cloud-tts/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...draft,
          text: previewText.trim() || t('integrations.cloudTts.previewSample'),
        }),
        signal: controller.signal,
      });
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
          <h3>OpenRouter</h3>
          <p>{t('integrations.cloudTts.openrouterIntro')}</p>
        </div>
        <div className={styles.fields}>
          {providerSelect}
          {draft && (
            <>
              <FormField label={t('security.apiKeySelect')}>
                <Select
                  disabled={busy}
                  value={draft.apiKeyId ? String(draft.apiKeyId) : 'none'}
                  onChange={(value) => patchDraft({ apiKeyId: value === 'none' ? null : Number(value) })}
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
                      setCustomVoice(false);
                      patchDraft({ model, voice: '' });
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
                    onChange={(event) => patchDraft({ model: event.target.value, voice: '' })}
                    placeholder="provider/model"
                    aria-label={t('integrations.imageGeneration.customModelLabel')}
                  />
                )}
                {catalogError && <p className={styles.checkError}>{catalogError}</p>}
              </FormField>
              <FormField label={t('integrations.cloudTts.voice')}>
                {voices.length > 0 && (
                  <Select
                    searchable
                    disabled={busy}
                    value={useVoiceInput ? CUSTOM_VOICE : draft.voice}
                    options={[
                      { value: '', label: t('integrations.cloudTts.defaultVoice') },
                      ...voices.map((voice) => ({ value: voice, label: voice })),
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
                    placeholder={t('integrations.cloudTts.voicePlaceholder')}
                  />
                )}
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
