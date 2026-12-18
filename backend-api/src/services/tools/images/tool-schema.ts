import type { ToolDefinition } from '../types.js';

const imageSource = 'Inspect a web URL, a chat image or an absolute file_path on the connected user PC. Local files require the same permission as read_file. Reuse generate_image.image_url directly. Never search the PC for server images or use a shell to download them.';

export const buildDescribeImageTool = (supportsVision = false): ToolDefinition => ({
  type: 'function',
  function: {
    name: 'describe_image',
    description: imageSource + (supportsVision
      ? ' You receive pixels directly. DO NOT call if the image is already visible unless you need more detail. To zoom, set all four x, y, width, height from top left. For chat photos use the pixels of the preview you see (longest edge capped at 2048). Chatter maps them to the full photo. For other sources use original pixels. Omit all four for the whole image and dimensions. To show a region in chat, use the returned crop_url directly in Markdown ![caption](URL).'
      : ' Ask the vision helper a specific question about the image. It returns a text answer.'),
    parameters: {
      type: 'object',
      properties: {
        image_url: { type: 'string', description: 'Exact public URL or stored relative /api/v1/images/... URL of the image to analyze.' },
        file_path: { type: 'string', description: 'Absolute image path on the user PC. Use instead of image_url.' },
        ...(supportsVision ? {
          x: { type: 'integer', minimum: 0, description: 'Left edge in pixels.' },
          y: { type: 'integer', minimum: 0, description: 'Top edge in pixels.' },
          width: { type: 'integer', minimum: 1 },
          height: { type: 'integer', minimum: 1 },
        } : {
          question: { type: 'string', description: 'Task or question for the configured vision helper.' },
          image_mode: { type: 'string', enum: ['auto', 'description'] },
        }),
      },
      required: supportsVision ? [] : ['question'],
      additionalProperties: false,
    },
  },
});

/** Specialize image tools for the model that will actually execute this run. */
export function imageToolSchema<T extends ToolDefinition>(definition: T, supportsVision: boolean): T {
  const name = definition.function.name;
  // A subagent may inherit either variant from its parent. Build for the executing model.
  if (name === 'describe_image') return { ...definition, function: buildDescribeImageTool(supportsVision).function };
  if (name !== 'suggest_widget' && name !== 'inspect_ui') return definition;
  const parameters = definition.function.parameters;
  const properties = { ...parameters.properties };
  const required = [...parameters.required ?? []].filter(key => key !== 'question');
  if (supportsVision) { delete properties.question; delete properties.image_mode; }
  else {
    // A non-vision subagent can inherit a vision parent's tool catalog.
    properties.question = { type: 'string', description: 'Task or question for the configured vision helper.' };
    properties.image_mode = { type: 'string', enum: ['auto', 'description'] };
  }
  return { ...definition, function: { ...definition.function, parameters: { ...parameters, properties, required } } };
}
