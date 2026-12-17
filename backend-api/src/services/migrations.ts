import fs from 'node:fs';
import path from 'node:path';
import { db } from '../db.js';
import { migrateLegacyQuotaPeriods } from './monthly-usage.js';
import { filenameFromUrl, resolveImageFile } from './image-storage.js';

type Migration = {
  name: string;
  run: () => void;
};

const tableHasColumn = (table: string, column: string) => {
  const columns = db.prepare(`PRAGMA table_info("${table}")`).all() as Array<{ name: string }>;
  return columns.some(item => item.name === column);
};

const dropColumnIfPresent = (table: string, column: string) => {
  if (!tableHasColumn(table, column)) return;
  db.exec(`ALTER TABLE ${table} DROP COLUMN ${column}`);
};

// Backfills tasks.target_mode / tasks.target_chat_id from the legacy
// ai_instruction payload JSON ({"instruction": ..., "_target_chat_id": ...,
// "_create_new_chat": true}). The payload wrapper is unwrapped into plain
// instruction text. target_mode is two-valued: 'chat' (deliver to
// target_chat_id; NULL means the user's active chat at run time — legacy
// fallback) and 'new_chat'. Rooms and foreign chats never were valid targets,
// so such legacy entries fall back to 'chat' with a NULL target.
const migrateTasksTargetMode = () => {
  const rows = db.prepare(`
    SELECT id, user_id, task_type, payload, target_mode, target_chat_id
    FROM tasks
    WHERE task_type = 'ai_instruction'
  `).all() as Array<{ id: number; user_id: number; task_type: string; payload: string; target_mode: string; target_chat_id: number | null }>;

  for (const row of rows) {
    let targetMode: string | null = null;
    let targetChatId: number | null = null;
    let payload: string | null = null;

    try {
      const parsed = JSON.parse(row.payload);
      if (parsed && typeof parsed === 'object') {
        const instruction = typeof parsed.instruction === 'string'
          ? parsed.instruction
          : (typeof parsed._instruction === 'string' ? parsed._instruction : null);
        if (instruction !== null && instruction.trim()) payload = instruction;

        if (parsed._create_new_chat === true) {
          targetMode = 'new_chat';
        } else {
          targetMode = 'chat';
          if (Number.isFinite(Number(parsed._target_chat_id))) {
            const chatId = Math.floor(Number(parsed._target_chat_id));
            // Rooms and foreign chats are forbidden targets — validate ownership.
            const chat = db.prepare(`
              SELECT id FROM user_chats
              WHERE id = ? AND user_id = ? AND (room_enabled IS NULL OR room_enabled = 0)
            `).get(chatId, row.user_id) as { id: number } | undefined;
            if (chat) targetChatId = chatId;
          }
        }
      }
    } catch {
      // Plain-text payload — no legacy routing metadata, keep 'chat'.
    }

    if (targetMode === null) continue; // nothing to migrate for this row
    db.prepare('UPDATE tasks SET target_mode = ?, target_chat_id = ?, payload = ? WHERE id = ?')
      .run(targetMode, targetChatId, payload ?? row.payload, row.id);
  }
};

// Drops the legacy users quota columns; anchors quota_anchor_at from the legacy window first.
const dropLegacyQuotaUserColumns = () => {
  if (tableHasColumn('users', 'monthly_usage_window_started_at')) {
    db.exec(`
      UPDATE user_plan_subscriptions
      SET quota_anchor_at = COALESCE(
        (SELECT NULLIF(monthly_usage_window_started_at, 0) FROM users WHERE users.id = user_plan_subscriptions.user_id),
        unixepoch(started_at),
        unixepoch()
      )
      WHERE quota_anchor_at IS NULL OR quota_anchor_at <= 0
    `);
  }
  const legacyColumns = [
    'monthly_usage_window_started_at',
    'monthly_web_search_count', 'monthly_web_search_limit',
    'monthly_web_reader_count', 'monthly_web_reader_limit',
    'monthly_image_gen_count', 'monthly_image_gen_limit',
    'daily_web_search_count', 'daily_web_search_limit',
    'daily_web_reader_count', 'daily_web_reader_limit',
    'daily_image_gen_count', 'daily_image_gen_limit',
  ];
  for (const column of legacyColumns) dropColumnIfPresent('users', column);
};

const migrateTasksNotify = () => {
  db.exec(`
    CREATE TABLE tasks_migrate (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      execute_at INTEGER NOT NULL,
      task_type TEXT NOT NULL,
      payload TEXT NOT NULL,
      notify_mode TEXT,
      recurrence_type TEXT NOT NULL DEFAULT 'once',
      recurrence_weekday INTEGER,
      timezone_offset INTEGER,
      target_mode TEXT NOT NULL DEFAULT 'chat',
      target_chat_id INTEGER,
      redirect_notify INTEGER NOT NULL DEFAULT 1,
      allowed_tools TEXT,
      status TEXT NOT NULL DEFAULT 'pending'
    )
  `);
  db.exec(`
    INSERT INTO tasks_migrate (id, user_id, execute_at, task_type, payload, notify_mode, recurrence_type, recurrence_weekday, timezone_offset, target_mode, target_chat_id, redirect_notify, allowed_tools, status)
    SELECT id, user_id, execute_at, task_type, payload,
      CASE WHEN notify_mode IN ('always', 'never', 'on_error') THEN notify_mode ELSE 'always' END,
      recurrence_type, recurrence_weekday, timezone_offset, target_mode, target_chat_id, COALESCE(redirect_notify, 1), allowed_tools, status
    FROM tasks
  `);
  db.exec('DROP TABLE tasks');
  db.exec('ALTER TABLE tasks_migrate RENAME TO tasks');
};

const mimeTypeFromFilename = (filename: string): string => {
  const extension = path.extname(filename).toLowerCase();
  if (extension === '.png') return 'image/png';
  if (extension === '.webp') return 'image/webp';
  if (extension === '.gif') return 'image/gif';
  if (extension === '.avif') return 'image/avif';
  return 'image/jpeg';
};

const backfillMediaAssets = () => {
  const rows = db.prepare(`
    SELECT id, user_id, images
    FROM chat_messages
    WHERE images IS NOT NULL AND TRIM(images) NOT IN ('', '[]', 'null')
    ORDER BY id ASC
  `).all() as Array<{ id: number; user_id: number; images: string }>;
  const now = Math.floor(Date.now() / 1000);

  for (const row of rows) {
    let images: Array<{ url?: unknown; type?: unknown }>;
    try {
      const parsed = JSON.parse(row.images);
      if (!Array.isArray(parsed)) continue;
      images = parsed;
    } catch {
      continue;
    }

    images.forEach((image, index) => {
      const url = typeof image?.url === 'string' ? image.url : '';
      const filename = filenameFromUrl(url);
      if (!filename) return;
      const filepath = resolveImageFile(filename);
      if (!filepath) return;

      db.prepare(`
        INSERT OR IGNORE INTO media_assets (
          user_id, storage_filename, local_url, mime_type, kind, retention,
          size_bytes, expires_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'persistent', ?, NULL, ?, ?)
      `).run(
        row.user_id,
        filename,
        url,
        mimeTypeFromFilename(filename),
        typeof image.type === 'string' && image.type.trim() ? image.type.trim() : 'legacy',
        fs.statSync(filepath).size,
        now,
        now,
      );

      const asset = db.prepare('SELECT id FROM media_assets WHERE storage_filename = ?')
        .get(filename) as { id: number } | undefined;
      if (!asset) return;
      db.prepare(`
        INSERT OR IGNORE INTO media_asset_references (
          asset_id, entity_type, entity_id, slot, created_at
        ) VALUES (?, 'chat_message', ?, ?, ?)
      `).run(asset.id, row.id, `image:${index}`, now);
    });
  }
};

const MIGRATIONS: Migration[] = [
  {
    // Transfers legacy users.monthly_* quota state into user_plan_quota_periods.
    // Idempotent per user: existing runtime-created periods are never rewritten.
    name: '0001_user_plan_quota_periods',
    run: migrateLegacyQuotaPeriods,
  },
  {
    // Runs after 0001, so the legacy state is transferred before the columns disappear.
    name: '0002_drop_legacy_quota_user_columns',
    run: dropLegacyQuotaUserColumns,
  },
  {
    // Unwraps legacy ai_instruction payload JSON into tasks.target_mode /
    // tasks.target_chat_id columns (added to the tasks schema in db.ts).
    name: '0003_tasks_target_mode',
    run: migrateTasksTargetMode,
  },
  {
    // notify_mode: NULL | 'always' | 'never' | 'on_error' (NULL only for ai_instruction).
    name: '0004_tasks_notify',
    run: migrateTasksNotify,
  },
  {
    // Newspaper documents are still experimental. Discard test issues created
    // with the initial weather block contract while preserving newspaper settings.
    name: '0005_reset_experimental_newspaper_issues',
    run: () => { db.exec('DELETE FROM newspaper_issues'); },
  },
  {
    // Media storage and ownership are separate concerns: assets describe the
    // saved file, while references attach it to chats, newspaper issues, or
    // future entity types without duplicating the physical image.
    name: '0006_media_assets',
    run: () => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS media_assets (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL,
          storage_filename TEXT NOT NULL UNIQUE,
          local_url TEXT NOT NULL UNIQUE,
          mime_type TEXT NOT NULL,
          kind TEXT NOT NULL DEFAULT 'image',
          retention TEXT NOT NULL DEFAULT 'temporary'
            CHECK(retention IN ('temporary', 'persistent')),
          source_url TEXT,
          source_page_url TEXT,
          credit TEXT,
          width INTEGER,
          height INTEGER,
          size_bytes INTEGER NOT NULL DEFAULT 0,
          metadata_json TEXT,
          expires_at INTEGER,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_media_assets_user_created
        ON media_assets(user_id, created_at DESC, id DESC);

        CREATE INDEX IF NOT EXISTS idx_media_assets_expiration
        ON media_assets(retention, expires_at);

        CREATE TABLE IF NOT EXISTS media_asset_references (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          asset_id INTEGER NOT NULL,
          entity_type TEXT NOT NULL,
          entity_id INTEGER NOT NULL,
          slot TEXT NOT NULL DEFAULT 'default',
          created_at INTEGER NOT NULL,
          UNIQUE(asset_id, entity_type, entity_id, slot),
          FOREIGN KEY(asset_id) REFERENCES media_assets(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_media_asset_references_entity
        ON media_asset_references(entity_type, entity_id);

        CREATE INDEX IF NOT EXISTS idx_media_asset_references_asset
        ON media_asset_references(asset_id);
      `);
    },
  },
  {
    // Register existing chat image files and connect every historical message
    // to the shared asset without moving or rewriting the physical files.
    name: '0007_backfill_media_assets',
    run: backfillMediaAssets,
  },
  {
    // Keep the polymorphic registry consistent even when a message is deleted
    // by a bulk SQL path rather than through a single service method.
    name: '0008_chat_message_media_cleanup',
    run: () => {
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS trg_chat_messages_delete_media_refs
        AFTER DELETE ON chat_messages
        BEGIN
          DELETE FROM media_asset_references
          WHERE entity_type = 'chat_message' AND entity_id = OLD.id;
        END;
      `);
    },
  },
  {
    name: '0009_character_card_imports',
    run: () => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS user_prompt_character_cards (
          prompt_id INTEGER PRIMARY KEY,
          source_format TEXT NOT NULL,
          spec TEXT NOT NULL,
          spec_version TEXT,
          first_message TEXT NOT NULL DEFAULT '',
          alternate_greetings_json TEXT NOT NULL DEFAULT '[]',
          group_only_greetings_json TEXT NOT NULL DEFAULT '[]',
          raw_json TEXT NOT NULL,
          imported_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY(prompt_id) REFERENCES user_prompts(id) ON DELETE CASCADE
        )
      `);
    },
  },
  {
    name: '0010_persona_imports',
    run: () => {
      const columns = db.prepare('PRAGMA table_info(personas)').all() as Array<{ name: string }>;
      const ensureColumn = (name: string, sql: string) => {
        if (!columns.some(column => column.name === name)) db.exec(sql);
      };
      ensureColumn('image_url', 'ALTER TABLE personas ADD COLUMN image_url TEXT');
      ensureColumn('import_source', 'ALTER TABLE personas ADD COLUMN import_source TEXT');
      ensureColumn('import_key', 'ALTER TABLE personas ADD COLUMN import_key TEXT');
      ensureColumn('import_raw_json', 'ALTER TABLE personas ADD COLUMN import_raw_json TEXT');
      db.exec(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_personas_import_key
        ON personas(user_id, import_source, import_key)
        WHERE import_source IS NOT NULL AND import_key IS NOT NULL
      `);
    },
  },
  {
    name: '0011_sillytavern_chat_imports',
    run: () => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS sillytavern_chat_imports (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL,
          chat_id INTEGER NOT NULL UNIQUE,
          source_file_name TEXT NOT NULL,
          source_hash TEXT NOT NULL,
          character_name TEXT NOT NULL DEFAULT '',
          user_name TEXT NOT NULL DEFAULT '',
          header_json TEXT NOT NULL DEFAULT '{}',
          raw_jsonl TEXT NOT NULL,
          imported_at INTEGER NOT NULL,
          UNIQUE(user_id, source_hash),
          FOREIGN KEY(chat_id) REFERENCES user_chats(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_sillytavern_chat_imports_user
          ON sillytavern_chat_imports(user_id, imported_at DESC);
      `);
    },
  },
  {
    name: '0012_chat_message_variants',
    run: () => {
      if (!tableHasColumn('chat_messages', 'active_variant_index')) {
        db.exec('ALTER TABLE chat_messages ADD COLUMN active_variant_index INTEGER NOT NULL DEFAULT 0');
      }
      db.exec(`
        CREATE TABLE IF NOT EXISTS chat_message_variants (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          message_id INTEGER NOT NULL,
          variant_index INTEGER NOT NULL,
          content TEXT NOT NULL,
          reasoning_content TEXT,
          tool_calls_json TEXT,
          images TEXT,
          attachments TEXT,
          subagents_json TEXT,
          usage_json TEXT,
          prompt_id INTEGER,
          prompt_name TEXT,
          model_name TEXT,
          provider_name TEXT,
          agent_id INTEGER,
          token_count INTEGER NOT NULL DEFAULT 0,
          reasoning_tokens INTEGER NOT NULL DEFAULT 0,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(message_id, variant_index),
          FOREIGN KEY(message_id) REFERENCES chat_messages(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_chat_message_variants_message
          ON chat_message_variants(message_id, variant_index);
        CREATE TRIGGER IF NOT EXISTS trg_chat_messages_delete_variants
        AFTER DELETE ON chat_messages
        BEGIN
          DELETE FROM chat_message_variants WHERE message_id = OLD.id;
        END;
      `);
    },
  },
  {
    name: '0013_theme_library',
    run: () => db.exec(`
      CREATE TABLE theme_library (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        current_version TEXT NOT NULL,
        public_version TEXT,
        published_at INTEGER
      );
      CREATE INDEX theme_owner ON theme_library(user_id);
      CREATE INDEX theme_catalog ON theme_library(published_at DESC) WHERE public_version IS NOT NULL;
      CREATE TABLE theme_versions (
        version TEXT PRIMARY KEY,
        theme_id TEXT NOT NULL REFERENCES theme_library(id) ON DELETE CASCADE,
        saved_at INTEGER NOT NULL,
        name TEXT NOT NULL,
        preview TEXT NOT NULL,
        bytes INTEGER NOT NULL,
        bundle BLOB NOT NULL
      );
      CREATE INDEX theme_versions_owner ON theme_versions(theme_id);
    `),
  },
  {
    name: '0014_room_sessions',
    run: () => db.exec(`
      CREATE TABLE room_sessions (
        chat_id INTEGER NOT NULL REFERENCES user_chats(id) ON DELETE CASCADE,
        name TEXT NOT NULL, schema_json TEXT NOT NULL,
        PRIMARY KEY (chat_id, name)
      );
      CREATE TABLE room_session_values (
        chat_id INTEGER NOT NULL, name TEXT NOT NULL, member_id INTEGER NOT NULL,
        field TEXT NOT NULL, value_json TEXT NOT NULL,
        PRIMARY KEY (chat_id, name, member_id, field),
        FOREIGN KEY (chat_id, name) REFERENCES room_sessions(chat_id, name) ON DELETE CASCADE
      );
      CREATE TRIGGER room_session_member_removed AFTER DELETE ON chat_members BEGIN
        DELETE FROM room_session_values WHERE chat_id = OLD.chat_id AND member_id = OLD.user_id;
        DELETE FROM room_sessions WHERE chat_id = OLD.chat_id AND OLD.role = 'admin';
      END;
    `),
  },
  {
    name: '0015_room_rules',
    run: () => db.exec(`
      ALTER TABLE room_sessions ADD COLUMN session_id TEXT;
      UPDATE room_sessions SET session_id = lower(hex(randomblob(16)));
      CREATE UNIQUE INDEX room_session_id ON room_sessions(session_id);
      ALTER TABLE room_sessions ADD COLUMN rules TEXT;
      ALTER TABLE room_sessions ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE room_sessions ADD COLUMN secret_json TEXT;
    `),
  },
  {
    name: '0016_server_access_key_copies',
    run: () => db.exec('ALTER TABLE server_access_keys ADD COLUMN key_encrypted TEXT'),
  },
];

/**
 * Versioned schema migrations. Each migration runs exactly once, as a single
 * transaction together with its bookkeeping row; a failure rolls back both
 * the migration body and the schema_migrations insert.
 *
 * `stopAfter` stops right after applying the named migration (used by tests).
 */
export const runMigrations = (options?: { stopAfter?: string }): { applied: string[] } => {
  const applied: string[] = [];
  for (const migration of MIGRATIONS) {
    const done = db.prepare('SELECT 1 FROM schema_migrations WHERE name = ?').get(migration.name);
    if (done) continue;
    db.transaction(() => {
      migration.run();
      db.prepare('INSERT INTO schema_migrations (name) VALUES (?)').run(migration.name);
    })();
    applied.push(migration.name);
    if (options?.stopAfter === migration.name) break;
  }
  return { applied };
};
