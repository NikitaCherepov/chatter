import { db } from '../db.js';
import { importModelKey, modelApiKey } from './model-settings.js';

const names = { tavily: 'Tavily', browserless: 'Browserless', cartesia: 'Cartesia' };
export type Provider = keyof typeof names;
type Stored = { apiKeyId: number | null; baseUrl?: string; model?: string };

function settingsKey(provider: Provider) {
  if (!Object.hasOwn(names, provider)) throw Error('invalid_provider');
  return provider + '_settings';
}

function read(provider: Provider): Stored | undefined {
  const row = db.prepare('SELECT value_json FROM system_settings WHERE key = ?').get(settingsKey(provider)) as { value_json: string } | undefined;
  return row && JSON.parse(row.value_json);
}

function save(provider: Provider, settings: Stored) {
  db.prepare(`INSERT INTO system_settings(key, value_json, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`)
    .run(settingsKey(provider), JSON.stringify(settings), Date.now());
}

function baseUrl(input: unknown) {
  if (typeof input !== 'string') throw Error('invalid_provider_url');
  let url: URL;
  try { url = new URL(input.trim()); } catch { throw Error('invalid_provider_url'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || /[?#]/.test(url.href)) {
    throw Error('invalid_provider_url');
  }
  return url.href.replace(/\/+$/, '');
}

function fromEnv(provider: Provider) {
  if (provider === 'cartesia') return { apiKey: process.env.CARTESIA_API_KEY?.trim() || '', model: process.env.CARTESIA_MODEL_ID?.trim() || 'sonic-3.5' };
  if (provider === 'browserless') return { apiKey: process.env.BROWSERLESS_TOKEN?.trim() || '', baseUrl: baseUrl(process.env.BROWSERLESS_BASE_URL || 'https://production-sfo.browserless.io') };
  return { apiKey: process.env.TAVILY_API_KEY?.trim() || '', baseUrl: baseUrl(process.env.TAVILY_API_BASE_URL || 'https://api.tavily.com') };
}

// Only seed a missing row. A detached key must stay detached even if env is retained for rollback.
const seed = db.transaction((provider: Provider): Stored => {
  const existing = read(provider);
  if (existing) return existing;
  const { apiKey, ...fields } = fromEnv(provider);
  const settings = { ...fields, apiKeyId: apiKey ? importModelKey(names[provider], apiKey) : null };
  save(provider, settings);
  return settings;
});

export function providerRuntime(provider: Provider): Stored & { apiKey: string } {
  const stored = read(provider);
  // Legacy installations can still use their env credentials without a configured vault.
  // Never claim a successful migration or write plaintext in this case.
  if (!stored && !process.env.ENCRYPTION_KEY) return { apiKeyId: null, ...fromEnv(provider) };
  const settings = stored ?? seed(provider);
  return { ...settings, apiKey: modelApiKey(settings.apiKeyId) };
}

export function getProviderSettings(provider: Provider) {
  const { apiKeyId, model, baseUrl } = read(provider) ?? seed(provider);
  const configured = !!modelApiKey(apiKeyId);
  if (provider === 'browserless') return { baseUrl, apiKeyId, token: '', hasToken: configured };
  if (provider === 'cartesia') return { model, apiKeyId, apiKey: '', hasApiKey: configured };
  return { baseUrl, apiKeyId, apiKey: '', hasApiKey: configured };
}

export const updateProviderSettings = db.transaction((provider: Provider, patch: Record<string, unknown>) => {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw Error('bad_provider_settings');
  const current = read(provider) ?? seed(provider);
  const next = { ...current };
  const secret = provider === 'browserless' ? patch.token : patch.apiKey;
  if (secret !== undefined && typeof secret !== 'string') throw Error('invalid_api_key');
  if (typeof secret === 'string' && secret.trim()) {
    // Never overwrite another consumer's shared vault entry.
    next.apiKeyId = importModelKey(names[provider], secret);
  } else if (patch.apiKeyId !== undefined) {
    const id = patch.apiKeyId;
    if (id !== null && (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 || !modelApiKey(id))) throw Error('api_key_not_found');
    next.apiKeyId = id as number | null;
  }
  if (provider === 'cartesia' && patch.model !== undefined) {
    if (typeof patch.model !== 'string' || !patch.model.trim() || /[\r\n\0]/.test(patch.model)) throw Error('bad_provider_settings');
    next.model = patch.model.trim();
  }
  if (provider !== 'cartesia' && patch.baseUrl !== undefined) {
    next.baseUrl = baseUrl(patch.baseUrl);
    if (next.baseUrl !== current.baseUrl && next.apiKeyId && next.apiKeyId === current.apiKeyId && !(typeof secret === 'string' && secret.trim())) {
      throw Error('provider_key_required_for_new_url');
    }
  }
  save(provider, next);
  return getProviderSettings(provider);
});

const providers = Object.keys(names) as Provider[];
export function providerKeyUsage(id: number): string[] {
  return providers.filter(provider => read(provider)?.apiKeyId === id).map(provider => names[provider]);
}

export function replaceProviderKey(id: number, replacement: number | null) {
  for (const provider of providers) {
    const settings = read(provider);
    if (settings?.apiKeyId === id) save(provider, { ...settings, apiKeyId: replacement });
  }
}
