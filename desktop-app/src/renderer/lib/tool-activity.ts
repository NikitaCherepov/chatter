import type { ToolCall, WorkLogStep } from './api';

export type ActivityKind = 'search' | 'note' | 'file' | 'terminal' | 'browser' | 'clock' | 'avatar' | 'tool';
export type ToolActivity = {
  call: ToolCall; kind: ActivityKind; target: string; description?: string; confirmed: boolean;
  status: 'error' | 'returned' | 'unknown'; internal: boolean;
};

export function toolValue(value: unknown): string {
  if (typeof value === 'string') {
    try { return JSON.stringify(JSON.parse(value), null, 2); } catch { return value; }
  }
  return value == null ? '' : JSON.stringify(value, null, 2);
}

export const isInternalTool = (name: string) =>
  name === 'set_display_state' || name === 'set_avatar_mood' || name === 'set_avatar_emotion';

export function describeToolCall(call: ToolCall): ToolActivity {
  let args = call.arguments;
  if (typeof args === 'string') { try { args = JSON.parse(args); } catch { args = {}; } }
  args = args && typeof args === 'object' ? args : {};
  const text = toolValue(call.result_preview).trim();
  let result: any;
  try { result = JSON.parse(text); } catch { /* Older results can be plain or truncated text. */ }
  const failed = Boolean(result && typeof result === 'object' && !Array.isArray(result)
    && (result.error || result.ok === false || result.success === false || ['error', 'failed'].includes(result.status)))
    // Command previews can end inside a long JSON string.
    || /^\{\s*"status"\s*:\s*"(?:error|failed)"/.test(text)
    || (call.name === 'execute_pc_command' && /"output"\s*:\s*"\[(?:error|blocked)\]/.test(text))
    || /^(?:tool\s+error\b|error\s*:|ошибка\s*:)/i.test(text)
    || /^Tool .+ is disabled by current restriction settings\./.test(text)
    || /^\s*\{[\s\S]*?"(?:ok|success)"\s*:\s*false/.test(text)
    || /^\s*\{\s*"error"\s*:\s*(?!null\b|false\b|""\s*[,}])\S/.test(text);
  const name = call.name;
  const internal = isInternalTool(name);
  let kind: ActivityKind = 'tool';
  const kinds: Partial<Record<ActivityKind, string[]>> = {
    search: ['web_search','search_web','search_file_keywords','search_attachment_file','search_chat_history','search_cold_memory','search_nearby'],
    browser: ['web_reader','read_webpage','browser_control'],
    note: ['save_note','list_my_notes','read_note','delete_note'],
    file: ['manage_skills','read_skill','read_file','write_file','edit_file_lines','explore_fs','get_file_info','list_directory','read_attachment_file','attach_file_to_response','generate_image','image_gen','create_pixel_image','describe_image','capture_screen','capture_webcam','convert_video'],
    terminal: ['execute_pc_command','execute_ssh_command','execute_macro','install_ssh_public_key','create_server_user','change_server_user_password'],
    clock: ['get_user_time','set_user_timezone','schedule_task','create_task','get_my_tasks','update_my_task','delete_my_task','finish_task'],
    avatar: ['set_display_state','get_avatar_state','set_avatar_mood','set_avatar_emotion'],
  };
  for (const [category, names] of Object.entries(kinds)) {
    if (names?.includes(name)) { kind = category as ActivityKind; break; }
  }
  const confirmed = name === 'save_note' && !failed && /^Note saved:\s*#\d+/i.test(text);
  const target = [name === 'manage_skills' ? [args.action, args.name || args.source].filter(Boolean).join(' · ') : name === 'read_skill' ? [args.name, args.path].filter(Boolean).join(' / ') : args.title, name === 'suggest_appearance' || name === 'suggest_shell' ? args.id || args.profile?.name : name === 'suggest_chat_layout' ? args.profile?.name : undefined, args.query, args.url, args.path, args.file_path, args.filename, args.command, args.target, args.agent]
    .find(value => typeof value === 'string' && value.trim()) ?? '';
  const description = ['execute_pc_command','execute_ssh_command'].includes(name) && typeof args.description === 'string'
    ? args.description.trim().slice(0,400) : '';
  return { call, kind, confirmed, description, target: String(target).slice(0, 240), internal,
    status: failed ? 'error' : text ? 'returned' : 'unknown' };
}

export function groupToolActivities(calls: ToolCall[]) {
  const rows = calls.map(describeToolCall);
  const publicRows = rows.filter(row => !row.internal || row.status === 'error');
  let ordinary = 0;
  const visible = publicRows.filter(row => row.status === 'error' || ordinary++ < 3);
  const shown = new Set(visible);
  return { visible, more: publicRows.filter(row => !shown.has(row)),
    internal: rows.filter(row => row.internal && row.status !== 'error') };
}

// Group only the chat presentation. The journal and action/error counts use the original steps.
export function groupImageInspections<T extends { step: WorkLogStep }>(rows: T[]) {
  const result: (T & { inspections?: ToolCall[] })[] = [];
  let group: { source: string; calls: ToolCall[] } | undefined;
  for (const row of rows) {
    const call = row.step.type === 'tool' ? row.step.call : undefined;
    if (call?.name === 'describe_image' && describeToolCall(call).status !== 'error') {
      const source = inspectionSource(call);
      const single = call.image_views?.length === 1;
      // The running event precedes the thumbnail. Keep the current frame until it arrives.
      if (group && group.source === source && (single || (call.running && !call.image_views?.length))) {
        group.calls.push(call);
        continue;
      }
      if (source && single) {
        group = { source, calls: [call] };
        result.push({ ...row, inspections: group.calls });
        continue;
      }
    }
    group = undefined;
    result.push(row);
  }
  return result;
}

function inspectionSource(call: ToolCall): string | undefined {
  // A local file gets a new temporary thumbnail URL on each read.
  let args = call.arguments;
  if (typeof args === 'string') {
    try { args = JSON.parse(args); } catch { args = null; }
  }
  if (typeof args?.file_path === 'string' && args.file_path.trim()) return 'file:' + args.file_path.trim();
  return (typeof args?.image_url === 'string' && args.image_url.trim()) || call.image_views?.[0]?.url;
}
