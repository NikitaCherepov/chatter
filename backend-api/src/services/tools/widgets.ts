import { sendIpcToDesktop } from '../../ws-clients.js';
import type { Tool } from './types.js';
export const getWidgetDocsTool: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'get_widget_docs',
      description:
        'Read the desktop widget guide, shared SDK paths, local projects and installed instances. Call before creating or editing widgets. The guide includes ready-to-copy React examples. Use its account-wide tools, persistent state, tool-enabled agents and live server results as appropriate. Write project files with the existing file tools. Draft edits update an open preview. suggest_widget offers the draft for explicit user application. The user adds new widgets in Settings. Read-only.',
      parameters: { type: 'object', properties: {}, additionalProperties: false, required: [] },
    },
  },
  handler: async (_args, context) => {
    try {
      return JSON.stringify(
        await sendIpcToDesktop(
          context.userId,
          'widget_workspace',
          { action: 'docs' },
          30000,
          context.signal,
        ),
      );
    } catch {
      return JSON.stringify({
        error: 'widget_desktop_unavailable',
        message: 'Connect an updated Chatter Desktop to read the widget workspace.',
      });
    }
  },
};

export const suggestWidgetTool: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'suggest_widget',
      description: 'Validate or propose a local widget draft by folder ID. checkOnly:true returns build diagnostics without a proposal. The user can preview four sizes and apply it. Installed widgets keep their last applied version until the user accepts the draft.',
      parameters: { type: 'object', properties: {
        id: { type: 'string', description: 'Folder name under the widget workspace .drafts directory.' },
        checkOnly: { type: 'boolean' },
      }, required: ['id'], additionalProperties: false },
    },
  },
  handler: async (args, context) => {
    if (typeof args.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(args.id) || args.profile !== undefined || args.files !== undefined)
      return JSON.stringify({ error: 'widget_invalid', message: 'Edit the local draft files and submit only the folder id.' });
    try {
      return JSON.stringify(await sendIpcToDesktop(context.userId, 'widget_workspace',
        { action: 'preview', id: args.id, checkOnly: args.checkOnly === true }, 30000, context.signal));
    } catch (error: any) {
      return JSON.stringify({ error: error?.message || 'widget_desktop_unavailable', message: 'Unable to preview the widget draft. Check the returned error and the Desktop connection.' });
    }
  },
};
