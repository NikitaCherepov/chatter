import { sendIpcToDesktop } from '../../ws-clients.js';
import type { Tool } from './types.js';
export const getWidgetDocsTool: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'get_widget_docs',
      description:
        'Read the desktop widget guide, shared SDK paths, local projects and installed instances. Call before creating/editing widgets. Write files with existing file tools; the user adds widgets in Settings. Read-only; no preview tool.',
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
