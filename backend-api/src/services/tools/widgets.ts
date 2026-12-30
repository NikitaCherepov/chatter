import { sendIpcToDesktop } from '../../ws-clients.js';
import type { Tool } from './types.js';
import { inspectImages } from './images/inspect-images.js';
export const getWidgetDocsTool: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'get_widget_docs',
      description:
        'Read the desktop guide for independent cards, panes and interactive objects, shared SDK paths, local projects and installed instances. Use get_theme_docs for Chatter styling or a passive desktop wallpaper. Keep portable objects on default auto depth unless the user asks for always on top. Includes built-in imports and the additional-library download policy. Call before creating or editing widgets. Read only the relevant API examples when needed. Design the UI from the user’s brief. Use its account-wide tools, persistent state, tool-enabled agents and live server results as appropriate. Write project files with the existing file tools. Draft edits update an open preview. suggest_widget offers the draft for explicit user application. The user adds new widgets in Settings. Read-only.',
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
      description: 'Validate or propose a local widget draft by folder ID. checkOnly:true returns diagnostics without a proposal. Add screenshots:"all" or a preset (mini, strip, compact, full) to render an isolated widget instance in the current Chatter theme without opening the user preview. Requesting screenshots only inspects the draft and NEVER sends a proposal, regardless of checkOnly. After inspection call again without screenshots or checkOnly to offer the draft for user application. Pixels go directly to a vision-capable model, otherwise the configured vision helper analyzes them. Snapshots are point-in-time views, not proof all data has loaded. No draft is applied. Installed widgets keep their last applied version until user acceptance.',
      parameters: { type: 'object', properties: {
        id: { type: 'string', description: 'Folder name under the widget workspace .drafts directory.' },
        checkOnly: { type: 'boolean' },
        screenshots: { type: 'string', enum: ['all', 'mini', 'strip', 'compact', 'full'] },
        question: { type: 'string', description: 'What to inspect in the screenshots: e.g. clipping, readability, primary controls.' },
        image_mode: { type: 'string', enum: ['auto', 'direct', 'description'] },
        wait_ms: { type: 'integer', minimum: 0, maximum: 5000, description: 'Wait after each size change for async data/animations. Default 800 ms.' },
      }, required: ['id'], additionalProperties: false },
    },
  },
  handler: async (args, context) => {
    if (typeof args.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(args.id) || args.profile !== undefined || args.files !== undefined)
      return JSON.stringify({ error: 'widget_invalid', message: 'Edit the local draft files and submit only the folder id.' });
    if (args.screenshots !== undefined && !['all', 'mini', 'strip', 'compact', 'full'].includes(args.screenshots)) return JSON.stringify({ error: 'widget_invalid_capture_size' });
    if (args.image_mode !== undefined && !['auto', 'direct', 'description'].includes(args.image_mode)) return JSON.stringify({ error: 'invalid_image_mode' });
    if (args.image_mode === 'direct' && (!context.currentModelSupportsVision || !context.directImageSink)) return JSON.stringify({ error: 'direct_image_view_unavailable' });
    if (args.wait_ms !== undefined && (!Number.isInteger(args.wait_ms) || args.wait_ms < 0 || args.wait_ms > 5000)) return JSON.stringify({ error: 'widget_invalid_wait' });
    try {
      const result = await sendIpcToDesktop(context.userId, 'widget_workspace',
        { action: 'preview', id: args.id, checkOnly: args.screenshots !== undefined || args.checkOnly === true, screenshots: args.screenshots, wait_ms: args.wait_ms }, 600_000, context.signal);
      if (result.error) return JSON.stringify({ error: result.error, diagnostics: result.diagnostics });
      if (!result.captures) {
        if (args.screenshots) throw Error('widget_screenshots_unavailable');
        return JSON.stringify(result);
      }
      const { captures, ...metadata } = result;
      const expected = args.screenshots === 'all' ? ['mini', 'strip', 'compact', 'full'] : [args.screenshots];
      if (!Array.isArray(captures) || captures.length !== expected.length || captures.some((capture: any, i: number) =>
        capture.preset !== expected[i] || capture.mime_type !== 'image/png' || !Number.isInteger(capture.width) || !Number.isInteger(capture.height)
        || capture.width < 1 || capture.height < 1 || capture.width > 2048 || capture.height > 2048)) throw Error('widget_invalid_screenshots');
      const inspection = await inspectImages(captures.map((capture: any) => ({ base64: capture.screenshot_base64, mimeType: capture.mime_type,
        label: `Widget ${args.id}: ${capture.preset}, ${capture.width}×${capture.height}` })),
        typeof args.question === 'string' && args.question.trim() ? args.question.trim() : 'Check each widget size for clipping, readable text, layout and reachable primary controls.', args.image_mode, context);
      return JSON.stringify({ ...metadata, inspection, screenshots: captures.map(({ screenshot_base64, ...capture }: any) => capture) });
    } catch (error: any) {
      return JSON.stringify({ error: error?.message || 'widget_desktop_unavailable', message: 'Unable to preview the widget draft. Check the returned error.' });
    }
  },
};
