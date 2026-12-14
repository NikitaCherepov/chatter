import type { TranscriptCue, TranscriptFormat } from '../../main/voice-transcription-contract';
export type { TranscriptCue, TranscriptFormat };
export const transcriptFormats = ['txt', 'docx', 'md', 'srt', 'vtt', 'json'] as const satisfies readonly TranscriptFormat[];

export type TranscriptHighlight = { from: number; to: number; index: number };

export function findTranscript(cues: TranscriptCue[], query: string) {
  const starts: number[] = [];
  const highlights = new Map<number, TranscriptHighlight[]>();
  if (!query.trim()) return { query, starts, highlights };

  // Match a phrase across timecodes, then split its highlight back into the original cues.
  const phrase = query.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/(?<=[\p{L}\p{N}])\s+(?=[\p{L}\p{N}])/gu, '[\\s.,;:!?…«»"—–]+')
    .replace(/\s+/g, '\\s+').replace(/[её]/giu, '[её]');
  const text = cues.map(cue => cue.text).join(' ');
  let cue = 0, offset = 0;
  for (const match of text.matchAll(new RegExp(phrase, 'giu'))) {
    const from = match.index!;
    const to = from + match[0].length;
    while (offset + cues[cue].text.length <= from) offset += cues[cue++].text.length + 1;
    const index = starts.push(cues[cue].start) - 1;
    for (let i = cue, pos = offset; pos < to; i++) {
      const length = cues[i].text.length;
      const parts = highlights.get(i) ?? [];
      parts.push({ from: Math.max(0, from - pos), to: Math.min(length, to - pos), index });
      highlights.set(i, parts);
      pos += length + 1;
    }
  }
  return { query, starts, highlights };
}

export function timecode(ms: number, precision?: ',' | '.') {
  const value = Math.max(0, Math.round(ms));
  const two = (n: number) => String(Math.floor(n)).padStart(2, '0');
  const hours = Math.floor(value / 3600000);
  const clock = (hours || precision ? two(hours) + ':' : '') + two(value / 60000 % 60) + ':' + two(value / 1000 % 60);
  return precision ? clock + precision + String(value % 1000).padStart(3, '0') : clock;
}

export function formatTranscript(cues: TranscriptCue[], format: TranscriptFormat, timestamps: boolean) {
  if (format === 'txt' || format === 'docx') return cues.map(cue => timestamps ? '[' + timecode(cue.start) + '] ' + cue.text : cue.text).join(timestamps ? '\n' : ' ');
  if (format === 'md') return cues.map(cue =>
    (timestamps ? '**' + timecode(cue.start) + '**  ' : '') + cue.text.replace(/([\\`*_[\]<>#])/g, '\\$1')
  ).join('\n\n');
  if (format === 'json') return JSON.stringify(cues.map(({ start, end, text }) =>
    timestamps ? { start: start / 1000, end: end / 1000, text } : { text }), null, 2);
  const vtt = format === 'vtt';
  const stamp = (ms: number) => timecode(ms, vtt ? '.' : ',');
  return (vtt ? 'WEBVTT\n\n' : '') + cues.map((cue, i) => {
    const line = cue.text.replace(/\s+/g, ' ').trim().replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return (vtt ? '' : (i + 1) + '\n') + stamp(cue.start) + ' --> ' + stamp(cue.end) + '\n' + line;
  }).join('\n\n') + '\n';
}

export async function transcriptFile(cues: TranscriptCue[], format: TranscriptFormat, timestamps: boolean, title: string) {
  if (format === 'docx') {
    const { generateDocxBlob } = await import('./markdownToDocx');
    return (await generateDocxBlob(formatTranscript(cues, 'md', timestamps), title)).arrayBuffer();
  }
  return new TextEncoder().encode(formatTranscript(cues, format, timestamps)).buffer;
}
