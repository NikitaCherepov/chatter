import { materializeAssetInput } from '../../response-attachments.js';
import type { ImageCrop, ImageView } from '../image-input.js';
import type { LocalImage, Tool } from '../types.js';
import { inspectImages } from './inspect-images.js';
import { buildDescribeImageTool } from './tool-schema.js';

export { buildDescribeImageTool };

function readCrop({ x, y, width, height }: Record<string, unknown>): ImageCrop | undefined {
  const values = [x, y, width, height];
  if (values.every(value => value === undefined)) return;
  if (!values.every(Number.isSafeInteger) || Number(x) < 0 || Number(y) < 0 || Number(width) < 1 || Number(height) < 1)
    throw Error('Provide x, y, width and height together as integers (x,y >= 0; width,height >= 1).');
  return { x, y, width, height } as ImageCrop;
}

// Overviews stay private to the work log. The prepared crop is shared without re-encoding.
async function thumbnail(userId: number, base64: string) {
  const { saveImageAsset } = await import('../../media-assets.js');
  const sharp = (await import('sharp')).default;
  const data = await sharp(Buffer.from(base64, 'base64'), { limitInputPixels: 64 * 1024 * 1024 })
    .autoOrient().resize(720, 720, { fit: 'inside', withoutEnlargement: true }).webp().toBuffer();
  return saveImageAsset({ userId, data, kind: 'inspection', retention: 'temporary' });
}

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
      const crop = readCrop(args);
      let pc: LocalImage | undefined;
      type ImgData = { base64: string; mimeType: string };
      let imagesToAnalyze: ImgData[] = [];

      let localUrl: string | undefined;
      let chatPhoto = false;
      let preview: { width: number; height: number } | undefined;
      if (filePath) {
        if (/^(?:\/api\/v1\/images\/|\/uploads\/|https?:\/\/)/i.test(filePath))
          throw Error('Use image_url for this image. file_path is for local PC files only.');
        if (!context.readLocalImage) throw Error('local_image_read_unavailable');
        pc = await context.readLocalImage(filePath, crop);
        const actual = pc.crop;
        if (crop && (!pc.original || !actual || actual.x !== crop.x || actual.y !== crop.y
          || actual.width !== crop.width || actual.height !== crop.height))
          throw Error('desktop_image_crop_unavailable: update Chatter Desktop to inspect local regions');
        imagesToAnalyze = [{ base64: pc.image_base64, mimeType: pc.mime_type }];
      } else if (imageUrl) {
        const materialized = await materializeAssetInput(context.userId, { url: imageUrl, retention: 'temporary' });
        if (materialized.kind !== 'image') {
          return JSON.stringify({ status: 'error', message: 'The supplied reference is not an image.' });
        }
        localUrl = materialized.localUrl;
        chatPhoto = materialized.mediaAsset?.kind === 'user_photo';
        imagesToAnalyze = [{ base64: materialized.buffer.toString('base64'), mimeType: materialized.mimeType }];
      } else if (context.userImages && context.userImages.length > 0) {
        if (crop && context.userImages.length !== 1) throw Error('Specify one image_url to crop a single attachment.');
        imagesToAnalyze = context.userImages;
        if (context.userImages.length === 1) localUrl = context.userImages[0].localUrl;
        chatPhoto = !!localUrl;
      }

      if (imagesToAnalyze.length === 0) {
        return JSON.stringify({ status: 'error', message: 'Image is unavailable. It may have been deleted or not yet saved.' });
      }
      let sizes: Array<{ width: number; height: number }> = [];
      let detail: import('../../media-assets.js').SavedMediaAsset | undefined;
      const result = await inspectImages(imagesToAnalyze.map(image => ({ ...image, localUrl })), direct ? '' : question, args.image_mode, context, {
        crop: pc ? undefined : crop, chatPhoto,
        async prepared(images) {
          if (chatPhoto) preview = images[0].preview;
          sizes = images.map(({ width, height }) => pc?.original ?? { width, height });
          if (crop) {
            try {
              const { saveImageAsset } = await import('../../media-assets.js');
              detail = await saveImageAsset({ userId: context.userId, data: images[0].base64, kind: 'inspection_crop', retention: 'temporary' });
            } catch { /* Analysis can still succeed without a shareable URL. */ }
          }
          if (!context.onImageViews) return;
          const views: ImageView[] = [];
          for (const [i, image] of images.entries()) {
            try {
              const source = pc?.overview_base64 ?? (crop && !pc ? imagesToAnalyze[i].base64 : image.base64);
              const overview = localUrl ? undefined : await thumbnail(context.userId, source);
              const url = localUrl ?? overview?.url;
              if (!url) continue;
              views.push({ ...sizes[i], url, crop: pc ? crop : image.crop, expires_at: overview?.expires_at,
                detail_url: detail?.url, detail_expires_at: detail?.expires_at });
            } catch { /* A missing preview must not block analysis. */ }
          }
          if (views.length) await context.onImageViews(views);
        },
      });
      return JSON.stringify({ ...result, ...(filePath ? { file_path: filePath } : { image_url: localUrl ?? null }),
        ...(crop && (detail ? {
          crop_url: detail.url, crop_expires_at: detail.expires_at,
          message: 'To show this region in chat, use ![Fragment](' + detail.url + ') directly. No attachment, generation or shell needed.',
        } : { crop_url: null, message: 'Crop viewed but temporary storage failed. Do not regenerate it.' })),
        ...(sizes.length === 1 ? { original: sizes[0], preview, crop } : { originals: sizes }) });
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
