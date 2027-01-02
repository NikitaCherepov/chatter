import type { ArchiveData, ArchiveRows } from './transfer-schema.js';
import { randomUUID } from 'node:crypto';
import { db } from '../db.js';
import {
  createPersona,
  ensureMemoryDefaults,
  updateChatMemorySettings,
  createMemoryRecord,
} from './memory-foundation.js';
import { attachMediaAsset, getMediaAssetByUrl } from './media-assets.js';
import { createUserPrompt } from './prompts.js';
import { importedImageUrl } from './transfer-files.js';
import { chunkText, createEmbeddings, memoryEmbeddingText } from './vector-memory.js';
import { getVectorMemoryRuntimeSettings, isVectorMemoryReady } from './vector-memory-settings.js';
import { deleteQdrantChunks, upsertQdrantVectors } from './qdrant-memory.js';
import { calculateChargedTokens, calculateEstimatedCostUsd, checkQuota } from './token-quota.js';
import { countTokens } from './tokenizer.js';
import { getPlanLimits } from './plan-limits.js';
import { getUserById } from './chats.js';
import type { TransferContext } from './user-transfer.js';

export function exportMemory(user: number, chatIds: Set<number>) {
  const rows = <K extends keyof ArchiveRows>(sql: string) => db.prepare(sql).all(user) as ArchiveRows[K];
  const spaces = rows<'spaces'>(`SELECT id, name, kind, chat_id, is_default FROM memory_spaces
    WHERE user_id=? AND archived_at IS NULL`).filter((s) => s.kind === 'general' || chatIds.has(s.chat_id ?? 0));
  const ids = new Set(spaces.map((s) => s.id));
  return {
    spaces,
    memories: rows<'memories'>(`SELECT id, memory_space_id, text, source, created_at, origin_message_cursor
      FROM memory_records WHERE user_id=? AND deleted_at IS NULL`).filter((m) => ids.has(m.memory_space_id)),
    settings: rows<'settings'>(`SELECT chat_id, persona_override_id, memory_mode, write_target, use_core_memory,
      allow_core_memory_update, message_search_scope, roleplay_mode, automatic_memory_mode, memory_result_limit,
      user_instructions, user_instructions_mode FROM chat_memory_settings WHERE user_id=?`).filter((s) =>
      chatIds.has(s.chat_id ?? 0),
    ),
    personas: rows<'personas'>(`SELECT id,name,description,core_memory,image_url,allow_core_memory_update,
      user_instructions,is_default FROM personas WHERE user_id=?`),
    prompts: rows<'prompts'>(`SELECT id,name,description,content,image_url FROM user_prompts WHERE user_id=?`),
    cards: rows<'cards'>(`SELECT prompt_id,source_format,spec,spec_version,first_message,alternate_greetings_json,
      group_only_greetings_json,raw_json FROM user_prompt_character_cards
      WHERE prompt_id IN (SELECT id FROM user_prompts WHERE user_id=?)`),
  };
}

export function importProfiles(user: number, data: ArchiveData, ctx: TransferContext) {
  function avatar(row: { image_url: string | null }, id: number, kind: 'persona' | 'user_prompt') {
    const url = importedImageUrl(user, row.image_url, ctx);
    if (!url) return;
    const asset = getMediaAssetByUrl(url);
    if (!asset || asset.user_id !== user) throw Error('transfer_invalid');
    attachMediaAsset({ assetId: asset.id, entityType: kind, entityId: id, slot: 'avatar' });
    db.prepare(
      'UPDATE ' + (kind === 'persona' ? 'personas' : 'user_prompts') + ' SET image_url=? WHERE id=? AND user_id=?',
    ).run(url, id, user);
  }
  for (const p of data.personas) {
    if (ctx.id('persona', p.id)) continue;
    const id = createPersona(
      user,
      p.name,
      p.description,
      p.core_memory,
      p.allow_core_memory_update === 1,
      p.user_instructions,
    ).id;
    avatar(p, id, 'persona');
    ctx.remember('persona', p.id, id);
  }
  const cards = new Map(data.cards.map((c) => [c.prompt_id, c]));
  for (const p of data.prompts) {
    if (ctx.id('prompt', p.id)) continue;
    const id = Number(createUserPrompt(user, p.name, p.description, p.content).lastInsertRowid);
    avatar(p, id, 'user_prompt');
    ctx.remember('prompt', p.id, id);
    const card = cards.get(p.id);
    if (card)
      db.prepare(
        `INSERT INTO user_prompt_character_cards
      (prompt_id,source_format,spec,spec_version,first_message,alternate_greetings_json,group_only_greetings_json,raw_json)
      VALUES (?,?,?,?,?,?,?,?)`,
      ).run(
        id,
        card.source_format,
        card.spec,
        card.spec_version,
        card.first_message,
        card.alternate_greetings_json,
        card.group_only_greetings_json,
        card.raw_json,
      );
  }
}

// Reserve only numeric keys before asynchronous Qdrant writes. No partial chats or
// memory records become visible, and concurrent SQLite inserts cannot reuse these keys.
function reserveSpaceIds(count: number) {
  if (!count) return 0;
  return db.transaction(() => {
    db.prepare(
      "INSERT INTO sqlite_sequence(name,seq) SELECT 'memory_spaces',0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name='memory_spaces')",
    ).run();
    const last = db
      .prepare("UPDATE sqlite_sequence SET seq=seq+? WHERE name='memory_spaces' RETURNING seq")
      .pluck()
      .get(count) as number;
    return last - count;
  })();
}

function embeddingInputs(m: { text: string; source: string }) {
  if (typeof m.text !== 'string' || !m.text.trim() || typeof m.source !== 'string' || m.source.length > 240)
    throw Error('transfer_invalid');
  return chunkText(m.text).map((text) => memoryEmbeddingText(m.source, text).replace(/\n/g, ' ').trim());
}

function checkEmbeddingQuota(
  user: number,
  settings: ReturnType<typeof getVectorMemoryRuntimeSettings>,
  estimate: () => number,
) {
  if (settings.provider === 'local') return;
  const account = getUserById(user);
  if (!account) throw Error('transfer_invalid');
  if (account.is_admin === 1) return;
  const quota = checkQuota(user, false, getPlanLimits(account.plan).billing_mode);
  if (!quota.ok) throw Error('transfer_token_quota');
  const tokens = estimate();
  const { charged, isFree } = calculateChargedTokens(tokens, settings.model);
  if (isFree) return;
  const required =
    quota.billingMode === 'tokens'
      ? charged
      : (calculateEstimatedCostUsd(tokens, 0, 0, settings.inputPricePerMillion, null, null).cost ?? 0);
  if (quota.used + required > quota.quota) throw Error('transfer_token_quota');
}

export async function preflightMemory(user: number, data: ArchiveData, ctx: TransferContext) {
  const records = data.memories.filter((m) => !ctx.known('memory', m.id));
  if (!records.length) return;
  if (!(await isVectorMemoryReady())) throw Error('transfer_memory_unavailable');
  checkEmbeddingQuota(user, getVectorMemoryRuntimeSettings(), () => {
    let tokens = 0;
    for (const record of records) for (const text of embeddingInputs(record)) tokens += countTokens(text);
    return tokens;
  });
}

export async function planMemory(user: number, data: ArchiveData, ctx: TransferContext, signal: AbortSignal) {
  const records = data.memories.filter((m) => !ctx.known('memory', m.id));
  const defaults = ensureMemoryDefaults(user);
  const settings = getVectorMemoryRuntimeSettings();
  const spaces = new Map<number, number>();
  const fresh = new Set<number>();
  const chatSpace = db
    .prepare("SELECT id FROM memory_spaces WHERE user_id=? AND kind='chat' AND chat_id=? AND archived_at IS NULL")
    .pluck();
  const chatBySpace = new Map<number, number>();
  for (const s of data.spaces) {
    const known = ctx.id('space', s.id);
    // Each side may have enabled chat memory independently after the first transfer.
    const chat = s.chat_id && ctx.id('chat', s.chat_id);
    const existing = chat ? (chatSpace.get(user, chat) as number | undefined) : undefined;
    if (chat && s.chat_id) chatBySpace.set(s.id, s.chat_id);
    if (known) {
      if (
        s.kind === 'chat'
          ? known !== existing
          : !db
              .prepare(
                "SELECT 1 FROM memory_spaces WHERE user_id=? AND id=? AND kind='general' AND archived_at IS NULL",
              )
              .get(user, known)
      )
        throw Error('transfer_invalid');
      spaces.set(s.id, known);
    } else if (existing) spaces.set(s.id, existing);
    else if (s.is_default === 1) spaces.set(s.id, defaults.space.id);
    else fresh.add(s.id);
  }
  let next = reserveSpaceIds(fresh.size);
  for (const id of fresh) spaces.set(id, ++next);
  const plans = records.map((m) => {
    const space = spaces.get(m.memory_space_id);
    if (!space) throw Error('transfer_invalid');
    const id = 'fact_' + randomUUID();
    const chunks = embeddingInputs(m).map((text, index) => ({
      id: id + '_chunk_' + index,
      index,
      text,
    }));
    return { m, space, id, chunks };
  });
  const written = new Map<number, string[]>();
  return {
    async index() {
      const inputs = plans.flatMap((p) => p.chunks.map((chunk) => ({ p, chunk })));
      for (let i = 0; i < inputs.length; i += 64) {
        signal.throwIfAborted();
        const batch = inputs.slice(i, i + 64);
        // Other requests can consume quota between preview and a later batch.
        const texts = batch.map(({ chunk }) => chunk.text);
        checkEmbeddingQuota(user, settings, () =>
          texts.reduce((sum: number, text: string) => sum + countTokens(text), 0),
        );
        const result = await createEmbeddings(
          texts,
          settings,
          { userId: user, route: 'memory:save', chatId: null },
          signal,
        );
        if (result.data.length !== batch.length) throw Error('embedding_count_mismatch');
        const groups = new Map<number, Parameters<typeof upsertQdrantVectors>[3]>();
        batch.forEach(({ p, chunk }, n) => {
          if (!groups.has(p.space)) groups.set(p.space, []);
          groups.get(p.space)!.push({
            id: chunk.id,
            values: result.data[n].embedding,
            metadata: {
              text: chunk.text,
              source: p.m.source,
              timestamp: p.m.created_at,
              chunk_index: chunk.index,
              total_chunks: p.chunks.length,
            },
          });
        });
        for (const [id, vectors] of groups) {
          if (!written.has(id)) written.set(id, []);
          written.get(id)!.push(...vectors.map((v) => v.id));
          await upsertQdrantVectors(user, { id }, settings.model, vectors, settings.activeCollection);
        }
      }
    },
    commit() {
      const now = Math.floor(Date.now() / 1000);
      for (const s of data.spaces) {
        const id = spaces.get(s.id)!;
        if (fresh.has(s.id)) {
          const chat = s.chat_id ? ctx.id('chat', s.chat_id) : null;
          if (
            s.kind === 'chat' &&
            !db.prepare('SELECT 1 FROM user_chats WHERE user_id=? AND id=? AND room_enabled=0').get(user, chat)
          )
            throw Error('transfer_invalid');
          db.prepare(
            `INSERT INTO memory_spaces(id,user_id,name,kind,chat_id,namespace_key,created_at,updated_at)
            VALUES(?,?,?,?,?,?,?,?)`,
          ).run(
            id,
            user,
            s.name,
            s.kind,
            chat,
            chat ? 'account-' + user + '-chat-' + chat : 'account-' + user + '-general-' + randomUUID(),
            now,
            now,
          );
        }
        ctx.remember('space', s.id, id);
      }
      const fallback = data.personas.find((p) => p.is_default === 1)?.id;
      for (const row of data.settings) {
        if (!ctx.created('chat', row.chat_id)) continue;
        const persona = ctx.id('persona', row.persona_override_id ?? fallback ?? 0);
        updateChatMemorySettings(user, ctx.id('chat', row.chat_id)!, {
          persona_override_id: persona ?? null,
          memory_mode: row.memory_mode,
          write_target: row.write_target,
          user_instructions: row.user_instructions,
          user_instructions_mode: row.user_instructions_mode,
          use_core_memory: row.use_core_memory,
          allow_core_memory_update: row.allow_core_memory_update,
          message_search_scope: row.message_search_scope,
          roleplay_mode: row.roleplay_mode,
          automatic_memory_mode: row.automatic_memory_mode,
          memory_result_limit: row.memory_result_limit,
        });
      }
      // Existing chats append imported messages; their timeline positions can differ on each side.
      const sourceMessages = new Map<string, number>();
      if (plans.length && chatBySpace.size) {
        for (const msg of data.messages) sourceMessages.set(msg.chat_id + ':' + msg.timeline_index, msg.id);
      }
      const timeline = db
        .prepare('SELECT timeline_index FROM chat_messages WHERE user_id=? AND chat_id=? AND id=?')
        .pluck();
      for (const { m, id, space, chunks } of plans) {
        const chat = chatBySpace.get(m.memory_space_id);
        let cursor = m.origin_message_cursor;
        if (chat && cursor !== null) {
          const message = sourceMessages.get(chat + ':' + cursor);
          if (message) {
            cursor = timeline.get(user, ctx.id('chat', chat), ctx.id('message', message)) as number;
            if (!Number.isSafeInteger(cursor)) throw Error('transfer_invalid');
          }
        }
        createMemoryRecord({
          id,
          userId: user,
          spaceId: space,
          text: m.text,
          source: m.source,
          createdAt: m.created_at,
          originMessageCursor: cursor,
          chunks,
        });
        ctx.remember('memory', m.id, id);
      }
    },
    async rollback() {
      for (const [id, ids] of written)
        await deleteQdrantChunks(user, id, ids, settings.activeCollection).catch(() =>
          console.warn('[transfer] index cleanup failed'),
        );
    },
  };
}
