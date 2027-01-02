import { linkedCatalog } from './model-link.js';
import { db } from '../db.js';
import { desktopModelInstalled, desktopModelsEnabled } from './desktop-models.js';
import { modelApiKey } from './model-settings.js';

export type DecisionSettings = {
  source?: 'local' | 'external';
  provider: 'custom' | 'openrouter' | 'google' | 'celeris';
  apiFormat: 'openai' | 'systemone';
  enabled: boolean;
  baseUrl: string;
  model: string;
  apiKeyId: number | null;
  timeoutMs: number;
  inputPricePerMillion: number;
  outputPricePerMillion: number;
};
const key = 'decision_settings_v1';
const defaults: DecisionSettings = {
  provider: 'celeris',
  apiFormat: 'openai',
  enabled: false,
  baseUrl: 'https://inference.celeris.ai/celeris-1-decision/v1',
  model: 'celeris-1.1-decision',
  apiKeyId: null,
  timeoutMs: 5000,
  inputPricePerMillion: 0.004,
  outputPricePerMillion: 0,
};
export function getDecisionSettings(): DecisionSettings {
  const row = db.prepare('SELECT value_json FROM system_settings WHERE key = ?').get(key) as
    { value_json: string } | undefined;
  if (!row) return { ...defaults };
  const stored = JSON.parse(row.value_json);
  const settings: DecisionSettings = { ...defaults, ...stored };
  // Recognize the existing Celeris connection without changing its key, model or prices.
  const celerisUrl = settings.baseUrl.replace(/\/+$/, '').replace(/\/decisions$/, '');
  if (!stored.provider || (stored.provider === 'custom' && settings.apiFormat === 'openai')) {
    settings.provider = celerisUrl === defaults.baseUrl ? 'celeris' : (stored.provider ?? 'custom');
  }
  return settings;
}
export function decisionPublicSettings() {
  const settings = getDecisionSettings();
  return { ...settings, hasApiKey: Boolean(modelApiKey(settings.apiKeyId)) };
}
export function decisionAvailable(settings = getDecisionSettings()) {
  return settings.enabled && (settings.source === 'local' ? desktopModelsEnabled() : settings.apiKeyId !== null);
}

// The external provider, API key and prices stay in storage when the owner switches to D3.
export function decisionRuntimeSettings(settings = getDecisionSettings()): DecisionSettings {
  if (settings.source !== 'local') return settings;
  return { ...settings, provider: 'custom', apiFormat: 'systemone', model: 'd3-edge',
    apiKeyId: null, baseUrl: '', inputPricePerMillion: 0, outputPricePerMillion: 0 };
}

export function nativeDecision() {
  const settings = getDecisionSettings();
  return decisionAvailable(settings) ? decisionRuntimeSettings(settings).model : undefined;
}

export function decisionChoice(userId: number) {
  const own = nativeDecision();
  const remote = linkedCatalog(userId);
  const peer = remote?.decision && {
    id: remote.instance + ':' + remote.account, model: remote.decision,
    instance: remote.instance, account: remote.account,
  };
  const row = db.prepare('SELECT preferred_decision FROM users WHERE id = ?').get(userId) as { preferred_decision: string | null } | undefined;
  const preferred = row?.preferred_decision ?? null;
  const selected = peer && peer.id === preferred ? peer : undefined;
  return { own, peer, preferred, selected, available: Boolean(own || selected) };
}

export function decisionConfig(userId: number) {
  const { own, peer, preferred, available } = decisionChoice(userId);
  return { available, decision: { connected: Boolean(linkedCatalog(userId)), own, preferred, peer: peer && { id: peer.id, model: peer.model } } };
}

export function preferDecision(userId: number, id: unknown) {
  if (id !== null) {
    const { own, peer } = decisionChoice(userId);
    if (id === 'own' ? !own : typeof id !== 'string' || peer?.id !== id) return false;
  }
  db.prepare('UPDATE users SET preferred_decision = ? WHERE id = ?').run(id, userId);
  return true;
}

export async function decisionPanelSettings() {
  const settings = decisionPublicSettings();
  if (!desktopModelsEnabled()) return settings;
  const localInstalled = await desktopModelInstalled('d3-edge');
  return { ...settings, source: settings.source ?? 'external', localInstalled,
    activeModel: decisionRuntimeSettings(settings).model,
    configured: settings.enabled && (settings.source === 'local' ? localInstalled : settings.hasApiKey) };
}

export async function saveDecisionPanelSettings(raw: any) {
  if (raw?.source === 'local') {
    if (!desktopModelsEnabled()) throw new Error('decision_invalid_settings');
    if ((raw.enabled ?? getDecisionSettings().enabled) && !(await desktopModelInstalled('d3-edge')))
      throw new Error('decision_unavailable');
    const { source, enabled, timeoutMs } = raw;
    setDecisionSettings({ source, ...(enabled !== undefined && { enabled }), ...(timeoutMs !== undefined && { timeoutMs }) });
  } else {
    setDecisionSettings(raw);
  }
  return decisionPanelSettings();
}

export function setDecisionSettings(raw: any) {
  const next = { ...getDecisionSettings(), ...raw };
  const url = new URL(next.baseUrl);
  if (
    (next.source !== undefined && next.source !== 'external' && next.source !== 'local') ||
    (next.source === 'local' && !desktopModelsEnabled()) ||
    !['custom', 'openrouter', 'google', 'celeris'].includes(next.provider) ||
    !['openai', 'systemone'].includes(next.apiFormat) ||
    !['https:', 'http:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    typeof next.enabled !== 'boolean' ||
    typeof next.model !== 'string' ||
    !next.model.trim() ||
    next.model.length > 200 ||
    !Number.isInteger(next.timeoutMs) ||
    next.timeoutMs < 250 ||
    next.timeoutMs > 30000 ||
    !Number.isFinite(next.inputPricePerMillion) ||
    next.inputPricePerMillion < 0 ||
    !Number.isFinite(next.outputPricePerMillion) ||
    next.outputPricePerMillion < 0 ||
    (next.apiKeyId !== null &&
      (!Number.isSafeInteger(next.apiKeyId) || !modelApiKey(next.apiKeyId)))
  )
    throw new Error('decision_invalid_settings');
  const settings: DecisionSettings = {
    ...(next.source === 'local' && { source: 'local' as const }),
    provider: next.provider,
    apiFormat: next.provider === 'celeris' ? 'openai' : next.apiFormat,
    enabled: next.enabled,
    baseUrl: url.href.replace(/\/$/, ''),
    model: next.model.trim(),
    apiKeyId: next.apiKeyId,
    timeoutMs: next.timeoutMs,
    inputPricePerMillion: next.inputPricePerMillion,
    outputPricePerMillion: next.outputPricePerMillion,
  };
  db.prepare(
    'INSERT INTO system_settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at',
  ).run(key, JSON.stringify(settings), Date.now());
  return decisionPublicSettings();
}
export function decisionKeyUsage(id: number): string[] {
  return getDecisionSettings().apiKeyId === id ? ['Decision'] : [];
}
export function replaceDecisionKey(id: number, replacement: number | null) {
  const settings = getDecisionSettings();
  if (settings.apiKeyId === id)
    setDecisionSettings({
      apiKeyId: replacement,
      ...(replacement === null && settings.source !== 'local' ? { enabled: false } : {}),
    });
}
