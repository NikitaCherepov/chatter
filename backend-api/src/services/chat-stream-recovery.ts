import { db } from '../db.js';
import { normalizeTokenUsage } from './ai.js';
import { canReadChatMessages } from './chat-rooms.js';
import { appendChatMessage } from './chats.js';
import type { ChatStreamBuffer } from './chat-stream-buffer.js';

type Anchor = { id: number; active_variant_index: number };
const lastMessage = (chatId: number) => db.prepare(
  'SELECT id, active_variant_index FROM chat_messages WHERE chat_id = ? ORDER BY timeline_index DESC LIMIT 1',
).get(chatId) as Anchor | undefined;

// Only display text goes to disk. A live stream never appears in history or the model context.
export class ChatStreamCheckpoint {
  private timer?: NodeJS.Timeout;
  private saved = false;
  private closed = false;

  constructor(private readonly chatId: number, private readonly stream: ChatStreamBuffer) {}

  update() {
    if (this.closed || this.timer) return;
    if (!this.saved) this.flush();
    else this.timer = setTimeout(() => this.flush(), 1000).unref();
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.closed) return;
    const { content, reasoning_content, owner_user_id, prompt_id, prompt_name, agent_id, regenerate_message_id } = this.stream.snapshot();
    if (typeof content !== 'string' || !content.trim()) return;
    try {
      if (this.saved) {
        db.prepare('UPDATE chat_stream_checkpoints SET content = ?, reasoning = ? WHERE chat_id = ?')
          .run(content, reasoning_content, this.chatId);
      } else {
        const last = lastMessage(this.chatId);
        db.prepare(`INSERT OR REPLACE INTO chat_stream_checkpoints
          (chat_id, user_id, last_id, last_variant, content, reasoning, prompt_id, prompt_name, agent_id, regenerate_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(this.chatId, owner_user_id, last?.id ?? 0,
            last?.active_variant_index ?? 0, content, reasoning_content, prompt_id, prompt_name, agent_id, regenerate_message_id);
        this.saved = true;
      }
    } catch (error) {
      this.closed = true;
      console.warn('[chat] stream checkpoint failed', this.chatId, error);
    }
  }

  close() {
    this.closed = true;
    clearTimeout(this.timer);
    if (!this.saved) return;
    try {
      db.prepare('DELETE FROM chat_stream_checkpoints WHERE chat_id = ?').run(this.chatId);
    } catch (error) {
      console.warn('[chat] stream checkpoint cleanup failed', this.chatId, error);
    }
  }
}

type Checkpoint = {
  chat_id: number; user_id: number; last_id: number; last_variant: number;
  content: string; reasoning: string; prompt_id: number | null; prompt_name: string | null;
  agent_id: number | null; regenerate_id: number | null;
};

export async function recoverInterruptedChatStreams() {
  const rows = db.prepare('SELECT * FROM chat_stream_checkpoints').all() as Checkpoint[];
  for (const row of rows) {
    try {
      // A crash can also happen between committing the final reply and clearing its checkpoint.
      const last = lastMessage(row.chat_id);
      if ((last?.id ?? 0) === row.last_id && (last?.active_variant_index ?? 0) === row.last_variant
          && canReadChatMessages(row.user_id, row.chat_id)
          && (!row.regenerate_id || row.regenerate_id === last?.id)) {
        const empty = normalizeTokenUsage(null);
        await appendChatMessage(row.user_id, row.chat_id, 'assistant', row.content, null, null, null,
          row.reasoning, null, null, null, {
            promptId: row.prompt_id, promptName: row.prompt_name, agentId: row.agent_id,
            regenerateMessageId: row.regenerate_id,
            usage: { latest: empty, aggregate: empty, calls: [], generation_interrupted: true },
          });
      }
      db.prepare('DELETE FROM chat_stream_checkpoints WHERE chat_id = ?').run(row.chat_id);
    } catch (error) {
      console.warn('[chat] stream recovery failed', row.chat_id, error);
    }
  }
}
