import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import type { Request, Result } from './attachment-reader.js';
import { MAX_EXTRACTED_TEXT_CHARS } from './attachment-storage.js';
import { parseOfficeDocument, TEXT_EXTENSIONS } from './document-parser.js';

const pageSize = 12000;
type Source = { pdf?: boolean; total: number; get: (n: number) => Promise<string> };
let source: Source | undefined;
const cache = new Map<number, string>();
async function open(filepath: string, name: string): Promise<Source> {
  const ext = path.extname(name).slice(1).toLowerCase();
  if (ext === 'pdf') {
    const { PDFParse } = await import('pdf-parse');
    const pdf = new PDFParse({
      url: pathToFileURL(filepath).href,
      disableAutoFetch: true,
      disableStream: true,
      isEvalSupported: false,
    });
    const total = (await pdf.getInfo()).total;
    return { total, pdf: true, get: async (n) => (await pdf.getText({ partial: [n] })).pages[0]?.text || '' };
  }
  if (TEXT_EXTENSIONS.has(ext)) {
    const file = await fs.open(filepath, 'r');
    const { size } = await file.stat();
    // Shift both sides of UTF-8 boundaries to the next leading byte.
    return {
      total: Math.ceil(size / pageSize),
      async get(n) {
        const buffer = Buffer.alloc(pageSize + 3);
        const { bytesRead } = await file.read(buffer, 0, buffer.length, (n - 1) * pageSize);
        function boundary(i: number) {
          while (i < bytesRead && (buffer[i] & 192) === 128) i++;
          return i;
        }
        return buffer.toString('utf8', boundary(0), boundary(Math.min(pageSize, bytesRead)));
      },
    };
  }
  // Office parsers need the archive. Keep it out of the server heap.
  const text = await parseOfficeDocument(filepath, ext, true);
  return {
    total: Math.max(1, Math.ceil(text.length / pageSize)),
    get: async (n) => text.slice((n - 1) * pageSize, n * pageSize),
  };
}

async function page(src: Source, n: number) {
  const hit = cache.get(n);
  if (hit !== undefined) return hit;
  const text = await src.get(n);
  if (text.length <= 100000) {
    if (cache.size >= 64) cache.delete(cache.keys().next().value);
    cache.set(n, text);
  }
  return text;
}

async function run(
  src: Source,
  { page: start, query, limit = 5, offset = 0, auto }: Request,
): Promise<Result> {
  const total_pages = src.total;
  if (start > total_pages) return { status: 'page_out_of_range', total_pages };
  if (auto) {
    let text = '';
    for (let n = 1; n <= total_pages; n++) {
      text += (n === 1 ? '' : '\n\n') + (await page(src, n));
      if (text.length > MAX_EXTRACTED_TEXT_CHARS) return { status: 'on_demand', total_pages };
    }
    return { status: 'ok', text, total_pages };
  }
  if (!query) {
    const text = await page(src, start);
    const end = offset + pageSize;
    return {
      status: !text.trim() ? 'no_text_on_page' : offset >= text.length ? 'offset_out_of_range' : 'ok',
      page: start,
      total_pages,
      text: text.slice(offset, end),
      next_offset: end < text.length ? end : undefined,
      next_page: start < total_pages ? start + 1 : undefined,
    };
  }
  const matches: Result['matches'] = [];
  const needle = query.toLowerCase();
  const until = Date.now() + 10000;
  for (let n = start; n <= total_pages; n++) {
    if (n - start >= 256 || Date.now() > until) return { status: 'ok', total_pages, matches, next_page: n };
    const text = await page(src, n);
    const next =
      !src.pdf && n < total_pages && needle.length > 1
        ? (await page(src, n + 1)).slice(0, needle.length - 1)
        : '';
    const haystack = (text + next).toLowerCase();
    let index = haystack.indexOf(needle, n === start ? offset : 0);
    while (index !== -1 && index < text.length) {
      const end = index + needle.length;
      matches.push({
        page: n,
        offset: index,
        snippet: (text + next).slice(Math.max(0, index - 240), end + 240),
      });
      if (matches.length >= limit)
        return { status: 'ok', total_pages, matches, next_page: n, next_offset: end };
      index = haystack.indexOf(needle, end);
    }
  }
  return { status: 'ok', total_pages, matches };
}

// Account for native buffers as well as the V8 heap cap set at fork.
setInterval(() => {
  if (process.memoryUsage.rss() > 384 * 1024 ** 2) process.exit(1);
}, 250).unref();
process.on('disconnect', () => process.exit(0));
process.on('message', async ({ filepath, name, request }) => {
  try {
    source ??= await open(filepath, name);
    process.send!(await run(source, request));
  } catch (e) {
    const status = e?.name === 'PasswordException' ? 'password_required' : 'document_unreadable';
    process.send!({ status });
  }
});
