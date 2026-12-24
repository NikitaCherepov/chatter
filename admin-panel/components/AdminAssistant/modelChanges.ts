import type { BillingDraft, ManualModelConfig, ProviderModelConfig, Settings } from '../../lib/types';

type ModelGroup = keyof typeof groups;

export type AssistantChange = {
  group: ModelGroup;
  id: string;
  action: 'pause' | 'resume' | 'copy' | 'move' | 'set_key' | 'create' | 'update';
  fields?: Partial<Pick<ProviderModelConfig, 'model' | 'name' | 'uniqueId' | 'baseUrl' | 'description' |
    'supportsVision' | 'supportsTools' | 'accessMode' | 'allowedUserIds' | 'paused' | 'apiKeyId'>>;
  endpointId?: string;
  endpointGroup?: ModelGroup;
  billing?: BillingDraft;
  to?: ModelGroup;
  position?: number;
  apiKeyId?: number;
};

export type AssistantKey = { id: number; name: string };
type ModelCard = ProviderModelConfig & Partial<ManualModelConfig>;
type PreviewEntry = {
  group: ModelGroup;
  id: string;
  model: string;
  name: string;
  host: string;
  provider?: string;
  action: AssistantChange['action'];
  to?: ModelGroup;
  position?: number;
  keyName?: string;
  cardPosition?: number;
  replacedModel?: string;
  billingId?: string;
  sharedGroups?: ModelGroup[];
  details?: { field: string; before?: string; after: string }[];
};

const groups = {
  pro: 'proModels',
  lite: 'liteModels',
  manual: 'manualModels',
  vision: 'visionModel',
} as const;

function modelGroups(settings: Settings): Record<ModelGroup, ModelCard[]> {
  return {
    pro: settings.proModels,
    lite: settings.liteModels,
    manual: settings.manualModels,
    vision: [settings.visionModel],
  };
}

function modelHost(baseUrl: string) {
  try {
    const url = new URL(baseUrl);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.hostname;
  } catch {
    // The form can contain a partially typed address.
  }
  return '';
}

function modelLabel(model: ModelCard) {
  return { name: model.name?.trim() || model.model, model: model.model, host: modelHost(model.baseUrl) };
}

function modelProvider(model: ModelCard, providers?: Record<string, string>) {
  if (model.uniqueId && providers && Object.hasOwn(providers, model.uniqueId)) return providers[model.uniqueId];
}

export function assistantCards(settings: Settings, providers?: Record<string, string>) {
  const pending = new Map(settings.billingDrafts?.map(d => [d.uniqueId, d.patch]));
  const endpoints = new Map<string, number>();
  function endpoint(url: string) {
    if (!endpoints.has(url)) endpoints.set(url, endpoints.size + 1);
    return endpoints.get(url);
  }
  return (Object.entries(modelGroups(settings)) as [ModelGroup, ModelCard[]][]).flatMap(
    ([group, models]) => models.filter((model) => group !== 'vision' || model.model.trim()).map((model) => ({
      group,
      id: model.id,
      ...modelLabel(model),
      uniqueId: model.uniqueId,
      endpoint: endpoint(model.baseUrl),
      description: model.description,
      accessMode: model.accessMode ?? (model.adminOnly ? 'admins' : 'all'),
      allowedUserIds: model.allowedUserIds,
      supportsVision: Boolean(model.supportsVision),
      supportsTools: model.supportsTools !== false,
      pending: pending.get(model.uniqueId ?? ''),
      provider: modelProvider(model, providers),
      apiKeyId: model.apiKeyId ?? null,
      paused: Boolean(model.paused),
      auth: model.auth === 'chatgpt' ? 'chatgpt' : 'api_key',
    })),
  );
}

export function planModelChanges(
  settings: Settings,
  changes: AssistantChange[],
  keys: AssistantKey[],
  newId?: () => string,
  providers?: Record<string, string>,
) {
  const original = modelGroups(settings);
  const cards = { ...original };
  const updates: Partial<Settings> = {};
  const entries = new Map<string, PreviewEntry>();
  const checks: unknown[] = [settings.billingDrafts];
  const drafts = new Map(settings.billingDrafts?.map(d => [d.uniqueId, d]));
  const display = (value: unknown) => Array.isArray(value) ? value.join(', ') : String(value ?? '—');

  function update(group: ModelGroup, models: ModelCard[]) {
    cards[group] = models;
    if (group === 'vision') updates.visionModel = models[0];
    else if (group === 'manual') updates.manualModels = models as ManualModelConfig[];
    else updates[groups[group]] = models;
  }

  function record(group: ModelGroup, model: ModelCard, change: Partial<PreviewEntry> & { action: AssistantChange['action'] }) {
    const field = change.action === 'pause' || change.action === 'resume' ? 'paused' : change.action;
    const key = JSON.stringify([group, model.id, field, change.to]);
    const prior = entries.get(key);
    if (prior?.details && change.details) {
      const byField = new Map(prior.details.map(detail => [detail.field, detail]));
      for (const detail of change.details) {
        const first = byField.get(detail.field);
        byField.set(detail.field, first ? { ...detail, before: first.before } : detail);
      }
      change.details = [...byField.values()].filter(d => d.before !== d.after);
      change.billingId ??= prior.billingId;
    }
    entries.set(key, {
      ...modelLabel(model), provider: modelProvider(model, providers), group, id: model.id, ...change,
    });
  }

  for (const [step, change] of changes.entries()) {
    if (!change || !Object.hasOwn(groups, change.group)) return null;
    const { group, action } = change;
    const models = cards[group];
    const index = models.findIndex((model) => model.id === change.id);
    const model = models[index];
    if (action !== 'create') {
      if (!model || (!model.model.trim() && action !== 'update')) return null;
      checks.push([group, model.id, model.uniqueId, model.baseUrl, model.auth]);
    }

    switch (action) {
      case 'pause':
      case 'resume': {
        const paused = action === 'pause';
        checks.push(Boolean(model.paused));
        if (Boolean(model.paused) === paused) break;
        update(group, models.map((card, i) => i === index ? { ...card, paused } : card));
        record(group, model, { action });
        break;
      }
      case 'create':
      case 'update':
      case 'copy': {
        const to = action === 'update' ? group : change.to;
        if (!to || !Object.hasOwn(groups, to) || (action === 'copy' && to === group)) return null;
        const target = cards[to];
        const fields = { ...change.fields };
        if (change.endpointGroup) {
          const endpoint = original[change.endpointGroup].find(c => c.id === change.endpointId);
          if (!endpoint || endpoint.auth === 'chatgpt') return null;
          fields.baseUrl = endpoint.baseUrl;
        }
        const billingId = change.billing?.uniqueId;
        const next: ModelCard = action === 'create'
          ? { id: newId?.() ?? `assistant-new-${step}`, baseUrl: '', model: '', apiKey: '', hasApiKey: false, supportsTools: true, ...fields }
          : { ...model, ...fields };
        if (action === 'copy') next.id = newId?.() ?? `assistant-copy-${step}`;
        if (next.accessMode === 'selected' && !next.allowedUserIds?.length && fields.accessMode) return null;
        if (!next.model.trim() || !modelHost(next.baseUrl)) return null;
        if (fields.accessMode) next.adminOnly = fields.accessMode === 'admins';
        const key = keys.find(k => k.id === fields.apiKeyId);
        if (fields.apiKeyId !== undefined || action === 'create') {
          if (!key || next.auth === 'chatgpt' || (action === 'update' && model.apiKey?.trim())) return null;
          next.apiKey = '';
          next.hasApiKey = true;
        }
        const details: PreviewEntry['details'] = [];
        const before = action === 'create' ? undefined : model;
        checks.push(before, next.baseUrl, key?.name);
        for (const [field, value] of Object.entries(fields)) {
          const old = before?.[field as keyof ModelCard];
          if (before && JSON.stringify(old) === JSON.stringify(value)) continue;
          details.push({ field, before: before && (field === 'baseUrl' ? modelHost(before.baseUrl) : display(old)),
            after: field === 'apiKeyId' ? `${key?.name} (#${value})` : field === 'baseUrl' && change.endpointId ? modelHost(next.baseUrl) : display(value) });
        }
        if (change.billing) {
          const { uniqueId, patch, before: saved } = change.billing;
          if (!uniqueId || uniqueId !== next.uniqueId) return null;
          const previous = drafts.get(uniqueId);
          if (previous && JSON.stringify(previous.before) !== JSON.stringify(saved)) return null;
          const existing = { ...saved, ...previous?.patch };
          for (const [field, value] of Object.entries(patch)) {
            const old = existing[field as keyof typeof existing];
            if (old !== value) details.push({ field, before: display(old), after: display(value) });
          }
          if (Object.entries(patch).some(([field, value]) => existing[field as keyof typeof existing] !== value)) {
            drafts.set(uniqueId, { uniqueId, before: saved, patch: { ...previous?.patch, ...patch } });
            updates.billingDrafts = [...drafts.values()];
          }
        }
        if (action === 'update') {
          if (!details.length) break;
          update(to, target.map(m => m === model ? next : m));
          record(to, next, { action, billingId, details });
          break;
        }
        const position = change.position ?? (to === 'vision' ? 1 : target.length + 1);
        if (to === 'vision' && (position !== 1 || target[0].id !== original.vision[0].id)) return null;
        if (!Number.isInteger(position) || position < 1 || position > target.length + 1 || target.length >= 200) return null;
        if (to !== 'vision' && target.some(c => c.model === next.model && c.baseUrl === next.baseUrl && c.auth === next.auth)) return null;
        checks.push(to === 'vision' ? target[0] : target.map(c => c.id));
        if (to === 'manual') {
          next.name ||= next.model;
          next.description ??= '';
          next.uniqueId ||= next.id;
          next.supportsVision ??= false;
          next.supportsTools ??= true;
          next.adminOnly ??= next.accessMode === 'admins';
        }
        update(to, to === 'vision' ? [next] : [...target.slice(0, position - 1), next, ...target.slice(position - 1)]);
        record(to, next, { action, to, billingId, details, replacedModel: to === 'vision' ? target[0].model : undefined });
        break;
      }
      case 'move': {
        const position = change.position;
        if (change.to && change.to !== group) return null;
        if (position === undefined || !Number.isInteger(position) || position < 1 || position > models.length) return null;
        checks.push(models.map((card) => card.id));
        if (index + 1 === position) break;
        const reordered = [...models];
        reordered.splice(index, 1);
        reordered.splice(position - 1, 0, model);
        update(group, reordered);
        record(group, model, { action, position });
        break;
      }
      case 'set_key': {
        const key = keys.find(({ id }) => id === change.apiKeyId);
        if (!key || model.auth === 'chatgpt') return null;
        // Cards sharing a pricing ID must use the same credentials when saved.
        for (const peerGroup of Object.keys(groups) as ModelGroup[]) {
          const peers = cards[peerGroup];
          const linked = peers.filter((peer) => peer === model || (model.uniqueId && peer.uniqueId === model.uniqueId));
          if (linked.some((peer) => peer.auth === 'chatgpt')) return null;
          checks.push(linked.map((peer) => [peerGroup, peer.id, peer.apiKeyId, peer.apiKey]));
          if (linked.length === 0) continue;
          update(peerGroup, peers.map((peer) => {
            if (!linked.includes(peer) || (peer.apiKeyId === key.id && !peer.apiKey)) return peer;
            record(peerGroup, peer, { action, keyName: `${key.name} (#${key.id})` });
            return { ...peer, apiKey: '', apiKeyId: key.id, hasApiKey: true };
          }));
        }
        break;
      }
      default:
        return null;
    }
  }

  const identities = new Map<string, ModelCard>();
  for (const models of Object.values(cards)) {
    const seen = new Set<string>();
    for (const card of models) {
      if (!card.uniqueId || !card.model) continue;
      const linked = identities.get(card.uniqueId);
      if (seen.has(card.uniqueId) || (linked && (linked.model !== card.model ||
        linked.baseUrl !== card.baseUrl || linked.apiKeyId !== card.apiKeyId))) return null;
      identities.set(card.uniqueId, card);
      seen.add(card.uniqueId);
    }
  }
  if ([...drafts.keys()].some(id => !identities.has(id))) return null;
  const items = [...entries.values()].flatMap((item) => {
    const models = cards[item.group];
    const originalModels = original[item.group];
    const index = models.findIndex((model) => model.id === item.id);
    const beforeIndex = originalModels.findIndex((model) => model.id === item.id);
    const before = originalModels[beforeIndex];
    const after = models[index];
    if (!after || (item.action === 'update' && !item.details?.length)) return []; // A later Vision replacement supersedes edits to the old card.
    if (item.action === 'move' && originalModels[index]?.id === item.id) return [];
    if ((item.action === 'pause' || item.action === 'resume') && Boolean(before?.paused) === Boolean(after.paused)) return [];
    if (item.action === 'set_key' && before?.apiKeyId === after.apiKeyId && before?.apiKey === after.apiKey) return [];
    const entry = { ...item, cardPosition: beforeIndex >= 0 ? beforeIndex + 1 : index + 1 };
    if (item.billingId) {
      entry.sharedGroups = (Object.keys(groups) as ModelGroup[]).filter(g =>
        cards[g].some(c => c.model && c.uniqueId === item.billingId));
    }
    if (item.action === 'create' || item.action === 'copy' || item.action === 'move') entry.position = index + 1;
    return [entry];
  });
  const count = new Set(items.map(({ group, id }) => JSON.stringify([group, id]))).size;
  return count ? { updates, items, count, signature: JSON.stringify([items, checks]) } : null;
}
