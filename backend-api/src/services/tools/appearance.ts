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
  'Read the native Chatter appearance guide. Design new themes from scratch using only the built-in template.json. Do not inspect or reuse user projects unless explicitly requested. Edit theme.json and optional scoped styles.css to restyle the existing chat, composer, messages and sidebar. Bundle portable WOFF2, WOFF or TTF fonts in assets/ via theme.json fonts. Check the draft with inspect_ui (surface "shell"). For custom interfaces use get_shell_docs.',
  'Validate or propose a native appearance draft (theme.json and optional styles.css).',
);
export const [getShellDocsTool, suggestShellTool] = workspaceTools('shell',
  'Read the Chatter shell SDK guide, built-in imports and library policy. Design new shells from scratch using only templates/component/ or templates/html/. Do not inspect or reuse user projects unless explicitly requested. Use for custom React/TSX or HTML interfaces, interactive workspaces and games. For native styling use get_theme_docs.',
  'Validate or propose a custom desktop shell draft (TSX or HTML). Preparing allowed browser libraries may take a few minutes.',
);
