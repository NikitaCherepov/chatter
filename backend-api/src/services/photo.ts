import { sendMessageThroughAi } from './ai.js';
import { getUserById } from './chats.js';
import { saveChatPhotos } from './media-assets.js';
import {
  areImageAttachmentsAllowedForPlan,
  MAX_IMAGE_ATTACHMENTS_PER_REQUEST,
  MAX_IMAGE_ATTACHMENTS_TOTAL_BYTES,
} from './plan-limits.js';

const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

export const runPhotoAnalyzeTurn = async (
  userId: number,
  imageBase64: string,
  imageMimeType: string,
  caption: string,
  chatId?: number,
  options?: {
    userTelegramChatId?: number | null;
    userTelegramMessageId?: number | null;
    extraImages?: Array<{ base64: string; mimeType: string }>;
  }
) => {
  const user = getUserById(userId);
  if (!user) throw new Error('user_not_found');

  const normalizedImage = `${imageBase64 || ''}`.trim();
  if (!normalizedImage) throw new Error('empty_image');

  const imageBuffer = Buffer.from(normalizedImage, 'base64');
  if (!imageBuffer.length) throw new Error('empty_image');
  if (imageBuffer.length > MAX_IMAGE_BYTES) throw new Error('image_too_large');

  if (!areImageAttachmentsAllowedForPlan(user.plan, user.is_admin === 1)) throw new Error('images_not_allowed_for_plan');

  const extraImages = (options?.extraImages ?? [])
    .filter(img => img.base64)
    .map(img => {
      const buf = Buffer.from(img.base64, 'base64');
      if (!buf.length || buf.length > MAX_IMAGE_BYTES) return null;
      return { base64: img.base64, mimeType: img.mimeType || 'image/jpeg' };
    })
    .filter((img): img is { base64: string; mimeType: string } => img !== null);

  if (1 + extraImages.length > MAX_IMAGE_ATTACHMENTS_PER_REQUEST) {
    throw new Error(`too_many_images_max_${MAX_IMAGE_ATTACHMENTS_PER_REQUEST}`);
  }

  const totalImageBytes = imageBuffer.length + extraImages.reduce(
    (total, image) => total + Buffer.byteLength(image.base64, 'base64'),
    0,
  );
  if (totalImageBytes > MAX_IMAGE_ATTACHMENTS_TOTAL_BYTES) {
    throw new Error('image_payload_too_large');
  }

  const allImages = [
    { base64: normalizedImage, mimeType: `${imageMimeType || 'image/jpeg'}`.trim() || 'image/jpeg' },
    ...extraImages
  ];

  const chatPhotos = await saveChatPhotos(userId, allImages).catch(err => {
    console.error('[photo] failed to save chat photos:', err);
    return { images: allImages };
  });

  const userPrompt = `${caption || ''}`.trim() || '';
  const result = await sendMessageThroughAi(userId, userPrompt, chatId, {
    ...chatPhotos,
    persistUserText: caption ? `[Фото${allImages.length > 1 ? ` (${allImages.length} шт)` : ''}] ${caption}` : `[Фото${allImages.length > 1 ? ` (${allImages.length} шт)` : ''}]`,
    userTelegramChatId: options?.userTelegramChatId ?? null,
    userTelegramMessageId: options?.userTelegramMessageId ?? null,
  });

  return result;
};
