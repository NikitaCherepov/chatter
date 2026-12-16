import { Lexer } from 'marked';

export type ReasoningBlock = { start: number; text: string };
export type ReasoningPages = { source: string; blocks: ReasoningBlock[] };

// Keep references and Chatter containers spanning multiple blocks in one document.
const sharedMarkup = /^ {0,3}\[[^\]\n]+\]:|<\/?(?:grid|flex|box)\b|layout:(?:gallery|side)/m;
const pageSize = 1400;

// Skip parsing only for a single plain paragraph, including no ordered list or GFM link.
export function isPlainReasoning(text: string) {
  return text.length >= 4000 && !/^(?: {4}| {0,3}\d{1,9}\.(?: |$))|www\./i.test(text)
    && /^[\p{L}\p{M}\p{N} .,!?…—«»]+$/u.test(text);
}

/** Split only at top-level Markdown boundaries. The normal renderer still owns formatting. */
export function reasoningPages(source: string, previous?: ReasoningPages): ReasoningPages {
  if (source.includes('\r')) source = source.replace(/\r\n?/g, '\n');
  if (previous?.source === source) return previous;
  const single = () => ({ source, blocks: [{ start: 0, text: source }] });
  if (source.length < pageSize || !source.includes('\n\n') || sharedMarkup.test(source)) return single();

  // The final list, table or fence may still grow. Re-lex only that page on append.
  const blocks = previous && source.startsWith(previous.source) ? previous.blocks.slice(0, -1) : [];
  const last = blocks.at(-1);
  let start = last ? last.start + last.text.length : 0;
  let offset = start;
  try {
    for (const token of new Lexer().blockTokens(source.slice(start))) {
      // Some extensions normalize their raw source. Never guess offsets in that case.
      if (!source.startsWith(token.raw, offset)) return single();
      offset += token.raw.length;
      if (offset - start < pageSize || offset === source.length || !token.raw.endsWith('\n\n')) continue;
      blocks.push({ start, text: source.slice(start, offset) });
      start = offset;
    }
  } catch {
    return single();
  }
  blocks.push({ start, text: source.slice(start) });
  return { source, blocks };
}
