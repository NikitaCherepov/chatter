import * as fs from 'node:fs/promises';
import * as path from 'node:path';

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
    // Decode in the trusted renderer so EXIF orientation matches displayed images.
    return { source: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytesRead) };
  } finally { await file.close(); }
}
