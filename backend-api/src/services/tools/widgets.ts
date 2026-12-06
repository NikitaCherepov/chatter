import { sendIpcToDesktop } from '../../ws-clients.js';
import type { Tool } from './types.js';
export const getWidgetDocsTool: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'get_widget_docs',
      description:
        'Read the desktop widget guide, shared SDK paths, local projects and installed instances. Call before creating or editing widgets. The guide includes ready-to-copy React examples. Use its account-wide tools, persistent state, tool-enabled agents and live server results as appropriate. Write project files with the existing file tools. Installed widgets update automatically after validation. The user adds new widgets in Settings. Read-only.',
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
