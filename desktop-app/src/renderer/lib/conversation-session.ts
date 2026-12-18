import type { LiveVoiceReply } from './live-voice-reply';

type Reply = Pick<LiveVoiceReply, 'streamId' | 'hold' | 'resume' | 'getPlayedText'>;

/** Audio belongs to one chat/view. A detected voice only borrows the floor until the transcript is known. */
export class ConversationSession {
  // A split desktop can mount more than one ChatPage, but they share one physical microphone.
  private static releasePrevious?: () => void;
  private release?: () => void;

  claimMicrophone(end: () => void) {
    ConversationSession.releasePrevious?.();
    this.release = end;
    ConversationSession.releasePrevious = end;
  }

  releaseMicrophone() {
    if (ConversationSession.releasePrevious === this.release) ConversationSession.releasePrevious = undefined;
    this.release = undefined;
  }
  speaking = false;
  muted = false;
  submittedTurn?: { id: string };
  workerRevision = 0;
  delivery?: { workerId: string; requestId: string };
  private held = new Set<Reply>();
  private pending: Array<{streamId?: string; reply?: Reply; overlap: boolean}> = [];
  private transcribing?: (typeof this.pending)[number];
  constructor(readonly chatId: number, readonly epoch: number) {}

  detected(streamId: string | undefined, reply: Reply | undefined, playing: boolean) {
    this.speaking = true;
    this.pending.push({ streamId, reply, overlap: playing });
    if (reply) this.holdIfSpeaking(reply);
  }

  beginTranscription() { this.transcribing = this.pending.shift(); }

  holdIfSpeaking(reply: Reply) {
    if (!this.speaking || this.held.has(reply)) return;
    this.held.add(reply);
    const capture = this.transcribing ?? this.pending[0];
    if (capture) capture.reply ??= reply;
    reply.hold();
  }

  finish(text: string, currentStreamId?: string) {
    const words = text.trim();
    const acknowledgement = /^(угу|ага|м[гм]+|嗯|mhm|mm[- ]?hmm|uh[- ]?huh|yep)[.!…,\s]*$/iu.test(words);
    const capture = this.transcribing;
    const heard = capture?.reply?.getPlayedText() ?? '';
    const ignore = !words || (capture?.overlap && acknowledgement && !/[?？]["»”’)]*$/u.test(heard));
    const turn = ignore ? undefined : {
      id: crypto.randomUUID(), text: words, streamId: currentStreamId ?? capture?.streamId,
      playback: capture?.reply ? { stream_id: capture.reply.streamId, heard_text: heard.slice(0, 12000) } : undefined,
    };
    if (turn) this.held.clear(); // The caller cancels this playback on a confirmed interruption.
    this.releaseTurn();
    return turn;
  }

  releaseTurn() {
    this.transcribing = undefined;
    this.speaking = this.pending.length > 0;
    if (this.speaking) return;
    for (const reply of this.held) reply.resume();
    this.held.clear();
  }

  discardCaptures() {
    this.pending = [];
    this.releaseTurn();
  }
}
