import type { UserRecord } from '../../types.js';
import type { DirectToolImage, ImageCrop, ImageView } from './image-input.js';

export interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: {
      type: 'object';
      properties: Record<string, any>;
      additionalProperties?: boolean;
      required?: string[];
    };
  };
}

export type LocalImage = {
  image_base64: string; mime_type: string;
  original?: { width: number; height: number }; crop?: ImageCrop; overview_base64?: string;
};

export interface ToolContext {
  userId: number;
  user?: UserRecord;
  billingUser?: UserRecord;
  chatId?: number;
  originMessageCursor?: number;
  timezoneOffset: number;
  signal?: AbortSignal;
  /**
   * Per-request side channel for generated images. Base64 payloads are pushed
   * here instead of being returned in the tool result, so the LLM context is
   * not flooded with megabytes of base64. Consumed by the response pipeline.
   */
  generatedImages?: Array<{ image_base64: string; image_url?: string; prompt_used: string }>;
  userImages?: Array<{ base64: string; mimeType: string; localUrl?: string }>;
  currentModelSupportsVision?: boolean;
  /** Shares read_file's PC permission; never reads a path on the server. */
  readLocalImage?: (filePath: string, crop?: ImageCrop) => Promise<LocalImage>;
  onImageViews?: (views: ImageView[]) => Promise<void> | void;
  directImageSink?: { items: DirectToolImage[] };
  runVisionCompletion?: (request: Record<string, unknown>) => Promise<{
    response?: { choices?: Array<{ message?: { content?: string | null } }> };
  }>;
}

export interface Tool<TContext extends ToolContext = ToolContext> {
  definition: ToolDefinition;
  handler: (args: Record<string, any>, context: TContext) => Promise<string>;
}
