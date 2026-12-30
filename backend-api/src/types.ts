export type UserPlan = 'free' | 'standart' | 'pro';
export type ChatRole = 'user' | 'assistant';
export type TaskStatus = 'pending' | 'done' | 'error';
export type TaskType = 'message' | 'smart_home' | 'ai_instruction';
export type TaskRecurrenceType = 'once' | 'daily' | 'weekly';
export type TaskNotifyMode = 'always' | 'never' | 'on_error';
export type TaskTargetMode = 'chat' | 'new_chat';
export type NewspaperStyle = 'wizarding' | 'broadsheet' | 'deusEx' | 'massEffect';
export type NewspaperVolume = 'compact' | 'standard' | 'extended';
export type NewspaperWeatherMode = 'off' | 'today' | 'week' | 'auto';
export type NewspaperDeliveryFrequency = 'manual' | 'daily' | 'every_two_days' | 'weekly';
export type NewspaperIssueStatus = 'draft' | 'ready' | 'failed' | 'cancelled';

export type NewspaperSource = {
  title: string;
  url: string;
};

type NewspaperBlockBase = {
  id: string;
  title?: string;
};

export type NewspaperBlock =
  | (NewspaperBlockBase & { type: 'article'; role: 'hero' | 'feature' | 'standard'; title: string; text: string; long_text?: string; url?: string; image_url?: string; sources?: NewspaperSource[] })
  | (NewspaperBlockBase & { type: 'note'; text?: string; long_text?: string; url?: string; image_url?: string; sources?: NewspaperSource[] })
  | (NewspaperBlockBase & { type: 'notes_list'; items: Array<{ id?: string; title?: string; text?: string; long_text?: string; url?: string; image_url?: string; sources?: NewspaperSource[] }> })
  | (NewspaperBlockBase & { type: 'weather'; location: string; condition: string; details?: string; periods: Array<{ label: string; temperature: number; condition?: string }> })
  | (NewspaperBlockBase & { type: 'image'; title: string; image_url?: string; caption?: string; prompt?: string });

export type NewspaperIssueDocument = {
  version: 1;
  title: string;
  subtitle?: string;
  date: string;
  blocks: NewspaperBlock[];
};

export type NewspaperDto = {
  id: number;
  name: string;
  editorial_brief: string;
  interests: string;
  preferences: string;
  source_recommendations: string;
  issue_volume: NewspaperVolume;
  weather_mode: NewspaperWeatherMode;
  weather_location: string;
  delivery_frequency: NewspaperDeliveryFrequency;
  style: NewspaperStyle;
  enabled: boolean;
  issue_count: number;
  latest_issue: NewspaperIssueSummaryDto | null;
  created_at: number;
  updated_at: number;
};

export type NewspaperIssueSummaryDto = {
  id: number;
  newspaper_id: number;
  issue_number: number;
  title: string;
  subtitle: string;
  status: NewspaperIssueStatus;
  blocks_count: number;
  published_at: number;
};

export type NewspaperIssueDto = NewspaperIssueSummaryDto & {
  document: NewspaperIssueDocument;
};

export type NewspaperRunStatus = 'queued' | 'running' | 'ready' | 'failed' | 'cancelled';
export type NewspaperAgentRunStatus = 'running' | 'ready' | 'failed' | 'cancelled';

export type NewspaperAgentRunDto = {
  id: number;
  run_id: number;
  agent_type: string;
  task: string;
  status: NewspaperAgentRunStatus;
  tools_used: string[];
  result: unknown;
  trace: unknown;
  error: string;
  created_at: number;
  started_at: number;
  finished_at: number | null;
};

export type NewspaperRunDto = {
  id: number;
  newspaper_id: number;
  user_id: number;
  status: NewspaperRunStatus;
  phase: string;
  log_deferred?: boolean;
  draft: unknown;
  editor_trace: unknown;
  issue_id: number | null;
  error: string;
  agents: NewspaperAgentRunDto[];
  created_at: number;
  started_at: number | null;
  finished_at: number | null;
};

export type UserRecord = {
  id: number;
  name: string | null;
  role: string;
  is_admin: number;
  status: 'none' | 'approved' | 'disapproved' | 'banned';
  plan: UserPlan;
  language?: string | null;
  selected_prompt_id: number | null;
  custom_prompt_content: string | null;
  core_memory: string | null;
  timezone_offset?: number | null;
  timezone_confirmed?: number;
  daily_message_count: number;
  weekly_tokens_used?: number;
  weekly_tokens_quota?: number;
  weekly_window_started_at?: number;
  weekly_cost_used?: number;
  weekly_cost_quota?: number;
  weekly_cost_quota_limit?: number;
  total_web_search_count?: number;
  total_web_reader_count?: number;
  mail_check_limit?: number;
  imap_provider?: string | null;
  total_image_gen_count?: number;
  preferred_model?: string | null;
  subagent_mode?: string | null;
  feature_flags?: string | null;
  reasoning_level?: string | null;
  subagent_reasoning_level?: string | null;
  model_settings?: string | null;
  ui_settings?: string | null;
  max_context_tokens_limit?: number;
  max_context_tokens?: number;
  attachment_max_tokens?: number;
  auth_token_version?: number;
  must_change_password?: number;
};

export type AccountIdentityDto = {
  provider: string;
  provider_subject: string;
  username: string | null;
};

export type ChatDto = {
  id: number;
  title: string;
  folder_id: number | null;
  created_at: number;
  updated_at: number;
  is_active: boolean;
  bot_hidden?: boolean;
  /** Rooms: true for the chat owner, false for joined members. */
  is_owner?: boolean;
};

export type MessageImage = {
  url: string;
  type: 'user_photo' | 'generated' | 'external';
};

export type MessageAttachment = {
  name: string;
  size_bytes: number;
  mime_type: string;
  extracted_text: string;
  on_demand?: boolean;
  page_count?: number;
  url: string;
  filename: string;
  /** Extracted text metadata. Optional for attachments saved before this feature. */
  char_count?: number;
  estimated_tokens?: number;
  chunk_count?: number;
};

export type MessageAudio = {
  source_text?: string;
  language?: string;
  url: string;
  tts_type: string;
  voice_id: string;
};

export type NormalizedTokenUsage = {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  /** False when cache counters are accounting estimates only. Absent on older records. */
  cache_usage_reported?: boolean;
  cache_hit_tokens: number;
  cache_miss_tokens: number;
  reasoning_tokens: number;
};

export type TokenUsageCall = NormalizedTokenUsage & {
  model: string;
  provider: string;
  uniqueId?: string | null;
  /** Real upstream provider from API response (e.g. 'deepinfra', 'together'). */
  upstreamProviderSlug?: string | null;
  /** Actual cost returned by OpenRouter in usage.cost, if available. */
  actualCostUsd?: number | null;
};

export type MessageUsage = {
  generation_interrupted?: boolean;
  conversation_interrupted?: { heard_text: string };
  intuition?: import('./services/intuition.js').IntuitionSnapshot | null;
  latest: NormalizedTokenUsage;
  aggregate: NormalizedTokenUsage;
  calls: TokenUsageCall[];
  /** Measurements of this MAIN model exchange. Auxiliary calls have separate windows. */
  context_window?: { epoch:string; beforeTokens:number; afterTokens:number };
  /** Generation performance (computed locally, providers don't report it). */
  perf?: {
    /** ms from sending the first request to the first token (TTFT). */
    first_token_latency_ms: number;
    /** Total generation ms (pauses for tool execution are excluded). */
    generation_ms: number;
    /** Full wall-clock response time: first request sent -> message saved (incl. tool pauses). */
    total_ms: number;
    /** completion_tokens / generation_ms (actual text generation speed). */
    tokens_per_second: number;
  };
};

export type MessageDto = {
  user_id?: number;
  questionnaire_response?: import('./services/message-questionnaires.js').QuestionnaireResponse | null;
  id: number;
  chat_id: number;
  /** Stable position inside the chat timeline. */
  timeline_index?: number;
  role: ChatRole;
  content: string;
  reasoning_content?: string | null;
  intermediate_messages?: string[];
  work_log?: import('./services/intermediate-messages.js').WorkLogEntry[];
  tool_calls?: Array<{ id?: string; name: string; arguments: any; result_preview?: string; assessment?: import('./services/action-assessment.js').ActionAssessment }> | null;
  images?: MessageImage[] | null;
  audio?: MessageAudio | null;
  telegram_chat_id?: number | null;
  telegram_message_id?: number | null;
  created_at: number;
  archived?: boolean;
  /** Локально посчитанные токены (без reasoning_content). См. MessageTokensDto. */
  token_count?: number;
  reasoning_tokens?: number;
  prompt_id?: number | null;
  prompt_name?: string | null;
  prompt_image_url?: string | null;
  agent_id?: number | null;
  model_name?: string | null;
  provider_name?: string | null;
  usage?: MessageUsage | null;
  attachments?: MessageAttachment[] | null;
  /** Полные trace ad-hoc субагентов (если были). */
  subagents?: Array<{
    task: string;
    system_prompt: string;
    tools: string[];
    tools_used: string[];
    answer: string;
    summary: string;
    aborted?: boolean;
    usage?: MessageUsage | null;
    iterations: Array<{
      step: number;
      content: string;
      tool_calls: Array<{ id?: string; name: string; arguments: any }>;
      results: Array<{ id?: string; name: string; content: string }>;
      is_final?: boolean;
    }>;
  }> | null;
  /** Zero-based active response variant. */
  variant_index?: number;
  /** Number of saved variants for this message. */
  variant_count?: number;
};

export type NoteDto = {
  id: number;
  title: string;
  content: string;
  created_at: number;
  updated_at: number;
};

export type TaskDto = {
  id: number;
  execute_at: number;
  task_type: TaskType;
  payload: string;
  status: TaskStatus;
  recurrence_type: TaskRecurrenceType;
  recurrence_weekday: number | null;
  timezone_offset: number | null;
  notify_mode: TaskNotifyMode | null;
  target_mode: TaskTargetMode;
  target_chat_id: number | null;
  target_chat_title?: string | null;
  redirect_notify: boolean;
  /** Tool whitelist for ai_instruction runs: null = all available tools,
   *  [] = run without tools. Stored as a JSON string in the DB. */
  allowed_tools: string[] | null;
};

export type UsageDto = {
  tokens_used: number;
  used_model: string;
  used_provider: string;
  prompt_tokens: number;
  completion_tokens: number;
  cache_hit_tokens: number;
  cache_miss_tokens: number;
  reasoning_tokens: number;
  calls: TokenUsageCall[];
};

/**
 * Токены сообщения, посчитанные локально через gpt-tokenizer (o200k_base).
 *  - token_count: вес сообщения в AI-контексте (reasoning_content НЕ входит).
 *  - reasoning_tokens: отдельный счётчик reasoning_content (только для assistant).
 */
export type MessageTokensDto = {
  token_count: number;
  reasoning_tokens: number;
};

export type GeneratedImage = {
  image_base64: string;
  image_url?: string;
  prompt_used: string;
};

export type AiSendResult = {
  connection_error?: string;
  task_result?: import('./services/task-completion.js').TaskCompletion;
  task_trace?: unknown[];
  reply_text: string;
  /** Final assistant text only, excluding intermediate tool-call narration. */
  final_reply_text?: string;
  /** Transient delivery hints for the live player, never part of chat history. */
  speech_text?: string;
  speech_intermediates?: string[];
  user_only?: boolean;
  reasoning_content?: string | null;
  intermediate_messages?: string[];
  work_log?: import('./services/intermediate-messages.js').WorkLogEntry[];
  chat_id: number;
  message_id: number;
  user_message_id?: number;
  message_timeline_index?: number;
  user_message_timeline_index?: number;
  user_message_images?: MessageImage[];
  user_questionnaire_response?: import('./services/message-questionnaires.js').QuestionnaireResponse;
  model_fallback_notice?: string | null;
  preferred_model_reset?: boolean;
  tool_user_messages?: string[];
  generated_images?: GeneratedImage[];
  response_images?: MessageImage[];
  response_attachments?: MessageAttachment[];
  display_state?: DisplayStatePayload | null;
  desktop_action?: DesktopActionPayload | null;
  aborted?: boolean;
  tool_calls?: Array<{ id?: string; name: string; arguments: any; result_preview?: string; assessment?: import('./services/action-assessment.js').ActionAssessment }>;
  /** Полные trace ad-hoc субагентов (для UI-блока «Сабагенты»). */
  subagents?: Array<{
    task: string;
    system_prompt: string;
    tools: string[];
    tools_used: string[];
    answer: string;
    summary: string;
    aborted?: boolean;
    usage?: MessageUsage | null;
    iterations: Array<{
      step: number;
      content: string;
      tool_calls: Array<{ id?: string; name: string; arguments: any }>;
      results: Array<{ id?: string; name: string; content: string; assessment?: import('./services/action-assessment.js').ActionAssessment }>;
      is_final?: boolean;
    }>;
  }>;
  usage: UsageDto;
  /** Токены ответа ассистента (без reasoning). См. MessageTokensDto. */
  token_count?: number;
  /** Токены reasoning_content ответа ассистента. */
  reasoning_tokens?: number;
  /** Токены user-сообщения (если было сохранено новое). См. MessageTokensDto. */
  user_token_count?: number;
  prompt_id?: number | null;
  prompt_name?: string | null;
  prompt_image_url?: string | null;
  agent_id?: number | null;
  model_name?: string | null;
  provider_name?: string | null;
  message_usage?: MessageUsage | null;
  message_variants?: MessageDto[];
  variant_index?: number;
  variant_count?: number;
  /** Результат броска d20 (1..20) в режиме Dice Roll Mode, иначе отсутствует. */
  dice_roll?: number;
};

export type DisplayStatePayload = {
  mode?: 'face' | 'media';
  base_mood?: string;
  reactions?: string[];
  media_url?: string;
  loop_reaction?: string;
  clear_loop?: boolean;
};

export type DesktopActionPayload = {
  action: 'open_widget' | 'close_widget' | 'set_widget_data' | 'open_note' | 'read_widget_state' | 'toggle_panel' | 'execute_macro' | 'suggest_macro' | 'suggest_appearance' | 'suggest_widget' | 'suggest_chat_layout' | 'devops_confirmation' | 'mcp_confirmation' | 'pc_command_confirmation' | 'confirmation_resolved' | 'browser_action_confirmation' | 'browser_action_confirmation_resolved' | 'browser_download_confirmation' | 'browser_download_confirmation_resolved' | 'file_action_confirmation' | 'edit_file_lines_confirmation' | 'email_confirmation' | 'suggest_devops_runbook' | 'suggest_server_creds_update' | 'chat_title_update' | 'screen_capture_confirmation' | 'webcam_capture_confirmation' | 'suggest_chat_link';
  target?: 'notebook' | string;
  value?: unknown;
};

export type DesktopActionResult = {
  status: 'success' | 'error' | 'state';
  message?: string;
  state?: unknown;
};

export type TransitStop = {
  coords: [number, number]; // [lat, lng]
  name: string;
};

export type NearbyPlace = {
  id: number;
  lat: number;
  lng: number;
  name: string;
  address?: string;
  hours?: string;
  category?: string;
};

export type MapUpdatePayload = {
  action: 'show_place' | 'draw_route' | 'transit_route' | 'poi_search';
  lat?: number;
  lng?: number;
  label?: string;
  from?: { lat: number; lng: number; label: string };
  to?: { lat: number; lng: number; label: string };
  route?: [number, number][]; // [lat, lng][]
  // transit_route fields
  routeName?: string;
  path?: [number, number][]; // [lat, lng][] — full route polyline
  stops?: TransitStop[];
  // poi_search fields
  places?: NearbyPlace[];
  query?: string;
};
