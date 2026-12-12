import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { MessageImage } from './api';
import { prepareMessageAccents } from './message-accents';
import { remarkLocalFileLinks, transformMessageLink } from './message-links';

/** Let the Markdown parser resolve references and ignore examples in code or raw HTML. */
export function collectMarkdownReferences(text: string, images: Set<string>, links?: Set<string>) {
  ReactMarkdown({
    children: text,
    remarkPlugins: [remarkGfm, remarkLocalFileLinks],
    urlTransform(url, key, node) {
      const value = transformMessageLink(url, key, node);
      if (value && key === 'src' && node.tagName === 'img') images.add(value);
      if (value && key === 'href' && node.tagName === 'a') links?.add(value);
      return value;
    },
  });
}

// Width and authentication parameters do not identify a different stored image.
const imageKey = (url: string) => url.startsWith('/api/v1/images/') ? url.split(/[?#]/, 1)[0] : url;

/** Presentation only. Keep the original attachments for the gallery and image viewer. */
export function messageImageAttachments(images: MessageImage[], role?: string, answer = '') {
  if (!images.length || role !== 'assistant') return images;
  const shown = new Set<string>();
  if (answer.includes('![')) {
    const inline = new Set<string>();
    collectMarkdownReferences(prepareMessageAccents(answer), inline);
    for (const url of inline) shown.add(imageKey(url));
  }
  return images.filter(image => {
    const key = imageKey(image.url);
    if (shown.has(key)) return false;
    shown.add(key);
    return true;
  });
}
