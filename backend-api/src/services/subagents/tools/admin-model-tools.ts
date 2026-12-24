import { storageConfig } from '../../storage-quota.js';
import { check, tool } from '../../settings-assistant.js';
import { billingSnapshot, modelFields, splitModelFields, validateFields } from '../../model-draft.js';

const groups = ['manual', 'pro', 'lite', 'vision'] as const;
type Group = typeof groups[number];
export type AdminCard = {
  group: Group; id: string; name: string; model: string; host: string; provider?: string;
  uniqueId?: string; description?: string; supportsVision?: boolean; supportsTools?: boolean;
  accessMode?: string; allowedUserIds?: number[]; endpoint?: number; pending?: Record<string, unknown>;
  paused: boolean; apiKeyId: number | null; auth: 'api_key' | 'chatgpt';
};
type Change = Pick<AdminCard, 'group' | 'id'> & {
  action: 'pause' | 'resume' | 'move' | 'copy' | 'set_key' | 'create' | 'update';
  fields?: Record<string, any>; endpointId?: string; endpointGroup?: Group;
  billing?: { uniqueId: string; patch: object; before: object };
  to?: Group; position?: number; apiKeyId?: number;
};

// Only send display metadata to the model. The actual draft and all credentials stay in the form.
function describeCards(cards: AdminCard[]) {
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
      uniqueId: label(card.uniqueId), provider: card.pending && Object.hasOwn(card.pending, 'openrouterProviderSlug')
        ? label(card.pending.openrouterProviderSlug) : label(card.provider), paused: card.paused === true,
      auth: card.auth === 'chatgpt' ? 'chatgpt' : 'api_key',
      apiKeyId: Number.isSafeInteger(card.apiKeyId) ? card.apiKeyId : null,
    };
  });
}

export function adminModelTools(input: AdminCard[], keys: { id: number; name: string }[],
  keyUsage: (id: number) => string[], request: string) {
  const cards = describeCards(input);
  const changes: Change[] = [];
  const number = { type: 'integer', minimum: 1 };
  const actions = ['pause', 'resume', 'move', 'copy', 'set_key', 'create', 'update'];
  const tools = [
    tool('get_settings', 'Inspect a model (ref required) including unsaved edits, access, capabilities and billing, or read saved storage limits in MiB. No secrets.',
      { section: { type: 'string', enum: ['models', 'storage'] }, ref: number }, ['section'], ({ section, ref }) => {
        if (section === 'storage') return storageConfig();
        const card = cards.find(c => c.ref === ref);
        if (!card || section !== 'models') return { error: 'unknown_target' };
        const raw = input[ref - 1];
        const pending = raw.pending && !validateFields(raw.pending, true) ? raw.pending : {};
        return { ...card, description: String(raw.description ?? '').slice(0, 2000),
          supportsVision: !!raw.supportsVision, supportsTools: raw.supportsTools !== false,
          accessMode: raw.accessMode, allowedUserIds: raw.allowedUserIds,
          billing: { ...billingSnapshot(card.uniqueId), ...pending }, pending: Object.keys(pending),
          sharedWith: cards.filter(c => card.uniqueId && c.uniqueId === card.uniqueId && c !== card).map(c => c.ref) };
      }),
    tool('list_models', 'Read current form cards, including their billing IDs. Optional group or substring filter. ref stays stable across filters. host is the API service, provider is its upstream.',
      { group: { type: 'string', enum: groups }, query: { type: 'string' } }, [], ({ group, query }) => {
        const word = typeof query === 'string' ? query.trim().toLowerCase() : '';
        return cards.filter(c => (!group || c.group === group) &&
          (!word || [c.model, c.name, c.uniqueId, c.host, c.provider].some(v => v.toLowerCase().includes(word))));
      }),
    tool('list_api_keys', 'List existing key IDs and names. Pass an ID to see saved usage in models and services. Never ask for a key value.',
      { apiKeyId: number }, [], ({ apiKeyId }) => {
        if (apiKeyId === undefined) return keys;
        const key = keys.find(k => k.id === apiKeyId);
        return key ? { ...key, savedUsage: keyUsage(key.id), form: cards.filter(c => c.apiKeyId === key.id) } : { error: 'unknown_key' };
      }),
    tool('propose_model_changes', 'Stage one reviewed batch. create requires to, fields.model, fields.uniqueId, fields.apiKeyId and either endpointRef or fields.baseUrl from latest user input. update uses ref and fields. copy to another group optionally patches fields. copyIdFrom sets uniqueId from a ref. move within group by position. vision replaces one slot. set_key updates all linked keys. pause/resume accepts ref, host or provider. Prices USD per million. No save.',
      { changes: { type: 'array', minItems: 1, maxItems: 100, items: {
        type: 'object', additionalProperties: false, required: ['action'], properties: {
          action: { type: 'string', enum: actions }, ref: number, host: { type: 'string' }, provider: { type: 'string' },
          to: { type: 'string', enum: groups }, position: number, apiKeyId: number,
          copyIdFrom: number, endpointRef: number,
          fields: { type: 'object', additionalProperties: false, properties: modelFields },
        },
      } } }, ['changes'], args => {
        if (!Array.isArray(args.changes) || !args.changes.length || args.changes.length > 100) return { error: 'invalid_batch' };
        const batch: Change[] = [];
        for (const edit of args.changes) {
          if (!actions.includes(edit?.action)) return { error: 'invalid_action' };
          const create = edit.action === 'create';
          const insert = create || edit.action === 'copy';
          const toggle = edit.action === 'pause' || edit.action === 'resume';
          const allowed = ['action', ...(create ? [] : ['ref']), ...(toggle ? ['host', 'provider'] : []),
            ...(insert ? ['to'] : []), ...(insert || edit.action === 'move' ? ['position'] : []),
            ...(insert || edit.action === 'update' ? ['fields', 'copyIdFrom', 'endpointRef'] : []),
            ...(edit.action === 'set_key' ? ['apiKeyId'] : [])];
          const extra = Object.keys(edit).find(k => !allowed.includes(k));
          if (extra) return { error: 'unexpected_argument', field: extra, allowed };
          if ([edit.ref,edit.host,edit.provider].filter(v => v !== undefined).length !== (create ? 0 : 1))
            return { error: 'select_one_target' };
          const selector = edit.host !== undefined ? 'host' : 'provider';
          const matches = create ? [undefined] : cards.filter(c => edit.ref !== undefined ? c.ref === edit.ref :
            toggle && typeof edit[selector] === 'string' && c[selector] && c[selector].toLowerCase() === edit[selector].toLowerCase());
          if (!matches.length) return { error: 'unknown_target', hint: 'Use list_models.' };
          if (insert && (!groups.includes(edit.to) || matches[0]?.group === edit.to)) return { error: 'invalid_copy' };
          if (insert && edit.to === 'vision' && [...changes,...batch].some(c => c.to === 'vision')) return { error: 'vision_already_replaced' };
          for (const card of matches) {
            const change: Change = { id: card ? input[card.ref - 1].id : '', group: card?.group ?? edit.to, action: edit.action };
            if (toggle && card.paused === (edit.action === 'pause')) continue;
            if (insert) change.to = edit.to;
            if (edit.action === 'move' || (insert && edit.position !== undefined)) {
              if (!Number.isSafeInteger(edit.position) || edit.position < 1 || (edit.action === 'move' && card.group === 'vision') ||
                  (edit.to === 'vision' && edit.position !== 1)) return { error: 'invalid_position' };
              change.position = edit.position;
            }
            if (edit.action === 'set_key') {
              if (card.auth !== 'api_key' || !keys.some(k => k.id === edit.apiKeyId)) return { error: 'invalid_key' };
              change.apiKeyId = edit.apiKeyId;
            }
            if (insert || edit.action === 'update') {
              const error = validateFields(edit.fields ?? {});
              if (error) return { error };
              const fields = { ...edit.fields };
              if (edit.copyIdFrom !== undefined) {
                const source = cards.find(c => c.ref === edit.copyIdFrom);
                if (!source?.uniqueId || fields.uniqueId) return { error: 'invalid_id_source' };
                fields.uniqueId = source.uniqueId;
              }
              if (edit.endpointRef !== undefined) {
                const source = cards.find(c => c.ref === edit.endpointRef);
                if (!source?.host || source.auth !== 'api_key' || fields.baseUrl) return { error: 'invalid_endpoint_source' };
                change.endpointId = input[source.ref - 1].id;
                change.endpointGroup = source.group;
              }
              if (fields.baseUrl && !request.split(/[\s"'<>`]+/).some(word => word.replace(/[),.;]+$/, '') === fields.baseUrl))
                return { error: 'use_endpointRef_or_exact_user_url' };
              if (!insert && !change.endpointId && !Object.keys(fields).length) return { error: 'empty_update' };
              if (card?.auth === 'chatgpt' && (fields.baseUrl || change.endpointId || fields.apiKeyId)) return { error: 'chatgpt_connection_managed_separately' };
              if (create && (!fields.model || !fields.uniqueId || !fields.apiKeyId || !(fields.baseUrl || change.endpointId)))
                return { error: 'missing_model_id_endpoint_or_key' };
              if (fields.apiKeyId && !keys.some(k => k.id === fields.apiKeyId)) return { error: 'invalid_key' };
              const original = card && input[card.ref - 1];
              if (fields.accessMode === 'selected' && !(fields.allowedUserIds ?? original?.allowedUserIds)?.length)
                return { error: 'missing_allowed_users' };
              if (['inputPricePerMillion','outputPricePerMillion','cacheReadPricePerMillion'].some(k => k in fields))
                fields.pricingMode ??= 'manual';
              const id = fields.uniqueId || card?.uniqueId;
              if (id && (insert || fields.uniqueId)) {
                const group = insert ? edit.to : card.group;
                const endpoint = edit.endpointRef ? input[edit.endpointRef - 1].endpoint : original?.endpoint;
                for (const other of cards.filter(c => c.uniqueId === id && (insert || c !== card))) {
                  if (other.group === group) {
                    if (group === 'vision') continue;
                    return { error: 'duplicate_id_in_group', conflictingRef: other.ref };
                  }
                  if (other.model !== (fields.model ?? card?.model) || other.apiKeyId !== (fields.apiKeyId ?? card?.apiKeyId) ||
                      (!fields.baseUrl && endpoint && endpoint !== input[other.ref - 1].endpoint))
                    return { error: 'model_id_conflict', conflictingRef: other.ref, hint: 'Use a distinct uniqueId or match model, endpoint and key.' };
                }
              }
              const { card: values, billing } = splitModelFields(fields);
              change.fields = values;
              if (Object.keys(billing).length) {
                if (!id) return { error: 'missing_unique_id' };
                for (const prior of [...changes, ...batch]) {
                  if (prior.billing?.uniqueId !== id) continue;
                  const patch = prior.billing.patch;
                  const conflict = Object.keys(billing).find(k => Object.hasOwn(patch, k) && patch[k] !== billing[k]);
                  if (conflict) return { error: 'conflicting_shared_billing', uniqueId: id, field: conflict };
                }
                change.billing = { uniqueId: id, patch: billing, before: billingSnapshot(id) };
              }
            }
            if (batch.length + changes.length >= 1000) return { error: 'too_many_changes' };
            batch.push(change);
          }
        }
        changes.push(...batch);
        return { proposed: batch.length, saved: false };
      }),
  ];
  return { tools, changes };
}
