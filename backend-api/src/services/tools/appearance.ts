import { sendIpcToDesktop } from '../../ws-clients.js';
import type { Tool } from './types.js';

function workspaceTools(kind: 'appearance' | 'shell', guide: string, proposal: string) {
  const shell = kind === 'shell';
  const docsName = shell ? 'get_shell_docs' : 'get_theme_docs';
  const suggestName = shell ? 'suggest_shell' : 'suggest_appearance';
  const handler = (docs: boolean): Tool['handler'] => async (parsed, context) => {
    if (parsed.profile !== undefined || parsed.files !== undefined)
      return JSON.stringify({ error: 'appearance_use_local_files', message: `Call ${docsName}, edit the local draft with file tools and submit only its folder ID.` });
    if (!docs && (typeof parsed.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(parsed.id)))
      return JSON.stringify({ error: 'appearance_invalid' });
    try {
      const result = await sendIpcToDesktop(context.userId, 'appearance_workspace', docs
        ? { action: 'docs', kind } : { action: 'preview', kind, id: parsed.id, checkOnly: parsed.checkOnly === true },
        docs ? 30000 : 600_000, context.signal);
      return JSON.stringify(result);
    } catch (error: any) {
      const code = error?.message || 'desktop_offline';
      const message = code === 'appearance_desktop_upgrade_required' ? 'Update Chatter Desktop to use local themes and shells.'
        : ['desktop_not_connected', 'desktop_offline', 'desktop_connection_stale', 'ws_disconnected', 'desktop_reconnect_exhausted'].includes(code) ? 'Connect Chatter Desktop and retry the request.'
        : code === 'ipc_timeout' ? 'The desktop did not respond in time. Check its connection and retry.'
        : error?.name === 'AbortError' ? 'The request was cancelled.'
        : code.startsWith('appearance_') ? `The desktop rejected the draft. Check diagnostics and the current limits in ${docsName}.`
        : 'The desktop request failed. Check the returned error.';
      return JSON.stringify({ error: code, message, ...(error?.diagnostics ? { diagnostics: error.diagnostics } : {}) });
    }
  };

  const docs: Tool = {
    definition: { type: 'function', function: {
      name: docsName, description: guide,
      parameters: { type: 'object', properties: {}, additionalProperties: false, required: [] },
    } },
    handler: handler(true),
  };
  const suggest: Tool = {
    definition: { type: 'function', function: {
      name: suggestName,
      description: `${proposal} Call ${docsName} first. Use checkOnly:true for diagnostics. Otherwise offer a preview for explicit user approval. Local only.`,
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Folder name under the local .drafts directory.' },
          checkOnly: { type: 'boolean' },
        },
        required: ['id'],
      },
    } },
    handler: handler(false),
  };
  return [docs, suggest] as const;
}

export const [getThemeDocsTool, suggestAppearanceTool] = workspaceTools('appearance',
  'Read the native Chatter theme and live wallpaper guide. Use a theme for the existing chat UI, including chat backgrounds and effects.tsx. For desktop wallpapers (обои рабочего стола), static or live, use wallpaper:true. Read state.directory/docs/live-wallpapers.md with read_file, use list_monitors when available and offer via suggest_appearance. Use get_shell_docs for a replacement UI or get_widget_docs for independent interactive objects. Start with the documented template. Do not inspect or reuse user projects unless explicitly requested. Bundle portable WOFF2, WOFF or TTF fonts in assets/ via theme.json fonts. Preview themes and standalone wallpapers with inspect_ui (surface "shell"). Verify desktop integration separately.',
  'Validate or propose a local Chatter theme or standalone static or live desktop wallpaper draft (обои).',
);
export const [getShellDocsTool, suggestShellTool] = workspaceTools('shell',
  'Read the Chatter shell SDK guide, built-in imports and library policy. Use shells to replace the workspace with a custom React/TSX or HTML interface. Use get_theme_docs for native styling or desktop wallpaper and get_widget_docs for independent interactive add-ons. Use the manifest from templates/component/ or templates/html/ for a new shell. Design the layout from the user’s brief. Do not inspect or reuse user projects unless explicitly requested.',
  'Validate or propose a custom desktop shell draft (TSX or HTML). Preparing allowed browser libraries may take a few minutes.',
);
