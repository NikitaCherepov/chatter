import { getImageGenerationSettings } from './image-generation-settings.js';
import { modelApiKey } from './model-settings.js';

type CheckInput = {
  provider?: string;
  model?: string;
  apiKeyId?: number | null;
  apiKey?: string;
  accountId?: string;
};

// An explicit vault selection takes precedence over credentials saved for a different model.
function selectedKey(input: CheckInput) {
  const id = input.apiKeyId;
  if (id == null) return String(input.apiKey || '').trim();
  const key = Number.isSafeInteger(id) && id > 0 ? modelApiKey(id).trim() : '';
  if (!key) throw Error('api_key_not_found');
  return key;
}

async function catalog(url: string, key: string, provider: string) {
  // Credentials must stay on the provider's origin, including on redirects.
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(15000), redirect: 'error',
  }).catch(() => { throw Error(`${provider} model check failed`); });
  const payload = response.ok && await response.json().catch(() => null);
  if (!payload || (provider === 'Cloudflare' && payload.success !== true)) {
    // Upstream errors may echo submitted credentials.
    throw Error(`${provider} model check failed (HTTP ${response.status})`);
  }
  return payload;
}

type Parameter = { type?: string; values: (string | number | boolean)[]; min?: number; max?: number };

async function getOpenRouterImageCapabilities(input: CheckInput, model: string) {
  const parts = model.split('/');
  if (parts.length < 2 || parts.some(part => !/^[A-Za-z0-9._:@-]+$/.test(part) || part === '.' || part === '..')) {
    throw Error('Use an OpenRouter model slug such as x-ai/grok-imagine-image-quality');
  }
  const { openrouter } = getImageGenerationSettings();
  const key = selectedKey(input) || openrouter.apiKey;
  if (!key) throw Error('OpenRouter API key is required for image models');
  const path = parts.map(encodeURIComponent).join('/');
  const baseUrl = openrouter.baseUrl.replace(/\/+$/, '');
  const payload = await catalog(`${baseUrl}/images/models/${path}/endpoints`, key, 'OpenRouter');
  const endpoints = payload.data?.endpoints || payload.endpoints || payload.data;
  if (!Array.isArray(endpoints) || !endpoints.length) throw Error('OpenRouter did not return image endpoints for this model');

  const names = new Set<string>();
  const parameters: Record<string, Parameter> = Object.create(null);
  for (const endpoint of endpoints) {
    const supported = endpoint?.supported_parameters;
    if (Array.isArray(supported)) {
      for (const name of supported) if (typeof name === 'string') names.add(name);
    } else if (supported && typeof supported === 'object') {
      for (const [name, descriptor] of Object.entries<Partial<Parameter>>(supported)) {
        names.add(name);
        if (!descriptor || typeof descriptor !== 'object' || Array.isArray(descriptor)) continue;
        const current = parameters[name];
        const values = Array.isArray(descriptor.values)
          ? descriptor.values.filter(value => ['string', 'number', 'boolean'].includes(typeof value))
          : [];
        parameters[name] = {
          type: typeof descriptor.type === 'string' ? descriptor.type : current?.type,
          values: [...new Set([...(current?.values || []), ...values])],
          ...(Number.isFinite(descriptor.min) && { min: descriptor.min }),
          ...(Number.isFinite(descriptor.max) && { max: descriptor.max }),
        };
      }
    }
  }
  return { model, endpointCount: endpoints.length, supportedParameters: [...names].sort(), parameters };
}

async function getCloudflareImageCapabilities(input: CheckInput, model: string) {
  if (!/^@cf\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(model)) {
    throw Error('Use a Cloudflare model id such as @cf/black-forest-labs/flux-2-klein-4b');
  }
  const saved = getImageGenerationSettings().cloudflare;
  const token = selectedKey(input) || saved.apiToken;
  const accountId = String(input.accountId || '').trim() || saved.accountId;
  if (!token) throw Error('Cloudflare API token is required to check the model');
  if (!accountId || accountId === '.' || accountId === '..') throw Error('Cloudflare Account ID is required to check the model');
  const payload = await catalog(
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/models/search?task=text-to-image&per_page=100`,
    token, 'Cloudflare',
  );
  if (!Array.isArray(payload.result) || !payload.result.some(entry => entry?.name === model)) {
    throw Error('This Cloudflare model is not available for the account (check the model id)');
  }
  // The FLUX.2 Klein adapter derives width and height from quality and aspect ratio.
  return {
    model, endpointCount: 1,
    supportedParameters: ['input_references', 'quality'],
    parameters: {
      quality: { type: 'enum', values: ['auto', 'low', 'medium', 'high'] },
      input_references: { type: 'images', max: 4, maxSide: 512 },
      width: { type: 'integer', min: 256, max: 1920, default: 1024 },
      height: { type: 'integer', min: 256, max: 1920, default: 768 },
    },
  };
}

export async function checkImageModel(input: CheckInput) {
  const model = String(input?.model || '').trim();
  return input?.provider === 'cloudflare'
    ? getCloudflareImageCapabilities(input, model)
    : getOpenRouterImageCapabilities(input, model);
}
