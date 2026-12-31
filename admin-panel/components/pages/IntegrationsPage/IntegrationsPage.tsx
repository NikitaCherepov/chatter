'use client';

import { useEffect, useState, type Dispatch, type FormEvent, type SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import type { AdminSection } from '../../AdminShell/AdminShell';
import type { VaultTtsSettings, Settings } from '../../../lib/types';
import { Icon } from '../../icons/icons';
import { CloudTtsPage } from './CloudTtsPage';
import { ImageGenerationPage } from './ImageGenerationPage';
import { PineconePage } from './PineconePage';
import { WebReaderPage } from './WebReaderPage';
import { WebSearchPage } from './WebSearchPage';
import { TranscriptionPage } from './TranscriptionPage';
import { DecisionPage } from './DecisionPage';
import { ChatGptPage } from './ChatGptPage';
import { api } from '../../../lib/api';
import styles from './IntegrationsPage.module.css';

type IntegrationId = 'decision' | 'pinecone' | 'web-search' | 'web-reader' | 'cloud-tts' | 'image-generation' | 'transcription' | 'chatgpt';

const PROVIDERS = [
  ['web-search', 'webSearch', 'tavily'],
  ['web-reader', 'webReader', 'browserless'],
  ['cloud-tts', 'cloudTts', 'cartesia'],
  ['image-generation', 'imageGeneration', 'image-generation'],
] as const;

const INTEGRATION_IDS: Array<{ id: IntegrationId; icon: string }> = [
  { id: 'chatgpt', icon: 'GPT' },
  { id: 'decision', icon: 'D' },
  { id: 'pinecone', icon: 'Pi' },
  { id: 'web-search', icon: 'WS' },
  { id: 'web-reader', icon: 'WR' },
  { id: 'cloud-tts', icon: 'TT' },
  { id: 'image-generation', icon: 'IG' },
  { id: 'transcription', icon: 'ST' },
];

export function IntegrationsPage({
  local, onDirtyChange,
  settings,
  setSettings,
  saving,
  saveState,
  onSave,
  onNavigate,
}: {
  local: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  settings: Settings;
  setSettings: Dispatch<SetStateAction<Settings>>;
  saving: boolean;
  saveState: string;
  onSave: (event: FormEvent) => void;
  onNavigate: (section: AdminSection) => void;
}) {
  const { t } = useTranslation();
  const [embeddingConfigured, setEmbeddingConfigured] = useState(false);
  const [selected, setSelected] = useState<IntegrationId | null>(() => {
    if (!local || typeof window === 'undefined') return null;
    const target = new URLSearchParams(window.location.search).get('integration');
    return target === 'embeddings' ? 'pinecone' : target === 'decision' ? target : null;
  });
  const [transcriptionConfigured, setTranscriptionConfigured] = useState(false);
  const [chatGptConfigured, setChatGptConfigured] = useState(false);
  const [decisionConfigured, setDecisionConfigured] = useState(false);
  const [vaultTtsConfigured, setVaultTtsConfigured] = useState(false);
  const [loadState, setLoadState] = useState<Partial<Record<IntegrationId, string>>>({});

  // Independent requests keep unrelated integrations usable if one provider fails to load.
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    for (const [id, field, provider] of PROVIDERS) {
      void api<Partial<Settings[typeof field]>>('/api/' + provider + '/settings', { signal })
        .then(result => {
          if (signal.aborted) return;
          setSettings(current => ({ ...current, [field]: { ...current[field], ...result } }));
          setLoadState(state => ({ ...state, [id]: '' }));
        })
        .catch(error => {
          if (!signal.aborted) setLoadState(state => ({ ...state, [id]: String(error) }));
        });
    }
    return () => controller.abort();
  }, [setSettings]);

  useEffect(() => {
    if (local && selected === null) {
      void api<{ provider: string; hasApiKey: boolean; localModelInstalled?: boolean }>('/api/vector-memory/settings')
        .then(value => setEmbeddingConfigured(value.provider === 'local' ? !!value.localModelInstalled : value.hasApiKey)).catch(() => setEmbeddingConfigured(false));
    }
    void api<{ enabled: boolean; hasApiKey: boolean; configured?: boolean }>('/api/decision/settings')
      .then(value => setDecisionConfigured(value.configured ?? (value.enabled && value.hasApiKey))).catch(() => setDecisionConfigured(false));
    void api<{ connections: unknown[] }>('/api/chatgpt/connections').then(value => setChatGptConfigured(value.connections.length > 0)).catch(() => setChatGptConfigured(false));
    void api<{ enabled: boolean; hasApiKey: boolean }>('/api/transcription/settings')
      .then(value => setTranscriptionConfigured(value.enabled && value.hasApiKey))
      .catch(() => setTranscriptionConfigured(false));
    if (selected === null) {
      void Promise.allSettled([
        api<VaultTtsSettings>('/api/cloud-tts/settings'),
        api<VaultTtsSettings>('/api/elevenlabs-tts/settings'),
      ]).then(results => setVaultTtsConfigured(
        results.some(result => result.status === 'fulfilled' && Boolean(result.value.apiKeyId && result.value.model)),
      ));
    }
  }, [selected, local]);

  if (selected === 'decision') return <DecisionPage onDirtyChange={onDirtyChange} onBack={() => setSelected(null)} />;

  if (selected === 'pinecone') {
    return (
      <PineconePage onDirtyChange={onDirtyChange}
        settings={settings.pinecone}
        onChange={(patch) =>
          setSettings((current) => ({ ...current, pinecone: { ...current.pinecone, ...patch } }))
        }
        saving={saving}
        saveState={saveState}
        onBack={() => setSelected(null)}
        onSave={onSave}
      />
    );
  }

  if (selected && PROVIDERS.some(([id]) => id === selected) && loadState[selected] !== '') {
    return <div className={styles.stack}>
      {loadState[selected] ? <p role="alert">{loadState[selected]}</p> : <p>{t('decision.loading')}</p>}
      <button type="button" className="buttonSecondary" onClick={() => setSelected(null)}>{t('integrations.back')}</button>
    </div>;
  }

  const detail = { onDirtyChange, onBack: () => setSelected(null) };
  function update<K extends typeof PROVIDERS[number][1]>(field: K) {
    return (patch: Partial<Settings[K]>) => setSettings(current => ({
      ...current, [field]: { ...current[field], ...patch },
    }));
  }
  if (selected === 'web-search') {
    return <WebSearchPage {...detail} settings={settings.webSearch} onChange={update('webSearch')} />;
  }
  if (selected === 'web-reader') {
    return <WebReaderPage {...detail} settings={settings.webReader} onChange={update('webReader')} />;
  }
  if (selected === 'cloud-tts') {
    return <CloudTtsPage {...detail} settings={settings.cloudTts} onChange={update('cloudTts')} />;
  }
  if (selected === 'image-generation') {
    return <ImageGenerationPage {...detail} settings={settings.imageGeneration} onChange={update('imageGeneration')} />;
  }
  if (selected === 'transcription') {
    return <TranscriptionPage onDirtyChange={onDirtyChange} onBack={() => setSelected(null)} />;
  }

  if (selected === 'chatgpt') return <ChatGptPage onBack={() => setSelected(null)} />;
  const configured: Record<IntegrationId, boolean> = {
    decision: decisionConfigured,
    chatgpt: chatGptConfigured,
    pinecone: local ? embeddingConfigured : settings.pinecone.hasEmbeddingApiKey,
    'web-search': settings.webSearch.enabled,
    'web-reader': settings.webReader.enabled
      && (settings.webReader.desktopEnabled || (settings.webReader.browserlessEnabled && settings.webReader.hasToken)),
    'cloud-tts': settings.cloudTts.hasApiKey || vaultTtsConfigured,
    'image-generation': settings.imageGeneration.enabled && (
      settings.imageGeneration.provider === 'cloudflare'
        ? settings.imageGeneration.cloudflare.hasApiToken
        : settings.imageGeneration.openrouter.hasApiKey
    ),
    transcription: transcriptionConfigured,
  };

  return (
    <div className={styles.stack}>
      <section className={styles.intro}>
        <div>
          <h2>{t('integrations.title')}</h2>
          <p>{t('integrations.subtitle')}</p>
        </div>
      </section>
      <div className={styles.grid}>
        <button type="button" className={styles.card} onClick={() => onNavigate('models')}>
          <span className={styles.icon}>AI</span>
          <span className={styles.info}>
            <small>{t('integrations.modelsLink.label')}</small>
            <strong>{t('integrations.modelsLink.description')}</strong>
            <em>{settings.hasAiApiKey ? t('integrations.statusConfigured') : t('integrations.statusNotConfigured')}</em>
          </span>
          <Icon name="arrow" />
        </button>
        {INTEGRATION_IDS.map((item) => (
          <button
            type="button"
            className={styles.card}
            key={item.id}
            onClick={() => setSelected(item.id)}
          >
            <span className={styles.icon}>{item.icon}</span>
            <span className={styles.info}>
              <small>{item.id === 'chatgpt' ? 'OpenAI' : t(`integrations.items.${item.id}.group`)}</small>
              <strong>{item.id === 'chatgpt' ? t('chatgpt.title') : t(`integrations.items.${item.id}.name`)}</strong>
              <em>
                {(item.id === 'image-generation' && !settings.imageGeneration.enabled)
                  || (item.id === 'web-search' && !settings.webSearch.enabled)
                  || (item.id === 'web-reader' && !settings.webReader.enabled)
                  ? t('integrations.statusDisabled')
                  : configured[item.id]
                    ? t('integrations.statusConfigured')
                    : item.id === 'chatgpt' ? t('chatgpt.firstSignIn') : t(`integrations.items.${item.id}.description`)}
              </em>
            </span>
            <Icon name="arrow" />
          </button>
        ))}
      </div>
    </div>
  );
}
