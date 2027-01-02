import type { ArchiveData, ChatRows, MediaRow } from './transfer-schema.js';
import { db } from '../db.js';
import { ownsPersonalChat, resolveQuestionnaireSubmission } from './chats.js';
import { saveIntuitionSettings } from './intuition.js';
import { attachImageUrlsToEntity } from './media-assets.js';
import { parseUserPromptRowId, toUserPromptSelectedId } from './prompts.js';
import { importedMedia } from './transfer-files.js';
import type { TransferContext } from './user-transfer.js';

// Only persistent personal conversations. Membership, tool execution traces,
// provider billing and server-owned IDs are intentionally not portable.
const personal = "c.user_id = @user AND c.room_enabled = 0 AND c.retention = 'persistent'";
const messageFields = (alias = '') =>
  [
    'content',
    'reasoning_content',
    'images',
    'attachments',
    'prompt_id',
    'prompt_name',
    'model_name',
    'provider_name',
    'agent_id',
    'token_count',
    'reasoning_tokens',
    'created_at',
  ]
    .map((field) => (alias ? alias + '.' + field : field))
    .join(', ');

export function exportChats(userId: number): ChatRows {
  const rows = (sql: string) => db.prepare(sql).all({ user: userId });
  return {
    folders: rows(
      'SELECT id, name, sort_order, created_at, updated_at FROM chat_folders WHERE user_id = @user ORDER BY sort_order, id',
    ),
    chats: rows(`SELECT c.id, c.title, c.folder_id, c.created_at, c.updated_at, c.bot_hidden, c.default_prompt_id
      FROM user_chats c WHERE ${personal} ORDER BY c.id`),
    agents: rows(`SELECT a.id, a.chat_id, a.source_prompt_id, a.name, a.prompt_content, a.sort_order,
      a.is_active, a.created_at, a.updated_at, a.deleted_at FROM chat_agents a JOIN user_chats c ON c.id = a.chat_id
      WHERE ${personal} AND a.owner_user_id = @user`),
    messages: rows(`SELECT m.id, m.chat_id, m.role, m.timeline_index, m.active_variant_index,
      m.user_local_time, m.questionnaire_response, ${messageFields('m')}
      FROM chat_messages m JOIN user_chats c ON c.id = m.chat_id
      WHERE ${personal} AND m.user_id = @user ORDER BY m.id`),
    variants: rows(`SELECT v.message_id, v.variant_index, ${messageFields('v')}
      FROM chat_message_variants v JOIN chat_messages m ON m.id = v.message_id
      JOIN user_chats c ON c.id = m.chat_id WHERE ${personal} AND m.user_id = @user ORDER BY v.message_id, v.variant_index`),
    intuition: rows(`SELECT i.chat_id, i.settings_json FROM intuition_settings i JOIN user_chats c ON c.id = i.chat_id
      WHERE ${personal} AND i.user_id = @user`),
  } as ChatRows;
}

function index(id: number) {
  if (!Number.isSafeInteger(id) || id < 0) throw Error('invalid_transfer_chat');
  return id;
}

export function importChats(userId: number, data: ArchiveData, ctx: TransferContext) {
  const changed = new Map<number, number>();
  const folders = new Map<number, number>();
  const chats = new Map<number, number>();
  const created = new Set<number>();
  const prompt = (selected: number | null) => {
    const source = Number.isSafeInteger(selected) ? parseUserPromptRowId(selected) : null;
    const target = source && ctx.id('prompt', source);
    return target ? toUserPromptSelectedId(target) : null;
  };
  const addFolder = db.prepare(
    'INSERT INTO chat_folders (user_id,name,sort_order,created_at,updated_at) VALUES (?,?,?,?,?)',
  );
  for (const f of data.folders) {
    let id = ctx.id('folder', index(f.id));
    if (!id) {
      id = Number(addFolder.run(userId, f.name, f.sort_order, f.created_at, f.updated_at).lastInsertRowid);
      ctx.remember('folder', f.id, id);
    } else if (!db.prepare('SELECT 1 FROM chat_folders WHERE id=? AND user_id=?').get(id, userId)) continue;
    folders.set(f.id, id);
  }

  const addChat = db.prepare(`INSERT INTO user_chats
    (user_id,title,folder_id,created_at,updated_at,bot_hidden,default_prompt_id) VALUES (?,?,?,?,?,?,?)`);
  for (const c of data.chats) {
    let id = ctx.id('chat', index(c.id));
    if (!id) {
      id = Number(
        addChat.run(
          userId,
          c.title,
          folders.get(c.folder_id ?? 0) ?? null,
          c.created_at,
          c.updated_at,
          c.bot_hidden === 1 ? 1 : 0,
          prompt(c.default_prompt_id),
        ).lastInsertRowid,
      );
      ctx.remember('chat', c.id, id);
      created.add(id);
    } else if (!ownsPersonalChat(userId, id)) continue;
    chats.set(c.id, id);
  }

  const agents = new Map<number, { id: number; chat: number }>();
  const addAgent = db.prepare(`INSERT INTO chat_agents
    (chat_id,owner_user_id,source_prompt_id,name,prompt_content,sort_order,is_active,created_at,updated_at,deleted_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)`);
  for (const a of data.agents) {
    const chat = chats.get(a.chat_id);
    if (!chat) continue;
    let id = ctx.id('agent', index(a.id));
    if (!id) {
      id = Number(
        addAgent.run(
          chat,
          userId,
          prompt(a.source_prompt_id),
          a.name,
          a.prompt_content,
          a.sort_order,
          a.is_active,
          a.created_at,
          a.updated_at,
          a.deleted_at,
        ).lastInsertRowid,
      );
      ctx.remember('agent', a.id, id);
    } else if (
      !db.prepare('SELECT 1 FROM chat_agents WHERE id=? AND chat_id=? AND owner_user_id=?').get(id, chat, userId)
    )
      continue;
    agents.set(a.id, { id, chat });
  }
  for (const row of data.intuition) {
    const chat = chats.get(row.chat_id);
    if (chat && created.has(chat)) saveIntuitionSettings(userId, chat, JSON.parse(row.settings_json), 0);
  }

  const addMessage = db.prepare(`INSERT INTO chat_messages
    (user_id,chat_id,role,timeline_index,active_variant_index,user_local_time,${messageFields()})
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const addVariant = db.prepare(`INSERT INTO chat_message_variants
    (message_id,variant_index,${messageFields()}) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const existing = db.prepare('SELECT 1 FROM chat_messages WHERE id=? AND user_id=? AND chat_id=?');
  const messages = new Map<number, { id: number; chat: number; fresh: boolean }>();
  const fields = (row: MediaRow, chat: number) => {
    const agent = agents.get(row.agent_id ?? 0);
    const { content, images, attachments } = importedMedia(userId, row, ctx);
    const args = [
      content,
      row.reasoning_content,
      images,
      attachments,
      prompt(row.prompt_id),
      row.prompt_name,
      row.model_name,
      row.provider_name,
      agent?.chat === chat ? agent.id : null,
      index(row.token_count ?? 0),
      index(row.reasoning_tokens ?? 0),
      row.created_at,
    ];
    return { args, images };
  };
  const attach = (id: number, images: string | null) => {
    if (images)
      attachImageUrlsToEntity({
        userId,
        entityType: 'chat_message',
        entityId: id,
        urls: JSON.parse(images).map((image: { url: string }) => image.url),
      });
  };
  for (const m of data.messages) {
    const chat = chats.get(m.chat_id);
    if (!chat) continue;
    const known = ctx.id('message', index(m.id));
    if (known) {
      if (existing.get(known, userId, chat)) messages.set(m.id, { id: known, chat, fresh: false });
      continue;
    }
    const values = fields(m, chat);
    // Appending to an existing conversation uses its normal timeline trigger.
    const id = Number(
      addMessage.run(
        userId,
        chat,
        m.role,
        created.has(chat) ? m.timeline_index : null,
        index(m.active_variant_index),
        m.user_local_time,
        ...values.args,
      ).lastInsertRowid,
    );
    if (!created.has(chat)) changed.set(chat, id);
    attach(id, values.images);
    ctx.remember('message', m.id, id);
    messages.set(m.id, { id, chat, fresh: true });
    if (m.questionnaire_response && m.role === 'user') {
      const response = JSON.parse(m.questionnaire_response);
      const source = messages.get(response.source_message_id);
      if (source?.chat === chat) {
        response.source_message_id = source.id;
        const checked = resolveQuestionnaireSubmission(userId, chat, response);
        db.prepare('UPDATE chat_messages SET questionnaire_response=? WHERE id=?').run(JSON.stringify(checked), id);
      }
    }
  }
  for (const v of data.variants) {
    const msg = messages.get(v.message_id);
    if (!msg?.fresh) continue;
    const values = fields(v, msg.chat);
    addVariant.run(msg.id, index(v.variant_index), ...values.args);
    attach(msg.id, values.images);
  }
  return changed;
}
