// Only a validated cue from the live speaker becomes a speech control. Literal
// [[tts:...]] in Markdown and ordinary square brackets are still ordinary text.
const cues = {
  laugh: 'laughs', chuckle: 'chuckles', sigh: 'sighs', exhale: 'exhales',
  gasp: 'gasps', whisper: 'whispers', excited: 'excited', happy: 'happy',
  sad: 'sad', curious: 'curious', surprised: 'surprised', nervous: 'nervous',
  playful: 'mischievously', sarcastic: 'sarcastic', warm: 'warmly', calm: 'calmly',
};
type Cue = keyof typeof cues;
export const voiceCuePrompt = 'Write greetings, explanations, examples, factual answers and work updates as plain text with no performance cues. Use at most one [[tts:NAME]] before a phrase for a requested effect or a strong spontaneous reaction. Choose NAME from ' + Object.keys(cues).join(', ') + '. Keep literal tags in inline code and tool arguments free of cues. Examples of complete replies:\n- Hi! I’m doing great, thanks.\n- The tag for laughter is `[[tts:laugh]]`.\n- [[tts:whisper]] It’s a secret.';

const control = /\uE000tts:([a-z]+)\uE001/g;
export const withoutVoiceCues = (speech: string) => speech.replace(control, '');

// Parse at the model boundary, before emitting any display text. A split
// delimiter may need the next token, but the rest of the sentence can stream.
export class VoiceCueStream {
  private pending = '';
  private code = '';
  private cue = '';
  private spaced = true;
  private skipSpace = false;

  push(chunk: string, final = false) {
    const source = this.pending + chunk;
    this.pending = '';
    let text = '', speech = '';
    for (let i = 0; i < source.length;) {
      const c = source[i];
      if (c === '`' || c === '~') {
        let end = i + 1;
        while (source[end] === c) end++;
        if (!final && end === source.length) { this.pending = source.slice(i); break; }
        const fence = source.slice(i, end);
        if (!this.code && (c === '`' || fence.length >= 3)) this.code = fence;
        else if (this.code === fence) this.code = '';
        text += fence;
        speech += this.cue + fence;
        this.cue = '';
        this.spaced = this.skipSpace = false;
        i = end;
        continue;
      }
      if (!this.code && c === '[') {
        const part = source.slice(i, i + 32);
        const unfinished = /^\[\[tts:[a-z]{0,20}\]?$/.test(part);
        if (final && unfinished) break;
        if (!final && ('[[tts:'.startsWith(part) || unfinished)) {
          this.pending = part;
          break;
        }
        const tag = /^\[\[tts:([a-z]+)\]\]/.exec(part);
        if (tag && Object.hasOwn(cues, tag[1])) {
          // Private delimiters keep quoted examples literal even after Markdown is removed.
          // Keep the hint until the first word so it cannot create an empty chat bubble.
          this.cue = '\uE000tts:' + tag[1] + '\uE001';
          this.skipSpace = this.spaced;
          i += tag[0].length;
          continue;
        }
      }
      i++;
      if (this.skipSpace && (c === ' ' || c === '\t')) continue;
      this.skipSpace = false;
      this.spaced = /\s/.test(c);
      text += c;
      if (!this.spaced && this.cue) {
        speech += this.cue;
        this.cue = '';
      }
      speech += c;
    }
    return { text, speech };
  }
}

// Inline reactions depend on the exact model generation. Other voices can
// accept one delivery instruction per sentence if their catalog declares it.
export function voiceDelivery(provider: string, speech: string, supportsInstructions = false) {
  const id = provider.replace(/^openrouter:/, '').replace(/^elevenlabs:/, 'elevenlabs/').replace(/:free$/, '');
  const brackets = /^elevenlabs\/eleven[-_]v(?:3(?:[-_]conversational)?|4(?:[-_]turbo)?)$/.test(id)
    || /^google\/gemini-3\.1-flash-tts(?:-preview)?$/.test(id)
    || /^fish-audio\/(?:drama-3|s2(?:\.1)?-pro)(?:-\d{8})?$/.test(id);
  const gemini38 = /^google\/gemini-3\.8-flash(?:-lite)?-tts$/.test(id);
  const directed = supportsInstructions || /^openai\/gpt-4o-mini-tts(?:-\d{4}-\d{2}-\d{2})?$/.test(id)
    || /^google\/gemini-2\.5-(?:flash|pro)-tts(?:-preview)?$/.test(id);
  let instructions: string | undefined;
  const text = speech.replace(control, (_, key: Cue) => {
    if (!Object.hasOwn(cues, key)) return '';
    if (brackets) return '[' + cues[key] + '] ';
    if (gemini38 && ['laugh', 'chuckle', 'gasp', 'sigh', 'exhale'].includes(key)) {
      return '<' + (key === 'exhale' ? 'exhales' : key) + '> ';
    }
    if (id === 'x-ai/grok-voice-tts-1.0' && ['laugh', 'sigh', 'whisper'].includes(key)) return '[' + key + '] ';
    if (directed) instructions ??= 'Vocal delivery: ' + cues[key] + '.';
    return '';
  }).trim();
  return instructions ? { text, instructions } : { text };
}
