import type { ManualModelConfig, ProviderModelConfig, Settings } from '../../lib/types';

type ModelGroup = keyof typeof groups;

export type AssistantChange = {
  group: ModelGroup;
  id: string;
  action: 'pause' | 'resume' | 'copy' | 'move' | 'set_key';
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
};

const groups = {
  pro: 'proModels',
  lite: 'liteModels',
  manual: 'manualModels',
  vision: 'visionModel',
  'vision-lite': 'visionLiteModels',
} as const;

function modelGroups(settings: Settings): Record<ModelGroup, ModelCard[]> {
  return {
    pro: settings.proModels,
    lite: settings.liteModels,
    manual: settings.manualModels,
    vision: [settings.visionModel],
    'vision-lite': settings.visionLiteModels ?? [],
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
  return (Object.entries(modelGroups(settings)) as [ModelGroup, ModelCard[]][]).flatMap(
    ([group, models]) => models.filter((model) => group !== 'vision' || model.model.trim()).map((model) => ({
      group,
      id: model.id,
      ...modelLabel(model),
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
  const checks: unknown[] = [];

  function update(group: ModelGroup, models: ModelCard[]) {
    cards[group] = models;
    if (group === 'vision') updates.visionModel = models[0];
    else if (group === 'manual') updates.manualModels = models as ManualModelConfig[];
    else updates[groups[group]] = models;
  }

  function record(group: ModelGroup, model: ModelCard, change: Partial<PreviewEntry> & { action: AssistantChange['action'] }) {
    const field = change.action === 'pause' || change.action === 'resume' ? 'paused' : change.action;
    entries.set(JSON.stringify([group, model.id, field, change.to]), {
      ...modelLabel(model), provider: modelProvider(model, providers), group, id: model.id, ...change,
    });
  }

  for (const [step, change] of changes.entries()) {
    if (!change || !Object.hasOwn(groups, change.group)) return null;
    const { group, action } = change;
    const models = cards[group];
    const index = models.findIndex((model) => model.id === change.id);
    const model = models[index];
    if (!model?.model.trim()) return null;
    checks.push([group, model.id, model.uniqueId, model.baseUrl, model.auth]);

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
      case 'copy': {
        const to = change.to;
        if (!to || !Object.hasOwn(groups, to) || to === group) return null;
        const target = cards[to];
        const position = change.position ?? (to === 'vision' ? 1 : target.length + 1);
        if (to === 'vision' && (position !== 1 || target[0].id !== original.vision[0].id)) return null;
        if (!Number.isInteger(position) || position < 1 || position > target.length + 1 || target.length >= 200) return null;
        if (target.some((card) =>
          (model.uniqueId && card.uniqueId === model.uniqueId) ||
          (card.model === model.model && card.baseUrl === model.baseUrl && card.auth === model.auth)
        )) return null;
        checks.push({ ...model, coefficient: undefined }, to === 'vision' ? target[0] : target.map((card) => card.id));
        const copy = { ...model, id: newId?.() ?? `assistant-copy-${step}` };
        if (to === 'vision') {
          update(to, [copy]);
          record(to, copy, { action, to, replacedModel: target[0].model });
          break;
        }
        if (to === 'manual') {
          copy.name ||= copy.model;
          copy.description ??= '';
          copy.uniqueId ||= copy.id;
          copy.supportsVision ??= false;
          copy.supportsTools ??= true;
          copy.adminOnly ??= copy.accessMode === 'admins';
        }
        update(to, [...target.slice(0, position - 1), copy, ...target.slice(position - 1)]);
        record(to, copy, { action, to });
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

  const items = [...entries.values()].flatMap((item) => {
    const models = cards[item.group];
    const originalModels = original[item.group];
    const index = models.findIndex((model) => model.id === item.id);
    const beforeIndex = originalModels.findIndex((model) => model.id === item.id);
    const before = originalModels[beforeIndex];
    const after = models[index];
    if (!after) return []; // A later Vision replacement supersedes edits to the old card.
    if (item.action === 'move' && originalModels[index]?.id === item.id) return [];
    if ((item.action === 'pause' || item.action === 'resume') && Boolean(before?.paused) === Boolean(after.paused)) return [];
    if (item.action === 'set_key' && before?.apiKeyId === after.apiKeyId && before?.apiKey === after.apiKey) return [];
    const entry = { ...item, cardPosition: beforeIndex >= 0 ? beforeIndex + 1 : index + 1 };
    if (item.action === 'copy' || item.action === 'move') entry.position = index + 1;
    return [entry];
  });
  const count = new Set(items.map(({ group, id }) => JSON.stringify([group, id]))).size;
  return count ? { updates, items, count, signature: JSON.stringify([items, checks]) } : null;
}
