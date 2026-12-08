import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { nativeImage } from 'electron';

/** Called only after the shared PC file-read approval. No shell or network access. */
export async function readLocalImage(filePath: string) {
  if (!path.isAbsolute(filePath) || filePath.includes('\0')) throw Error('absolute_image_path_required');
  const file = await fs.open(filePath, 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile()) throw Error('not_a_file');
    if (stat.size > 20 * 1024 * 1024) throw Error('image_too_large');
    // Bound the read even if another process grows the file after stat().
    const buffer = Buffer.alloc(Math.min(stat.size + 1, 20 * 1024 * 1024 + 1));
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    if (bytesRead > 20 * 1024 * 1024 || bytesRead > stat.size) throw Error('image_file_changed');
    const bytes = buffer.subarray(0, bytesRead);
    const raster = bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
      || bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
      || bytes.subarray(0, 6).toString() === 'GIF87a' || bytes.subarray(0, 6).toString() === 'GIF89a'
      || bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP';
    if (!raster) throw Error('unsupported_image_format');
    let image = nativeImage.createFromBuffer(bytes);
    if (image.isEmpty()) throw Error('invalid_image');
    const size = image.getSize();
    if (size.width * size.height > 64 * 1024 * 1024) throw Error('image_dimensions_too_large');
    const scale = Math.min(1, 2048 / Math.max(size.width, size.height));
    if (scale < 1) image = image.resize({ width: Math.max(1, Math.round(size.width * scale)), height: Math.max(1, Math.round(size.height * scale)) });
    return { image_base64: image.toPNG().toString('base64'), mime_type: 'image/png', ...image.getSize() };
  } finally { await file.close(); }
}
