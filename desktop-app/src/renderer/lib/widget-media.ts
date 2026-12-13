import type { AppearanceImageRequest, AppearanceShellState } from '../../main/appearance-shell-types';
import type { appearanceImageRequestAllowed } from './appearance-media';

type ImageRequest = Omit<AppearanceImageRequest, 'id' | 'requestId'>;
type ImageEntry = {
  owner: string;
  request: ImageRequest;
  controller: AbortController;
  source: string;
  bytes: number;
  ready: Promise<string>;
  complete: (source: string) => void;
};

const maxImageBytes = 16 * 1024 * 1024;
const maxCacheBytes = 64 * 1024 * 1024;
const imageMimeType = /^image\/(png|jpeg|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon)$/;

async function loadImage(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal, credentials: 'omit', cache: 'no-store', redirect: 'error' });
  const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
  if (!response.ok || !response.body || !imageMimeType.test(mime)
    || Number(response.headers.get('content-length')) > maxImageBytes) {
    await response.body?.cancel();
    return null;
  }
  const reader = response.body.getReader();
  const chunks: BlobPart[] = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return new Blob(chunks, { type: mime });
    bytes += value.byteLength;
    if (bytes > maxImageBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(Uint8Array.from(value));
  }
}

/**
 * Same authorization policy as shell previews. Authenticated URLs stay on the
 * renderer side; the widget only receives the resulting Blob URL.
 */
export function createWidgetMediaSources({
  isAllowed,
  getState,
  onChange,
  resolveImageUrl,
  resolvePendingImage,
}: {
  isAllowed: typeof appearanceImageRequestAllowed;
  getState: () => AppearanceShellState | undefined;
  onChange: () => void;
  resolveImageUrl: (url: string, width?: number) => string;
  resolvePendingImage?: (id: string) => string | null;
}) {
  const entries = new Map<string, ImageEntry>();
  const queue: ImageEntry[] = [];
  let disposed = false, loading = 0, cachedBytes = 0;

  function isCurrent(entry: ImageEntry, state: AppearanceShellState | undefined) {
    return !disposed && !entry.controller.signal.aborted && state?.scopeId === entry.owner
      && isAllowed(state, entry.request);
  }

  function remove(entry: ImageEntry) {
    entry.controller.abort();
    if (entry.source) URL.revokeObjectURL(entry.source);
    cachedBytes -= entry.bytes;
    entry.source = '';
    entry.bytes = 0;
    entry.complete('');
  }

  function pump() {
    while (!disposed && loading < 4 && queue.length) {
      const entry = queue.shift()!;
      if (!isCurrent(entry, getState())) {
        entry.complete('');
        continue;
      }
      loading++;
      const { url, width } = entry.request;
      const signal = AbortSignal.any([entry.controller.signal, AbortSignal.timeout(20_000)]);
      void Promise.resolve()
        .then(() => isCurrent(entry, getState())
          ? loadImage(resolveImageUrl(url, width || undefined), signal)
          : null)
        .then(blob => {
          if (!blob?.size || signal.aborted || cachedBytes + blob.size > maxCacheBytes
            || !isCurrent(entry, getState())) return;
          entry.source = URL.createObjectURL(blob);
          entry.bytes = blob.size;
          cachedBytes += entry.bytes;
          onChange();
        })
        .catch(() => {})
        .finally(() => {
          entry.complete(entry.source);
          loading--;
          pump();
        });
    }
  }

  function allowedRequest(messageId: number, url: string, width: number) {
    const state = getState();
    const chatId = state?.activeChatId;
    const message = state?.messages.find(item => item.id === messageId);
    if (disposed || !state?.scopeId || !chatId || !message || typeof url !== 'string' || !url || url.length > 8192) return;
    const request = { chatId, messageId, variantIndex: message.variantIndex, url, width };
    if (isAllowed(state, request)) return { owner: state.scopeId, request };
  }

  function imageEntry(messageId: number, url: string, width: number): ImageEntry | string {
    const allowed = allowedRequest(messageId, url, width);
    if (!allowed) return '';
    // External and optimistic image URLs already belong to this visible message.
    if (!url.startsWith('/')) return url;
    const key = JSON.stringify(allowed);
    const existing = entries.get(key);
    if (existing) return existing;
    if (entries.size >= 64) return '';
    let complete!: (source: string) => void;
    const ready = new Promise<string>(resolve => { complete = resolve; });
    const entry = { ...allowed, controller: new AbortController(), source: '', bytes: 0, ready, complete };
    entries.set(key, entry);
    queue.push(entry);
    pump();
    return entry;
  }

  function imageSource(messageId: number, url: string, width: number) {
    const entry = imageEntry(messageId, url, width);
    return typeof entry === 'string' ? entry : entry.source;
  }

  return {
    api: {
      imageSource: (messageId: number, url: string, width = 560) =>
        imageSource(messageId, url, Math.max(64, Math.min(1600, Math.round(Number(width) || 560)))),
      fullImageSource: (messageId: number, url: string) => imageSource(messageId, url, 0),
      canResolveImageSource: (messageId: number, url: string) => Boolean(allowedRequest(messageId, url, 0)),
      async waitForFullImageSource(messageId: number, url: string) {
        const entry = imageEntry(messageId, url, 0);
        if (typeof entry === 'string') return entry;
        await entry.ready;
        return isCurrent(entry, getState()) ? entry.source : '';
      },
      pendingAttachmentSource(id: string) {
        const state = getState(), chatId = state?.activeChatId;
        if (disposed || !state?.scopeId || !chatId || !/^[a-zA-Z0-9-]{1,100}$/.test(id)) return '';
        const request = { chatId, messageId: 0, variantIndex: 0, url: 'pending:' + id, pendingId: id };
        if (!isAllowed(state, request)) return '';
        const source = resolvePendingImage?.(id);
        if (source?.startsWith('blob:')) return source;
        const [prefix, data] = source?.split(',', 2) ?? [];
        return prefix?.endsWith(';base64') && imageMimeType.test(prefix.slice(5, -7))
          && data && data.length <= Math.ceil(maxImageBytes / 3) * 4 ? source ?? '' : '';
      },
    },
    prune() {
      const current = getState();
      for (const [key, entry] of entries) if (!isCurrent(entry, current)) {
        remove(entry);
        entries.delete(key);
      }
      for (let index = queue.length - 1; index >= 0; index--) {
        if (queue[index].controller.signal.aborted) queue.splice(index, 1);
      }
    },
    dispose() {
      disposed = true;
      for (const entry of entries.values()) remove(entry);
      entries.clear();
      queue.length = 0;
    },
  };
}
