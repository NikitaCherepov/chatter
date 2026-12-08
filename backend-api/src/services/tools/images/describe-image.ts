import { materializeAssetInput } from '../../response-attachments.js';
import type { Tool, ToolDefinition } from '../types.js';
import { inspectImages } from './inspect-images.js';

export const buildDescribeImageTool = (): ToolDefinition => ({
  type: 'function',
  function: {
    name: 'describe_image',
    description: 'Inspect an image from a web URL, chat history, or an absolute file_path on the connected user PC. Local images use the same permission/confirmation as read_file. Vision-capable models receive pixels directly to continue the current task; otherwise the configured vision helper returns an analysis. DO NOT call if the image is already visible in your context.',
    parameters: {
      type: 'object',
      properties: {
        question: {
          type: 'string',
          description: 'Specific task or question (e.g.: "Describe the image", "Read the text").',
        },
        image_url: {
          type: 'string',
          description: 'Exact public URL or stored relative /api/v1/images/... URL of the image to analyze.',
        },
        file_path: { type: 'string', description: 'Absolute image path on the user PC. Use instead of image_url; do not run a shell command to read it.' },
        image_mode: { type: 'string', enum: ['auto', 'direct', 'description'] },
      },
      required: ['question'],
      additionalProperties: false,
    },
  },
});

export const describeImageTool: Tool = {
  definition: buildDescribeImageTool(),
  handler: async (args, context) => {
    const question: string = typeof args.question === 'string' ? args.question.trim() : '';
    const imageUrl: string | undefined = typeof args.image_url === 'string' ? args.image_url.trim() || undefined : undefined;
    const filePath = typeof args.file_path === 'string' ? args.file_path.trim() : '';
    if (filePath && imageUrl) return JSON.stringify({ status: 'error', message: 'Specify file_path or image_url, not both.' });
    if (args.image_mode !== undefined && !['auto', 'direct', 'description'].includes(args.image_mode)) return JSON.stringify({ status: 'error', message: 'invalid_image_mode' });
    if (args.image_mode === 'direct' && (!context.currentModelSupportsVision || !context.directImageSink)) return JSON.stringify({ status: 'error', message: 'direct_image_view_unavailable' });

    const direct = args.image_mode !== 'description' && context.currentModelSupportsVision;
    if (!direct && !question) return JSON.stringify({ status: 'error', message: 'question is required for the vision helper.' });

    try {
      type ImgData = { base64: string; mimeType: string };
      let imagesToAnalyze: ImgData[] = [];

      let localUrl: string | undefined;
      if (filePath) {
        if (!context.readLocalImage) throw Error('local_image_read_unavailable');
        const image = await context.readLocalImage(filePath);
        imagesToAnalyze = [{ base64: image.image_base64, mimeType: image.mime_type }];
      } else if (imageUrl) {
        const materialized = await materializeAssetInput(context.userId, { url: imageUrl, retention: 'temporary' });
        if (materialized.kind !== 'image') {
          return JSON.stringify({ status: 'error', message: 'The supplied reference is not an image.' });
        }
        localUrl = materialized.localUrl;
        imagesToAnalyze = [{ base64: materialized.buffer.toString('base64'), mimeType: materialized.mimeType }];
      } else if (context.userImages && context.userImages.length > 0) {
        // From current request
        imagesToAnalyze = context.userImages;
      }

      if (imagesToAnalyze.length === 0) {
        return JSON.stringify({ status: 'error', message: 'Image is unavailable. It may have been deleted or not yet saved.' });
      }
      const result = await inspectImages(imagesToAnalyze.map(image => ({ ...image, localUrl })), direct ? '' : question, args.image_mode, context);
      return JSON.stringify({ ...result,
        ...(result.status === 'loaded_for_direct_view' ? { image_url: localUrl ?? imageUrl ?? null } : {}), ...(filePath ? { file_path: filePath } : {}) });
    } catch (err: any) {
      const message = err?.message || String(err);
      if (message.startsWith('rejected_by_user')) return JSON.stringify({ status: 'rejected', message: 'User rejected local image access.',
        ...(message.includes(':') ? { user_comment: message.slice(message.indexOf(':') + 1).trim() } : {}) });
      if (message === 'file_read_confirmation_required') return JSON.stringify({ status: 'rejected', message: 'Local image access requires user confirmation; unavailable in this background run.' });
      if (message === 'operation_cancelled') return JSON.stringify({ status: 'cancelled', message: 'Local image access was cancelled.' });
      return JSON.stringify({ status: 'error', message: `Image analysis error: ${err?.message || String(err)}` });
    }
  },
};
