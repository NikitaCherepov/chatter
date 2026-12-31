import { randomUUID } from 'node:crypto';
import express from 'express';
import nodeFetch from 'node-fetch';
import { ProxyAgent } from 'proxy-agent';
import { db } from '../db.js';
import { getChatGptConnection, listChatGptModels } from './chatgpt-connections.js';
import { type ConfiguredModel, allModels, getModelSettings, importModelKey, modelApiKey, updateModelSettings } from './model-settings.js';

const providers = {
  openrouter: 'https://openrouter.ai/api/v1',
  synthetic: 'https://api.synthetic.new/openai/v1',
  deepseek: 'https://api.deepseek.com/v1',
  lmstudio: 'http://127.0.0.1:1234/v1',
  custom: '',
  chatgpt: 'https://api.openai.com/v1',
};
type Model = { id: string; name: string; vision?: boolean };
class SetupError extends Error {
  constructor(code: string, readonly status?: number) { super(code); }
}
const value = (input: unknown) => typeof input === 'string' ? input.trim() : '';
const trimUrl = (url: string) => url.replace(/\/+$/, '');
const manualLimit = 200; // updateModelSettings limits each list to 200 cards.

function savedConnection(body: any) {
  if (body.apiKeyId == null) return;
  const saved = allModels(getModelSettings()).find(card => card.apiKeyId === body.apiKeyId
    && card.auth !== 'chatgpt' && trimUrl(card.baseUrl) === trimUrl(value(body.baseUrl)));
  if (!saved) throw new SetupError('connectionUnavailable');
  return saved;
}

async function catalog(body: any) {
  const saved = savedConnection(body);
  const source = saved ? 'custom' : value(body.source);
  if (!source && body.baseUrl) throw new SetupError('invalidKey');
  if (!Object.hasOwn(providers, source)) throw new SetupError('invalidSource');
  let baseUrl: string = providers[source];
  if (source === 'chatgpt') {
    const connection = getChatGptConnection(Number(body.connectionId));
    const models: Model[] = (await listChatGptModels(connection.id)).map(({ slug, name }) => ({ id: slug, name }));
    return { models, baseUrl, connection, manualOnly: !connection.canAssignAuto, apiKey: '', saved };
  }
  // Only the stored address and proxy may receive a saved credential.
  // The runtime's OpenAI client requires a token even for unauthenticated local servers.
  const apiKey = saved ? modelApiKey(saved.apiKeyId) : source === 'lmstudio' ? 'lm-studio' : value(body.apiKey);
  const local = source === 'lmstudio' || (saved && apiKey === 'lm-studio');
  if (local || source === 'custom') {
    const address = saved?.baseUrl || value(body.baseUrl) || baseUrl;
    const url = URL.canParse(address) && new URL(address);
    if (!url || url.username || url.password || url.search || url.hash || !['https:', 'http:'].includes(url.protocol)) {
      throw new SetupError('invalidUrl');
    }
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (local && !loopback) throw new SetupError('localOnly');
    if (!loopback && url.protocol !== 'https:') throw new SetupError('httpsRequired');
    if (local && !saved && url.pathname === '/') url.pathname = '/v1';
    baseUrl = trimUrl(saved?.baseUrl || url.href);
  }
  if (!apiKey || apiKey.length > 8192 || /[|;\r\n\0]/.test(apiKey)) throw new SetupError('invalidKey');
  const signal = AbortSignal.timeout(15000);
  async function request(url: string) {
    const options = { signal, redirect: 'error' as const,
      headers: { Accept: 'application/json', ...(!local && { Authorization: 'Bearer ' + apiKey }) } };
    const response = saved?.proxyUrl
      ? await nodeFetch(url, { ...options, agent: new ProxyAgent({ getProxyForUrl: () => saved.proxyUrl }) })
      : await fetch(url, options);
    if ([401, 403].includes(response.status)) throw new SetupError('denied');
    if (!response.ok) throw new SetupError('httpError', response.status);
    return await response.json() as { data?: any[] };
  }
  // The public catalogs accept invalid credentials.
  if (baseUrl === providers.synthetic) await request('https://api.synthetic.new/v2/quotas');
  const result = await request(baseUrl + (baseUrl === providers.openrouter ? '/models/user' : '/models'));
  const models: Model[] = [];
  if (Array.isArray(result?.data)) for (const item of result.data) {
    const id = value(item?.id);
    const info = item?.architecture ?? item;
    if (!id || id.length > 300 || /[|;\r\n\0]/.test(id) || (Array.isArray(info.output_modalities) && !info.output_modalities.includes('text'))) continue;
    const vision = Array.isArray(info.input_modalities) ? info.input_modalities.includes('image') : undefined;
    models.push({ id, name: value(item.display_name) || value(item.name) || id, vision });
  }
  return { models, baseUrl, apiKey, manualOnly: false, connection: null, saved };
}

type Provider = Awaited<ReturnType<typeof catalog>>;
function matches(card: ConfiguredModel, provider: Provider, keyId = provider.saved?.apiKeyId) {
  if (provider.connection) return card.chatGptConnectionId === provider.connection.id;
  return card.auth !== 'chatgpt' && trimUrl(card.baseUrl) === provider.baseUrl
    && (keyId != null ? card.apiKeyId === keyId : modelApiKey(card.apiKeyId) === provider.apiKey);
}

function apply(body: any, provider: Provider) {
  const { models, baseUrl, apiKey, manualOnly, connection, saved } = provider;
  if (body.models !== undefined && (!Array.isArray(body.models) || body.models.length > manualLimit)) {
    throw new SetupError('tooMany');
  }
  const additional = new Set<string>((body.models ?? []).map(value));
  const single = value(body.model);
  const pro = value(body.pro) || (!manualOnly && single);
  const lite = value(body.lite) || (!manualOnly && single);
  const manual = value(body.manual) || single;
  const vision = value(body.vision);
  if (!pro && !lite && !manual && !vision && !additional.size) throw new SetupError('selectModel');
  if (manualOnly && (pro || lite || vision)) throw new SetupError('manualOnly');
  return db.transaction(() => {
    const settings = getModelSettings();
    const configured = allModels(settings);
    // Do not change assignments if another editor configured an empty profile during selection.
    if (body.models && (pro || lite || manual || vision) && configured.some(card => card.model)) {
      throw new SetupError('profileChanged');
    }
    if (connection && getChatGptConnection(connection.id).shared !== connection.shared) throw new SetupError('profileChanged');
    if (saved && (!configured.some(card => matches(card, provider) && card.proxyUrl === saved.proxyUrl) || modelApiKey(saved.apiKeyId) !== apiKey)) {
      throw new SetupError('connectionUnavailable');
    }
    const keyName = body.source === 'lmstudio' ? 'LM Studio' : new URL(baseUrl).hostname;
    const apiKeyId = connection ? null : saved?.apiKeyId ?? importModelKey(keyName, apiKey);
    function select(chain: ConfiguredModel[], model: string, role: string, append = false) {
      const selected = models.find(m => m.id === model);
      if (!selected || (role === 'vision' && selected.vision === false)) throw new SetupError('unavailable');
      const index = chain.findIndex(m => m.model === model && matches(m, provider, apiKeyId));
      if (append && index >= 0) return chain[index];
      const id = role + '-' + randomUUID();
      const card: ConfiguredModel = index >= 0 ? chain.splice(index, 1)[0] : {
        id, uniqueId: id, baseUrl: saved?.baseUrl ?? baseUrl, model, apiKeyId, name: selected.name, proxyUrl: saved?.proxyUrl,
        supportsVision: selected.vision ?? (role === 'vision' || vision === model),
        ...(connection && { auth: 'chatgpt', chatGptConnectionId: connection.id }),
      };
      if (card.paused) throw new SetupError('paused');
      if (append) chain.push(card);
      else chain.unshift(card);
      return card;
    }
    if (pro) select(settings.proModels, pro, 'pro');
    if (lite) select(settings.liteModels, lite, 'lite');
    if (vision) settings.visionModel = select([settings.visionModel], vision, 'vision');
    const preferredModel = manual ? select(settings.manualModels, manual, 'manual').uniqueId : null;
    for (const model of additional) {
      // Cards hidden from the chat picker can be made visible in the model editor.
      if (!configured.some(card => card.model === model && matches(card, provider, apiKeyId))) {
        select(settings.manualModels, model, 'manual', true);
      }
    }
    if (settings.manualModels.length > manualLimit) throw new SetupError('tooMany');
    updateModelSettings(settings);
    return preferredModel;
  })();
}

export function localModelSetup(onApplied: () => void) {
  const router = express.Router();
  router.post(['/list', '/apply'], async (req, res) => {
    try {
      const provider = await catalog(req.body || {});
      const { manualOnly } = provider;
      if (!provider.models.length) throw new SetupError('empty');
      if (!/^\/apply\/?$/i.test(req.path)) {
        const settings = getModelSettings();
        const cards = allModels(settings);
        const added = new Set(cards.filter(card => matches(card, provider)).map(card => card.model));
        const unique = new Map(provider.models.map(model => [model.id, model]));
        const models = [...unique.values()].map(model => ({ ...model, added: added.has(model.id) }));
        return res.json({ models, manualOnly, configured: cards.some(card => card.model),
          remaining: manualLimit - settings.manualModels.length });
      }
      const preferredModel = apply(req.body, provider);
      onApplied();
      return res.json({ ok: true, manualOnly, preferredModel });
    } catch (error) {
      if (error instanceof SetupError) return res.status(400).json({ error: 'setup_' + error.message, status: error.status });
      if (error instanceof Error && error.message === 'chatgpt_reauthorization_required') {
        return res.status(400).json({ error: error.message });
      }
      return res.status(400).json({ error: req.body?.source === 'lmstudio' ? 'setup_localFailed' : 'setup_failed' });
    }
  });
  return router;
}
