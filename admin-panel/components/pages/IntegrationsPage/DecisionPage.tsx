'use client';
import { useEffect, useState } from 'react';
import { usePanelDirty } from '../../../lib/hooks/usePanelDirty';
import { useTranslation } from 'react-i18next';
import { api } from '../../../lib/api';
import type { ApiKey } from '../../../lib/types';
import { FormField } from '../../ui/FormField/FormField';
import { Input } from '../../ui/Input/Input';
import { OpenRouterModelInput, PresetModelInput } from '../../ui/ModelInput';
import { Select } from '../../ui/Select/Select';
import { Toggle } from '../../ui/Toggle/Toggle';
import { IntegrationDetailPage } from './IntegrationDetailPage';
import styles from './IntegrationsPage.module.css';

type Settings = {
  source?: 'local' | 'external';
  localInstalled?: boolean;
  provider: 'custom' | 'openrouter' | 'google' | 'celeris';
  apiFormat: 'openai' | 'systemone';
  enabled: boolean;
  baseUrl: string;
  model: string;
  apiKeyId: number | null;
  timeoutMs: number;
  inputPricePerMillion: number;
  outputPricePerMillion: number;
  hasApiKey: boolean;
};
export function DecisionPage({ onBack, onDirtyChange }: { onDirtyChange?: (dirty: boolean) => void; onBack: () => void }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<Settings | null>(null);
  const [saved, setSaved] = useState<Settings | null>(null);
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState('');
  useEffect(() => {
    let active = true;
    Promise.all([api<Settings>('/api/decision/settings'), api<ApiKey[]>('/api/api-keys')])
      .then(([settings, keyList]) => {
        if (active) {
          setDraft(settings);
          setSaved(settings);
          setKeys(keyList);
        }
      })
      .catch(() => {
        if (active) setState(t('decision.failed'));
      });
    return () => {
      active = false;
    };
  }, [t]);
  const changed = JSON.stringify(draft) !== JSON.stringify(saved);
  usePanelDirty(onDirtyChange, changed);
  const local = draft?.source === 'local';
  const invalid = !draft || (local ? draft.enabled && !draft.localInstalled
    : !draft.baseUrl.trim() || !draft.model.trim() || (draft.enabled && !draft.apiKeyId));
  return (
    <IntegrationDetailPage
      title={t('decision.title')}
      description={t('decision.description')}
      onBack={onBack}
      saving={busy}
      saveState={state}
      saveDisabled={!changed || invalid}
      onSave={async (event) => {
        event.preventDefault();
        if (!draft || busy || invalid) return;
        setBusy(true);
        setState('');
        try {
          const next = await api<Settings>('/api/decision/settings', {
            method: 'PUT',
            body: JSON.stringify(local ? { source: draft.source, enabled: draft.enabled, timeoutMs: draft.timeoutMs } : draft),
          });
          setSaved(next);
          setDraft(next);
          setState(t('decision.saved'));
        } catch {
          setState(t('decision.failed'));
        } finally {
          setBusy(false);
        }
      }}
    >
      {draft ? (
        <>
          <section className={styles.fieldSection}>
            <div className={styles.sectionTitle}>
              <h3>{t('decision.connectionTitle')}</h3>
            </div>
            <div className={styles.fields}>
              <Toggle
                checked={draft.enabled}
                label={t('decision.enabled')}
                disabled={busy}
                onChange={(enabled) => setDraft({ ...draft, enabled })}
              />
              {draft.source && (
                <FormField label={t('decision.source')} hint={!draft.localInstalled ? t('decision.download') : local ? t('decision.localHint') : undefined}>
                  <Select value={draft.source} disabled={busy} options={[
                    { value: 'external', label: t('decision.external') },
                    { value: 'local', label: t('decision.local'), disabled: !draft.localInstalled },
                  ]} onChange={value => {
                    setState('');
                    setDraft({ ...draft, source: value === 'local' ? 'local' : 'external' });
                  }} />
                </FormField>
              )}
              {!local && <>
              <FormField label={t('decision.provider')}>
                <Select value={draft.provider} disabled={busy} options={[
                  { value: 'celeris', label: 'Celeris' },
                  { value: 'openrouter', label: 'OpenRouter' },
                  { value: 'google', label: 'Google' },
                  { value: 'custom', label: t('models.billing.customProvider') },
                ]} onChange={value => {
                  if (value === draft.provider) return;
                  const provider = value as Settings['provider'];
                  setState('');
                  setDraft({ ...draft, provider, apiKeyId: null,
                    apiFormat: provider === 'celeris' ? 'openai' : draft.apiFormat,
                    baseUrl: provider === 'openrouter' ? 'https://openrouter.ai/api/v1'
                      : provider === 'google' ? 'https://generativelanguage.googleapis.com/v1beta'
                      : provider === 'celeris' ? 'https://inference.celeris.ai/celeris-1-decision/v1' : '',
                    model: provider === 'google' ? 'gemini-decision-1' : provider === 'celeris' ? 'celeris-1.1-decision' : '',
                    inputPricePerMillion: provider === 'google' ? 0.1 : provider === 'celeris' ? 0.004 : 0,
                    outputPricePerMillion: 0,
                  });
                }} />
              </FormField>
              {draft.provider === 'custom' && <FormField label={t('decision.apiFormat')} hint={t('decision.apiFormatHelp')}>
                <Select value={draft.apiFormat} disabled={busy} options={[
                  { value: 'openai', label: 'OpenAI Decisions (predicate)' },
                  { value: 'systemone', label: 'System One (noul)' },
                ]} onChange={value => setDraft({ ...draft, apiFormat: value as Settings['apiFormat'] })} />
              </FormField>}
              <FormField label={t('decision.url')}>
                <Input
                  type="url" disabled={busy} readOnly={draft.provider !== 'custom'}
                  value={draft.baseUrl}
                  onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })}
                />
              </FormField>
              <FormField label={t('decision.key')}>
                <Select
                  value={draft.apiKeyId === null ? '' : String(draft.apiKeyId)}
                  options={keys.map((key) => ({
                    value: String(key.id),
                    label: key.name,
                    hint: key.key_prefix,
                  }))}
                  onChange={(value) =>
                    setDraft({ ...draft, apiKeyId: value ? Number(value) : null })
                  }
                />
              </FormField>
              <FormField label={t('decision.model')} hint={draft.provider === 'openrouter' ? t('decision.catalogHelp') : undefined}>
                {draft.provider === 'openrouter' ? <OpenRouterModelInput
                  key={`${draft.provider}:${draft.apiKeyId}`} value={draft.model} catalog="decisions" apiKeyId={draft.apiKeyId}
                  onSelect={(model, prices) => setDraft({ ...draft, model,
                    inputPricePerMillion: prices?.inputPricePerMillion ?? 0,
                    outputPricePerMillion: prices?.outputPricePerMillion ?? 0,
                  })}
                /> : draft.provider === 'google' || draft.provider === 'celeris' ? <PresetModelInput key={draft.provider} value={draft.model}
                  presets={[{ id: draft.provider === 'celeris' ? 'celeris-1.1-decision' : 'gemini-decision-1',
                    name: draft.provider === 'celeris' ? 'Celeris 1.1 Decision' : 'Gemini Decision 1', prices: {
                    inputPricePerMillion: draft.provider === 'celeris' ? 0.004 : 0.1, outputPricePerMillion: 0, cacheReadPricePerMillion: null,
                  } }]} onSelect={(model, prices) => setDraft({ ...draft, model,
                    inputPricePerMillion: prices?.inputPricePerMillion ?? draft.inputPricePerMillion,
                    outputPricePerMillion: prices?.outputPricePerMillion ?? draft.outputPricePerMillion,
                  })}
                /> : <Input value={draft.model} disabled={busy} onChange={e => setDraft({ ...draft, model: e.target.value })} />}
              </FormField>
              </>}
            </div>
          </section>
          <section className={styles.fieldSection}>
            <div className={styles.sectionTitle}>
              <h3>{t('decision.parametersTitle')}</h3>
            </div>
            <div className={styles.fields}>
              <div className={styles.twoColumns}>
                <FormField label={t('decision.timeout')}>
                  <Input
                    type="number"
                    min={250}
                    max={30000}
                    value={draft.timeoutMs}
                    onChange={(e) => setDraft({ ...draft, timeoutMs: Number(e.target.value) })}
                  />
                </FormField>
                {!local && <>
                <FormField label={t('decision.price')}>
                  <Input
                    type="number"
                    min={0}
                    step="0.001"
                    value={draft.inputPricePerMillion}
                    onChange={(e) =>
                      setDraft({ ...draft, inputPricePerMillion: Number(e.target.value) })
                    }
                  />
                </FormField>
                <FormField label={t('decision.outputPrice')}>
                  <Input type="number" min={0} step="0.001" value={draft.outputPricePerMillion}
                    disabled={busy} onChange={e => setDraft({ ...draft, outputPricePerMillion: Number(e.target.value) })} />
                </FormField>
                </>}
              </div>
              <div className={styles.createKeyActions}>
                <button
                  type="button"
                  className="buttonSecondary"
                  disabled={busy || changed || !saved?.enabled || !(local ? saved.localInstalled : saved.hasApiKey)}
                  onClick={async () => {
                    setBusy(true);
                    setState('');
                    try {
                      await api('/api/decision/test', { method: 'POST', body: '{}' });
                      setState(t('decision.connected'));
                    } catch {
                      setState(t('decision.failed'));
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  {t('decision.test')}
                </button>
              </div>
            </div>
          </section>
        </>
      ) : (
        <section className={styles.fieldSection}>
          <p className={styles.checkError}>{state || t('decision.loading')}</p>
        </section>
      )}
    </IntegrationDetailPage>
  );
}
