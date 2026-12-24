import { getModelOverride, setModelProvider } from './token-quota.js';

const flag = { type: 'boolean' };
const text = { type: 'string' };
const price = { type: ['number', 'null'], minimum: 0 };
const tier = { type: ['integer', 'null'], enum: [1, 2, 3, null] };
const billingFields = {
  contextLength: { type: ['integer', 'null'], minimum: 1000 },
  coefficient: { type: 'number', minimum: 0 }, isFree: flag,
  providerKind: { type: ['string', 'null'], enum: ['openrouter', 'custom', 'deepseek', 'xiaomi', null] },
  openrouterProviderSlug: { type: ['string', 'null'] },
  pricingMode: { type: 'string', enum: ['manual', 'auto'] },
  inputPricePerMillion: price, outputPricePerMillion: price, cacheReadPricePerMillion: price,
  intelTier: tier, priceTier: tier,
};
export const modelFields = {
  name: text, description: text, uniqueId: text, model: text, baseUrl: text, apiKeyId: { type: 'integer', minimum: 1 },
  supportsVision: flag, supportsTools: flag, paused: flag,
  accessMode: { type: 'string', enum: ['all', 'admins', 'selected'] },
  allowedUserIds: { type: 'array', items: { type: 'integer', minimum: 1 }, maxItems: 10000 },
  ...billingFields,
};

export function billingSnapshot(id: string) {
  const m = getModelOverride(id);
  return {
    contextLength: m?.context_length ?? null, coefficient: m?.coefficient ?? 1, isFree: !!m?.is_free,
    providerKind: m?.provider_kind ?? null, openrouterProviderSlug: m?.openrouter_provider_slug ?? null,
    pricingMode: m?.pricing_mode ?? null, inputPricePerMillion: m?.input_price_per_million ?? null,
    outputPricePerMillion: m?.output_price_per_million ?? null, cacheReadPricePerMillion: m?.cache_read_price_per_million ?? null,
    intelTier: m?.intel_tier ?? null, priceTier: m?.price_tier ?? null,
  };
}

export function validateFields(fields: Record<string, any>, billingOnly = false) {
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return 'invalid_fields';
  for (const [key, value] of Object.entries(fields)) {
    if (!Object.hasOwn(billingOnly ? billingFields : modelFields, key)) return 'unknown_field:' + key;
    const rule = modelFields[key as keyof typeof modelFields];
    const valid = [rule.type].flat().some(type => {
      if (type === 'null') return value === null;
      if (type === 'integer') return Number.isSafeInteger(value);
      if (type === 'number') return Number.isFinite(value);
      if (type === 'array') return Array.isArray(value) && value.length <= 10000 && value.every(n => Number.isSafeInteger(n) && n > 0);
      return typeof value === type;
    });
    if (!valid || ('minimum' in rule && value !== null && value < rule.minimum) ||
        ('enum' in rule && !rule.enum.some(item => item === value))) return 'invalid_field:' + key;
    if (typeof value !== 'string') continue;
    if (key !== 'description' && (!value.trim() || value !== value.trim() || /[\r\n\0]/.test(value))) return 'invalid_field:' + key;
    if ((key === 'model' || key === 'uniqueId') && (/[|;]/.test(value) || value.length > (key === 'model' ? 300 : 200))) return 'invalid_field:' + key;
    if (key === 'baseUrl') {
      let url: URL;
      try { url = new URL(value); } catch { return 'invalid_endpoint'; }
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash)
        return 'invalid_endpoint';
    }
  }
}

export function splitModelFields(fields: Record<string, unknown>) {
  const card: Record<string, unknown> = {}, billing: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (Object.hasOwn(billingFields, key)) billing[key] = value;
    else if (Object.hasOwn(modelFields, key)) card[key] = value;
  }
  return { card, billing };
}

// Validate the entire batch before writing any overrides inside the model settings transaction.
export function applyBillingDrafts(drafts: any, ids: Set<string>) {
  if (!Array.isArray(drafts)) throw Error('invalid_billing_drafts');
  for (const draft of drafts) {
    const { uniqueId, patch, before } = draft ?? {};
    if (!ids.delete(uniqueId) || !patch || !Object.keys(patch).length || validateFields(patch, true)) throw Error('invalid_billing_draft');
    const current = billingSnapshot(uniqueId);
    if (!before || Object.keys(current).some(key => before[key] !== current[key])) throw Error('stale_billing_draft');
  }
  for (const { uniqueId, patch } of drafts) {
    const source = patch.pricingMode === 'manual' ? 'manual' :
      patch.providerKind === 'deepseek' || patch.providerKind === 'xiaomi' ? 'preset' :
      patch.openrouterProviderSlug ? 'openrouter_endpoint' : 'openrouter_auto';
    setModelProvider(uniqueId, {
      ...patch, ...(patch.pricingMode && { pricingSource: source }),
    }, { deferRefresh: true });
  }
}
