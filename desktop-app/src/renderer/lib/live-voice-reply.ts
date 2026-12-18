import type { MessageAudio } from './api';

type VoiceOrigin = { is_voice?: boolean; initiator_user_id?: number; view_id?: string; voice_request_id?: string };

export function matchesVoiceOrigin(origin: VoiceOrigin, userId: number | undefined, viewId: string, localRequest: string | undefined): boolean {
  return Boolean(localRequest && userId !== undefined && viewId && origin.is_voice === true
    && origin.initiator_user_id === userId && origin.view_id === viewId
    && (!origin.voice_request_id || origin.voice_request_id === localRequest));
}

type Playback = {
  enqueue: (text: string, speech?: string) => number;
  finish: (messageId: number, finalRawText: string, finalParts: number[], messageContent?: string) => Promise<MessageAudio | undefined>;
  stop: () => void;
  playbackPhase?: () => 'playing' | 'pending' | 'idle';
  hold?: () => void;
  resume?: () => void;
  getPlayedText?: () => string;
};

type Part = { index: number; end: number };
const MAX_PARTS = 128;
// Only backend-issued delivery controls can affect audio. Normal brackets
// (including literal examples from Markdown) survive verbatim.
const plainSpeech = (text: string) => text.replace(/\uE000tts:[a-z]+\uE001/g, '');
const hasSpeech = (text: string) => /[\p{L}\p{N}]/u.test(text);

function sentenceEnd(text: string, start: number): number {
  const punctuation = /(?:[。！？]+["»”’)\]]*|[.!?…]+["»”’)\]]*(?=\s|$))/gu;
  punctuation.lastIndex = start;
  for (const match of text.matchAll(punctuation)) {
    const end = match.index + match[0].length;
    const prefix = text.slice(start, end).trim();
    if (!hasSpeech(prefix)) continue;
    // At the end of a token, “−11…” can still become “−11…−12”.
    if (/^\d[.…]+$/u.test(text.slice(match.index - 1, end))
        && /^(?:\s*[+−–-]?\s*(?:\d|$))/u.test(text.slice(end))) continue;
    // A provider can split a decimal, initial or common abbreviation at a period.
    if (match[0] === '.' && (/(?:^|\s)(?:\p{L}|Mr|Mrs|Ms|Dr|Prof|St|vs|e\.g|i\.e|т|г|ул|им)\.$/iu.test(prefix)
      || (end === text.length && /\d\.$/u.test(prefix)))) continue;
    return end;
  }
  return -1;
}

function completeMarkdown(raw: string): string {
  const fences = [...raw.matchAll(/```/g)];
  return fences.length % 2 ? raw.slice(0, fences.at(-1)!.index) : raw;
}

/** One sequenced public voice reply. Completed tool prefaces are kept separate from the saved final audio. */
export class LiveVoiceReply {
  private playback?: Playback;
  private sequence = -1;
  private intermediateCount = 0;
  private partCount = 0;
  private consumed = '';
  private parts: Part[] = [];
  private ended = false;
  private held = false;

  constructor(readonly streamId: string, private readonly startPlayback: (id: string) => Playback,
    private readonly normalize: (text: string) => string) {}

  update(snapshot: { sequence: number; speech_text: string; intermediate_messages?: string[]; speech_intermediates?: string[] }): void {
    if (this.ended || snapshot.sequence <= this.sequence) return;
    this.sequence = snapshot.sequence;
    this.addIntermediates(snapshot.speech_intermediates ?? snapshot.intermediate_messages ?? []);
    this.consume(snapshot.speech_text, false);
  }

  finish(messageId: number, finalRawText: string, intermediates: string[] = [], messageContent?: string): Promise<MessageAudio | undefined> {
    if (this.ended) return Promise.resolve(undefined);
    this.ended = true;
    this.addIntermediates(intermediates);
    const finalText = finalRawText.trim();
    this.consume(finalText, true, MAX_PARTS);
    return this.playback?.finish(messageId, plainSpeech(finalText), this.parts.map(part => part.index), messageContent) ?? Promise.resolve(undefined);
  }

  stop(): void {
    this.ended = true;
    this.playback?.stop();
  }

  hold(): void {
    this.held = true;
    this.playback?.hold?.();
  }

  resume(): void {
    this.held = false;
    this.playback?.resume?.();
  }

  playbackPhase() { return this.playback?.playbackPhase?.() ?? 'idle'; }

  getPlayedText(): string {
    return this.playback?.getPlayedText?.() ?? '';
  }

  private addIntermediates(messages: string[]): void {
    for (; this.intermediateCount < messages.length; this.intermediateCount++) {
      this.consume(messages[this.intermediateCount], true);
      this.consumed = '';
      this.parts = [];
    }
  }

  private consume(raw: string, flush: boolean, limit = MAX_PARTS - 1): void {
    const text = this.normalize((flush ? raw : completeMarkdown(raw)).trim());
    if (!text.startsWith(this.consumed)) {
      if (!flush) return;
      this.parts = this.parts.filter(part => text.startsWith(this.consumed.slice(0, part.end)));
      this.consumed = this.consumed.slice(0, this.parts.at(-1)?.end ?? 0);
    }
    while (this.partCount < limit) {
      const start = this.consumed.length;
      // Preserve the last slot for the full remainder of the canonical final text.
      const end = flush ? text.length : sentenceEnd(text, start);
      if (end <= start) return;
      const speech = text.slice(start, end).trim();
      const phrase = plainSpeech(speech).trim();
      this.consumed = text.slice(0, end);
      if (!hasSpeech(phrase)) continue;
      if (!this.playback) {
        this.playback = this.startPlayback(this.streamId);
        if (this.held) this.playback.hold?.();
      }
      const index = this.playback.enqueue(phrase, speech === phrase ? undefined : speech);
      if (index >= 0) {
        this.partCount++;
        this.parts.push({ index, end });
      }
    }
  }
}
