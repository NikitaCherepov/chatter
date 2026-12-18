export const DEFAULT_MAX_IMAGE_ATTACHMENTS_TOTAL_BYTES = 32 * 1024 * 1024;

const MAX_SOURCE_IMAGE_BYTES = 50 * 1024 * 1024;
const MAX_INSPECTION_DIMENSION = 2048;
const MAX_UPLOAD_DIMENSION = 4096;
const MAX_PREPARED_IMAGE_BYTES = 8 * 1024 * 1024;

export type PreparedImage = {
  file: File;
  preview: string;
  base64: string;
  mime_type: string;
  size_bytes: number;
};

const blobToBase64 = (blob: Blob): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => {
    const value = `${reader.result || ''}`;
    resolve(value.split(',')[1] || value);
  };
  reader.onerror = reject;
  reader.readAsDataURL(blob);
});

const canvasToBlob = (
  canvas: HTMLCanvasElement,
  type: string,
  quality: number,
): Promise<Blob> => new Promise((resolve, reject) => {
  canvas.toBlob(
    (blob) => blob ? resolve(blob) : reject(new Error('image_encode_failed')),
    type,
    quality,
  );
});

type ImageRegion = { x: number; y: number; width: number; height: number };

async function renderRegion(bitmap: ImageBitmap, rect: ImageRegion, limit: number) {
  const scale = Math.min(1, limit / Math.max(rect.width, rect.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(rect.width * scale));
  canvas.height = Math.max(1, Math.round(rect.height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw Error('image_canvas_unavailable');
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, rect.x, rect.y, rect.width, rect.height, 0, 0, canvas.width, canvas.height);
  return { width: canvas.width, height: canvas.height, image_base64: await blobToBase64(await canvasToBlob(canvas, 'image/png', 1)) };
}

/** Decode the approved file once and send only rendered pixels, never the original file or its metadata. */
export async function prepareImageForInspection(source: ArrayBuffer, crop?: ImageRegion) {
  const bitmap = await createImageBitmap(new Blob([source]));
  try {
    const original = { width: bitmap.width, height: bitmap.height };
    if (original.width * original.height > 64 * 1024 * 1024) throw Error('image_dimensions_too_large');
    const full = { x: 0, y: 0, ...original };
    if (crop) {
      const { x, y, width, height } = crop;
      if (![x, y, width, height].every(Number.isSafeInteger) || x < 0 || y < 0 || width < 1 || height < 1
        || x + width > original.width || y + height > original.height)
        throw Error(`crop_out_of_bounds (original: ${original.width}x${original.height})`);
    }
    const image = await renderRegion(bitmap, crop ?? full, MAX_INSPECTION_DIMENSION);
    const overview = crop ? await renderRegion(bitmap, full, 720) : undefined;
    return { ...image, mime_type: 'image/png', original, crop, overview_base64: overview?.image_base64 };
  } finally {
    bitmap.close();
  }
}

export async function prepareImageForUpload(file: File): Promise<PreparedImage> {
  if (file.size > MAX_SOURCE_IMAGE_BYTES) {
    throw new Error('image_source_too_large');
  }

  const bitmap = await createImageBitmap(file);
  try {
    const longest = Math.max(bitmap.width, bitmap.height);
    let preparedBlob: Blob = file;
    if (longest > MAX_UPLOAD_DIMENSION || file.size > MAX_PREPARED_IMAGE_BYTES) {
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d');
      if (!context) throw new Error('image_canvas_unavailable');
      // Always resample from the source. Reduce dimensions before sacrificing quality.
      let scale = Math.min(1, MAX_UPLOAD_DIMENSION / longest);
      do {
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        context.imageSmoothingQuality = 'high';
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        preparedBlob = await canvasToBlob(canvas, 'image/webp', 0.9);
        scale *= 0.8;
      } while (preparedBlob.size > MAX_PREPARED_IMAGE_BYTES && scale * longest >= 1);
      if (preparedBlob.size > MAX_PREPARED_IMAGE_BYTES) throw new Error('image_encode_failed');
    }
    const mimeType = preparedBlob.type || file.type || 'image/webp';
    const preparedFile = preparedBlob instanceof File
      ? preparedBlob
      : new File([preparedBlob], file.name.replace(/(\.[^.]+)?$/, '.webp'), { type: mimeType, lastModified: file.lastModified });

    return {
      file: preparedFile,
      preview: URL.createObjectURL(preparedBlob),
      base64: await blobToBase64(preparedBlob),
      mime_type: mimeType,
      size_bytes: preparedBlob.size,
    };
  } finally {
    bitmap.close();
  }
}
