import { db } from '../db.js';
import { adminAssistantModels, adminAssistantModel } from './ai.js';
import { withChatGptActor } from './chatgpt-connections.js';
import { withModelActor } from './model-access.js';
import { getOverrideMap } from './token-quota.js';
import { runSubagent } from './subagents/runner.js';
import { consultation, check, tool, type AssistantRequest } from './settings-assistant.js';

const groups = ['manual', 'pro', 'lite', 'vision', 'vision-lite'] as const;
type Group = typeof groups[number];
type Card = {
  group: Group; id: string; name: string; model: string; host: string; provider?: string;
  paused: boolean; apiKeyId: number | null; auth: 'api_key' | 'chatgpt';
};
type Change = Pick<Card, 'group' | 'id'> & {
  action: 'pause' | 'resume' | 'move' | 'copy' | 'set_key';
  to?: Group; position?: number; apiKeyId?: number;
};

function keyNames() {
  return db.prepare('SELECT id, name FROM api_keys ORDER BY id').all() as {id: number; name: string}[];
}

export function adminAssistantCatalog() {
  const providers = Object.fromEntries([...getOverrideMap()].filter(([, m]) => m.openrouter_provider_slug)
    .map(([id, m]) => [id, m.openrouter_provider_slug]));
  return { models: [{ id: 'auto', name: 'Auto' }, ...adminAssistantModels()], keys: keyNames(), providers };
}

// Only send display metadata to the model. The actual draft and all credentials stay in the form.
function describeCards(cards: Card[]) {
  check(Array.isArray(cards) && cards.length <= 1000);
  const positions = new Map<Group, number>();
  const label = (value: unknown) => typeof value === 'string' ? value.slice(0, 300) : '';
  return cards.map((card, index) => {
    check(groups.includes(card?.group) && typeof card.id === 'string' && card.id && card.id.length <= 200);
    const position = (positions.get(card.group) ?? 0) + 1;
    positions.set(card.group, position);
    return {
      ref: index + 1, group: card.group, position, model: label(card.model), name: label(card.name),
      host: typeof card.host === 'string' && /^[a-z0-9.:[\]-]+$/i.test(card.host) ? card.host : '',
      provider: label(card.provider), paused: card.paused === true,
      auth: card.auth === 'chatgpt' ? 'chatgpt' : 'api_key',
      apiKeyId: Number.isSafeInteger(card.apiKeyId) ? card.apiKeyId : null,
    };
  });
}

export async function adminConsultation(body: AssistantRequest & { modelId: string; cards: Card[] },
  signal: AbortSignal, keyUsage: (id: number) => string[]) {
  const chat = consultation(body, true, true);
  const cards = describeCards(body.cards);
  const keys = keyNames();
  const manualModel = adminAssistantModel(body.modelId);
  if (!manualModel && body.modelId !== 'auto') throw new Error('assistant_model_unavailable');

  const changes: Change[] = [];
  const number = { type: 'integer', minimum: 1 };
  const actions = ['pause', 'resume', 'move', 'copy', 'set_key'];
  const tools = [
    ...chat.tools,
    tool('list_models', 'Read ordered cards in the current unsaved form. Use ref to identify a card, host for the API service and provider for its upstream.', {}, [], () => cards),
    tool('list_api_keys', 'List existing key IDs and names. Pass an ID to see saved usage in models and services. Never ask for a key value.',
      { apiKeyId: number }, [], ({ apiKeyId }) => {
        if (apiKeyId === undefined) return keys;
        const key = keys.find(k => k.id === apiKeyId);
        return key ? { ...key, savedUsage: keyUsage(key.id), form: cards.filter(c => c.apiKeyId === key.id) } : { error: 'unknown_key' };
      }),
    tool('propose_model_changes', 'Stage a batch for review, never save. For pause/resume select ref or all cards matching one exact host or provider. For copy use a source ref, a different destination group (to) and optional 1-based position. vision has ONE slot: copying there replaces the current card. vision-lite is a separate list. For move use position within group. For set_key use an existing key ID.',
      { changes: { type: 'array', minItems: 1, maxItems: 100, items: {
        type: 'object', additionalProperties: false, required: ['action'], properties: {
          action: { type: 'string', enum: actions }, ref: number, host: { type: 'string' }, provider: { type: 'string' },
          to: { type: 'string', enum: groups }, position: number, apiKeyId: number,
        },
      } } }, ['changes'], args => {
        if (!Array.isArray(args.changes) || !args.changes.length || args.changes.length > 100) return { error: 'invalid_batch' };
        const batch: Change[] = [];
        for (const edit of args.changes) {
          if (!actions.includes(edit?.action)) return { error: 'invalid_action' };
          const toggle = edit.action === 'pause' || edit.action === 'resume';
          const selector = edit.host !== undefined ? 'host' : 'provider';
          if ([edit.ref, edit.host, edit.provider].filter(v => v !== undefined).length !== 1) return { error: 'select_one_target' };
          const matches = edit.ref !== undefined ? cards.filter(c => c.ref === edit.ref)
            : toggle && typeof edit[selector] === 'string' ? cards.filter(c => c[selector] && c[selector].toLowerCase() === edit[selector].toLowerCase()) : [];
          if (!matches.length) return { error: 'unknown_target', hint: 'Use list_models.' };
          for (const card of matches) {
            const change: Change = { id: body.cards[card.ref - 1].id, group: card.group, action: edit.action };
            if (toggle && card.paused === (edit.action === 'pause')) continue;
            if (edit.action === 'set_key') {
              if (card.auth !== 'api_key' || !keys.some(k => k.id === edit.apiKeyId)) return { error: 'invalid_key' };
              change.apiKeyId = edit.apiKeyId;
            }
            if (edit.action === 'copy') {
              if (!groups.includes(edit.to) || edit.to === card.group) return { error: 'invalid_copy' };
              if (edit.to === 'vision') {
                if (edit.position !== undefined && edit.position !== 1) return { error: 'invalid_position' };
                if ([...changes, ...batch].some(c => c.to === 'vision')) return { error: 'vision_already_replaced' };
              }
              change.to = edit.to;
            }
            if (edit.action === 'move' || (edit.action === 'copy' && edit.position !== undefined)) {
              if (!Number.isSafeInteger(edit.position) || edit.position < 1 || (edit.action === 'move' && card.group === 'vision')) return { error: 'invalid_position' };
              change.position = edit.position;
            }
            if (batch.length + changes.length >= 1000) return { error: 'too_many_changes' };
            batch.push(change);
          }
        }
        changes.push(...batch);
        return { proposed: batch.length, saved: false };
      }),
  ];
  const systemPrompt = chat.systemPrompt + `
You may inspect model form metadata and named API key references. These tools never expose credentials.
Call list_models before edits. Use list_api_keys before assigning a key. Confirm ambiguous choices with the admin. Only propose changes explicitly requested. Preserve unrelated cards and order. A pause lasts until manual resume, with no timer. A copy retains the billing identity and key. For vision, explain which model will be replaced. Copying a card does not give the model image support. Changing a key affects copies sharing that identity.
Use one batch where possible. Explain the proposal and that the admin must review it, insert it into Models and save. For navigation use open_setting.`;
  // A manager session is not a desktop account. No user chats, quota or shared user tools.
  const result = await withModelActor({ isAdmin: true }, () => withChatGptActor(true, () => runSubagent({
    agent: { name: 'admin_assistant', description: 'Chatter admin assistant', systemPrompt, systemPromptText: systemPrompt,
      tools, maxLoops: 8, maxTokens: 4096 },
    task: chat.input,
    ctx: { userId: 0, timezoneOffset: 0, isDesktop: false, signal, restrictSharedTools: true,
      manualModel, subagentMode: manualModel ? 'manual' : 'auto' },
  })));
  return { ...chat.result(result.answer), changes };
}
