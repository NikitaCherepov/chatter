export type ConversationPlayback = { stream_id: string; heard_text: string };

function cleanSpeechText(raw: string): string {
  let t = raw;
  t = t.replace(/!\[[^\]]*\]\([^)]*\)/g, '');
  t = t.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  t = t.replace(/(\*{1,3}|_{1,3})(.*?)\1/g, '$2');
  t = t.replace(/```[\s\S]*?```/g, '');
  t = t.replace(/`([^`]+)`/g, '$1');
  t = t.replace(/^#{1,6}\s+/gm, '');
  // Give unpunctuated Markdown list items a spoken boundary before folding newlines.
  t = t.replace(/([^\s.!?…。！？:;])[ \t]*\r?\n(?=[ \t]*[-+*][ \t]+\S)/gu, '$1.\n')
    .replace(/^[ \t]*[-+*][ \t]+/gm, '');
  t = t.replace(/([.!?…。！？]["»”’)\]]*)[ \t]*\n(?:[ \t]*\n)+/gu, '$1 ')
    .replace(/\n{2,}/g, '. ').replace(/\n/g, ' ').replace(/\s+/g, ' ').trim();
  return t;
}

export function validateConversationPlayback(playback: ConversationPlayback, intermediates: unknown, finalText: unknown): ConversationPlayback | undefined {
  const raw = [...(Array.isArray(intermediates) ? intermediates : []), finalText]
    .filter((text): text is string => typeof text === 'string');
  const compare = (text: string) => text.replace(/([。！？]["»”’）]*) +/gu, '$1');
  const generated = compare(raw.map(cleanSpeechText).filter(Boolean).join(' '));
  const heard = playback.heard_text.trim();
  if (generated.startsWith(compare(heard))) return { ...playback, heard_text: heard };
}
export function conversationPlayback(value: unknown): ConversationPlayback | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const { stream_id, heard_text } = value as Partial<ConversationPlayback>;
  if (typeof stream_id !== 'string' || !stream_id || stream_id.length > 100 || typeof heard_text !== 'string') return undefined;
  return { stream_id, heard_text: heard_text.slice(0, 12_000) };
}
