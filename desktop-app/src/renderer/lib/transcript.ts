export type TranscriptCue = { start: number; end: number; text: string };
export const transcriptFormats = ['txt', 'srt', 'vtt', 'json'] as const;
export type TranscriptFormat = typeof transcriptFormats[number];

export function timecode(ms: number, precision?: ',' | '.') {
  const value = Math.max(0, Math.round(ms));
  const two = (n: number) => String(Math.floor(n)).padStart(2, '0');
  const hours = Math.floor(value / 3600000);
  const clock = (hours || precision ? two(hours) + ':' : '') + two(value / 60000 % 60) + ':' + two(value / 1000 % 60);
  return precision ? clock + precision + String(value % 1000).padStart(3, '0') : clock;
}

export function formatTranscript(cues: TranscriptCue[], format: TranscriptFormat, timestamps: boolean) {
  if (format === 'txt') return cues.map(cue => timestamps ? '[' + timecode(cue.start) + '] ' + cue.text : cue.text).join(timestamps ? '\n' : ' ');
  if (format === 'json') return JSON.stringify(cues.map(({ start, end, text }) =>
    timestamps ? { start: start / 1000, end: end / 1000, text } : { text }), null, 2);
  const vtt = format === 'vtt';
  const stamp = (ms: number) => timecode(ms, vtt ? '.' : ',');
  return (vtt ? 'WEBVTT\n\n' : '') + cues.map((cue, i) => {
    const line = cue.text.replace(/\s+/g, ' ').trim().replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return (vtt ? '' : (i + 1) + '\n') + stamp(cue.start) + ' --> ' + stamp(cue.end) + '\n' + line;
  }).join('\n\n') + '\n';
}
