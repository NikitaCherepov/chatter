import type { ProviderModelConfig } from '../../../../admin-panel/lib/types';

// publicModelSettings always supplies both IDs, including on legacy cards.
export type LocalModelCard = ProviderModelConfig & { uniqueId: string; apiKeyId: number | null };
export type LocalModelSettings = {
  proModels: LocalModelCard[];
  liteModels: LocalModelCard[];
  manualModels: LocalModelCard[];
  visionModel: LocalModelCard;
};
const roles = ['manual', 'pro', 'lite', 'vision'] as const;
type Role = typeof roles[number];
export type LocalModel = Partial<Record<Role, LocalModelCard>> & {
  key: string;
  card: LocalModelCard;
  manualOnly: boolean;
  paused: boolean;
};
export type LocalConnection = {
  key: string;
  baseUrl: string;
  apiKeyId: number | null;
  chatGptConnectionId: number | null;
  manualOnly: boolean;
  models: LocalModel[];
};

const emptyVision = (): LocalModelCard => ({
  id: 'vision', uniqueId: 'vision', baseUrl: '', model: '', apiKeyId: null, apiKey: '', hasApiKey: false,
});
const connectionKey = (card: LocalModelCard) =>
  JSON.stringify([card.baseUrl.replace(/\/+$/, ''), card.apiKeyId, card.chatGptConnectionId ?? null]);

// The setup wizard generates an independent role-UUID per assignment. Other
// cards can deliberately share a provider and model but have distinct pricing IDs.
const wizardCard = (card: LocalModelCard) => card.id === card.uniqueId
  && /^(pro|lite|manual|vision)-[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(card.id);

export function groupLocalModels(settings: LocalModelSettings, accounts: { id: number; shared?: boolean; canAssignAuto?: boolean }[] = []): LocalConnection[] {
  const connections = new Map<string, LocalConnection>();
  const cards = { manual: settings.manualModels, pro: settings.proModels, lite: settings.liteModels, vision: [settings.visionModel] };
  for (const role of roles) for (const card of cards[role]) {
    if (!card.model) continue;
    const key = connectionKey(card);
    let connection = connections.get(key);
    if (!connection) {
      const { baseUrl, apiKeyId, chatGptConnectionId = null } = card;
      const manualOnly = card.auth === 'chatgpt' && !accounts.some(account =>
        account.id === chatGptConnectionId && (account.canAssignAuto ?? account.shared));
      connection = { key, baseUrl, apiKeyId, chatGptConnectionId, manualOnly, models: [] };
      connections.set(key, connection);
    }
    let model = connection.models.find(item => item.card.uniqueId === card.uniqueId);
    if (!model) {
      model = { key: JSON.stringify([key, card.uniqueId]), card, manualOnly: connection.manualOnly, paused: false };
      connection.models.push(model);
    }
    model[role] = card;
    model.paused ||= !!card.paused;
  }
  // Resolve explicit shared IDs first so a wizard match cannot mask a second
  // card in the same role, even when the shared card is later in the chain.
  for (const connection of connections.values()) {
    const models: LocalModel[] = [];
    for (const item of connection.models) {
      const { card } = item;
      const match = wizardCard(card) && models.find(other => wizardCard(other.card)
        && other.card.model === card.model && other.card.name === card.name && other.card.proxyUrl === card.proxyUrl
        && !roles.some(role => item[role] && other[role]));
      if (!match) models.push(item);
      else {
        for (const role of roles) if (item[role]) match[role] = item[role];
        match.paused ||= item.paused;
      }
    }
    connection.models = models;
  }
  return [...connections.values()];
}

function mapCards(settings: LocalModelSettings, change: (card: LocalModelCard, role: Role) => LocalModelCard | null): LocalModelSettings {
  const list = (cards: LocalModelCard[], role: Role) => cards.flatMap(card => change(card, role) ?? []);
  return {
    proModels: list(settings.proModels, 'pro'),
    liteModels: list(settings.liteModels, 'lite'),
    manualModels: list(settings.manualModels, 'manual'),
    visionModel: change(settings.visionModel, 'vision') ?? emptyVision(),
  };
}

// Like native model imports, reuse the pricing ID across roles. A conflicting
// card ID can be left blank for the existing settings endpoint to generate.
const copyCard = (source: LocalModelCard, target: LocalModelCard[]) =>
  ({ ...source, id: target.some(card => card.id === source.id) ? '' : source.id });

type ModelEdit = Partial<Pick<LocalModelCard, 'name' | 'model' | 'supportsVision' | 'supportsTools' | 'paused'>>
  & { remove?: boolean; manual?: boolean };

export function editLocalModel(settings: LocalModelSettings, model: LocalModel, patch: ModelEdit): LocalModelSettings {
  const { remove, manual, ...fields } = patch;
  const hide = manual === false && (model.pro || model.lite || model.vision);
  const next = mapCards(settings, (card, role) => {
    if (model[role]?.id !== card.id) return card;
    if (remove || (role === 'manual' && hide)) return null;
    return { ...card, ...fields };
  });
  if (!remove && manual && !model.manual) {
    next.manualModels.push(copyCard({ ...model.card, ...fields }, next.manualModels));
  }
  return next;
}

export function editLocalConnection(settings: LocalModelSettings, connection: LocalConnection,
  patch: { baseUrl?: string; apiKey?: string; remove?: boolean }): LocalModelSettings {
  const apiKey = patch.apiKey?.trim();
  return mapCards(settings, card => {
    if (connectionKey(card) !== connection.key) return card;
    if (patch.remove) return null;
    if (card.auth === 'chatgpt') return card;
    return { ...card, baseUrl: patch.baseUrl ?? card.baseUrl, ...(apiKey && { apiKey, apiKeyId: null }) };
  });
}

export function assignLocalModel(settings: LocalModelSettings, role: Exclude<Role, 'manual'>, model: LocalModel | null): LocalModelSettings {
  if (!model) return role === 'vision' ? { ...settings, visionModel: emptyVision() } : settings;
  if (model.manualOnly || model.paused) return settings;
  if (role === 'vision') return { ...settings, visionModel: model.vision ?? { ...model.card, supportsVision: true } };
  const list = role === 'pro' ? 'proModels' : 'liteModels';
  const cards = settings[list];
  const first = model[role] ?? copyCard(model.card, cards);
  return { ...settings, [list]: [first, ...cards.filter(card => card.uniqueId !== first.uniqueId)] };
}
