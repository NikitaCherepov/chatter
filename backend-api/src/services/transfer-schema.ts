import Ajv from 'ajv';

// One definition for the wire format and the rows consumed by the importer.
const text = { type: 'string' } as const;
const integer = { type: 'integer', minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER } as const;
const id = { ...integer, minimum: 1 } as const;
const index = { ...integer, minimum: 0 } as const;
const flag = { enum: [0, 1] } as const;
const optionalText = { ...text, nullable: true } as const;
const optionalInt = { ...integer, nullable: true } as const;
const dates = { created_at: optionalText, updated_at: optionalText };
const message = {
  content: text,
  reasoning_content: optionalText,
  images: optionalText,
  attachments: optionalText,
  prompt_id: optionalInt,
  prompt_name: optionalText,
  model_name: optionalText,
  provider_name: optionalText,
  agent_id: optionalInt,
  token_count: { ...index, nullable: true },
  reasoning_tokens: { ...index, nullable: true },
  created_at: optionalText,
} as const;

const tables = {
  folders: { id, name: text, sort_order: integer, ...dates },
  chats: { id, title: text, folder_id: optionalInt, ...dates, bot_hidden: flag, default_prompt_id: optionalInt },
  agents: {
    id,
    chat_id: id,
    source_prompt_id: optionalInt,
    name: text,
    prompt_content: text,
    sort_order: integer,
    is_active: flag,
    ...dates,
    deleted_at: optionalText,
  },
  messages: {
    id,
    chat_id: id,
    role: { enum: ['user', 'assistant'] },
    timeline_index: optionalInt,
    active_variant_index: index,
    user_local_time: optionalText,
    questionnaire_response: optionalText,
    ...message,
  },
  variants: { message_id: id, variant_index: index, ...message },
  intuition: { chat_id: id, settings_json: text },
  files: { url: text, size: id, expiresAt: optionalInt },
  spaces: { id, name: text, kind: { enum: ['general', 'chat'] }, chat_id: optionalInt, is_default: flag },
  memories: {
    id: text,
    memory_space_id: id,
    text: { ...text, pattern: '\\S' },
    source: { ...text, maxLength: 240 },
    created_at: integer,
    origin_message_cursor: optionalInt,
  },
  settings: {
    chat_id: id,
    persona_override_id: optionalInt,
    memory_mode: { enum: ['off', 'general', 'chat', 'both'] },
    write_target: { enum: ['general', 'chat'] },
    use_core_memory: flag,
    allow_core_memory_update: flag,
    message_search_scope: { enum: ['all', 'current'] },
    roleplay_mode: flag,
    automatic_memory_mode: { enum: ['automatic', 'enabled', 'disabled'] },
    memory_result_limit: optionalInt,
    user_instructions: text,
    user_instructions_mode: { enum: ['both', 'persona', 'chat', 'off'] },
  },
  personas: {
    id,
    name: text,
    description: text,
    core_memory: text,
    image_url: optionalText,
    allow_core_memory_update: flag,
    user_instructions: text,
    is_default: flag,
  },
  prompts: { id, name: text, description: text, content: text, image_url: optionalText },
  cards: {
    prompt_id: id,
    source_format: text,
    spec: text,
    spec_version: optionalText,
    first_message: text,
    alternate_greetings_json: text,
    group_only_greetings_json: text,
    raw_json: text,
  },
} as const;

type Value<S> =
  | (S extends { enum: readonly (infer T)[] } ? T : S extends { type: 'integer' } ? number : string)
  | (S extends { nullable: true } ? null : never);
type Tables = typeof tables;
export type ArchiveRows = { [K in keyof Tables]: { [F in keyof Tables[K]]: Value<Tables[K][F]> }[] };
export type ArchiveData = ArchiveRows & { format: 'chatter'; version: 1; ids: Record<string, string> };
export type ChatRows = Pick<ArchiveRows, 'chats' | 'messages' | 'variants' | 'agents' | 'folders' | 'intuition'>;
export type MediaRow = ArchiveRows['messages'][number] | ArchiveRows['variants'][number];

const validate = new Ajv().compile<ArchiveData>({
  type: 'object',
  required: ['format', 'version', 'ids', ...Object.keys(tables)],
  properties: {
    format: { const: 'chatter' },
    version: { const: 1 },
    ids: { type: 'object', additionalProperties: { type: 'string' } },
    ...Object.fromEntries(
      Object.entries(tables).map(([name, properties]) => [
        name,
        {
          type: 'array',
          items: { type: 'object', required: Object.keys(properties), properties },
        },
      ]),
    ),
  },
});

export function parseManifest(input: Buffer): ArchiveData {
  const data: unknown = JSON.parse(input.toString('utf8'));
  if (!validate(data)) throw Error('transfer_invalid');
  const chats = new Set(data.chats.map((c) => c.id));
  const spaces = new Set(data.spaces.map((s) => s.id));
  const messages = new Set(data.messages.map((m) => m.id));
  const prompts = new Set(data.prompts.map((p) => p.id));
  if (
    data.messages.some((m) => !chats.has(m.chat_id)) ||
    data.variants.some((v) => !messages.has(v.message_id)) ||
    data.memories.some((m) => !spaces.has(m.memory_space_id)) ||
    data.cards.some((c) => !prompts.has(c.prompt_id)) ||
    data.spaces.some((s) =>
      s.kind === 'general' ? s.chat_id !== null : !s.chat_id || !chats.has(s.chat_id) || s.is_default,
    ) ||
    [data.agents, data.intuition, data.settings].some((rows) => rows.some((r) => !chats.has(r.chat_id)))
  )
    throw Error('transfer_invalid');
  for (const row of data.intuition) JSON.parse(row.settings_json);
  for (const row of data.messages) {
    if (row.questionnaire_response && !JSON.parse(row.questionnaire_response)?.source_message_id)
      throw Error('transfer_invalid');
  }
  for (const card of data.cards) {
    if (
      !Array.isArray(JSON.parse(card.alternate_greetings_json)) ||
      !Array.isArray(JSON.parse(card.group_only_greetings_json))
    )
      throw Error('transfer_invalid');
    JSON.parse(card.raw_json);
  }
  return data;
}
