/** Shared native importer DTOs; themes receive previews, never file paths or bytes. */
export type CharacterCardPreview = {
  source_format: 'json' | 'png';
  spec: 'v1' | 'v2' | 'v3';
  spec_version: string | null;
  name: string;
  description: string;
  content: string;
  sections: {
    description: string;
    personality: string;
    scenario: string;
    examples: string;
    other: string;
  };
  has_avatar: boolean;
  avatar_data_url: string | null;
  first_message_present: boolean;
  alternate_greetings_count: number;
  group_greetings_count: number;
  has_character_book: boolean;
  asset_count: number;
  warnings: string[];
};

export type CharacterCardFile = { file_name: string; mime_type: string; base64: string };

export type PersonaImportEntry = {
  key: string;
  name: string;
  description: string;
  core_memory: string;
  is_default: boolean;
  exists: boolean;
};

export type PersonaImportPreview = {
  entries: PersonaImportEntry[];
  count: number;
  create_count: number;
  update_count: number;
  default_name: string | null;
  warnings: string[];
};

export type SillyTavernChatFile = { file_name: string; base64: string };
export type SillyTavernChatPreview = {
  file_name: string;
  title: string;
  character_name: string;
  user_name: string;
  message_count: number;
  user_message_count: number;
  assistant_message_count: number;
  matched_prompt_id: number | null;
  matched_prompt_name: string | null;
  matched_persona_id: number | null;
  matched_persona_name: string | null;
  already_imported_chat_id: number | null;
  warnings: string[];
};

export type SillyTavernBackupPreview = {
  groups: {
    count: number;
    history_count: number;
    create_count: number;
    existing_count: number;
    missing_cards: number;
  };
  characters: { count: number; create_count: number; existing_count: number; names: string[] };
  personas: { count: number; create_count: number; update_count: number; avatar_count: number };
  chats: { count: number; create_count: number; existing_count: number; message_count: number };
  chat_memory: { chat_count: number; message_count: number };
  media: { images: number; files: number; missing: number; bytes: number };
  storage?: { available_bytes: number; required_bytes: number; sufficient: boolean };
  ignored: { group_chats: number; worlds: number; other: number };
  warnings: string[];
};

export type SillyTavernBackupImportResult = {
  groups: { created: number; existing: number };
  characters: { created: number; existing: number };
  personas: { created: number; updated: number; avatars: number; avatar_errors: number };
  chats: { created: number; existing: number; message_count: number; chat_ids: number[] };
  chat_memory: {
    detected: number;
    indexed: number;
    messages_indexed: number;
    messages_skipped: number;
    errors: number;
  };
  media: { images: number; files: number; missing: number; errors: number };
  warnings: string[];
};
