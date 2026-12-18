import { randomUUID } from 'node:crypto';
import { on, once } from 'node:events';
import { WebSocket } from 'ws';

type Settings = { apiKey: string; version: string; model: string; voice: string; language: string };

function connect(settings: Settings) {
  const url = new URL('wss://api.cartesia.ai/tts/websocket');
  url.searchParams.set('cartesia_version', settings.version);
  return new WebSocket(url, {
    headers: { 'X-API-Key': settings.apiKey },
    handshakeTimeout: 10_000, maxPayload: 2 * 1024 * 1024,
  });
}

/** One upstream continuation context. A flush marks the end of a playable phrase. */
export class CartesiaLiveSpeech {
  private connection?: { socket: WebSocket; context: string; closed: AbortController };
  private idle?: NodeJS.Timeout;
  private busy = false;
  private lastFlush = 0;

  constructor(private readonly settings: Settings, private readonly open = connect) {}

  private connect() {
    if (this.connection && this.connection.socket.readyState === WebSocket.OPEN) return this.connection;
    const socket = this.open(this.settings);
    const connection = { socket, context: randomUUID(), closed: new AbortController() };
    this.connection = connection;
    const disconnect = () => {
      connection.closed.abort();
      if (this.connection === connection) this.connection = undefined;
    };
    socket.on('error', disconnect);
    socket.once('close', disconnect);
    return connection;
  }

  close() {
    clearTimeout(this.idle);
    const connection = this.connection;
    if (!connection) return;
    this.connection = undefined;
    connection.closed.abort();
    if (connection.socket.readyState === WebSocket.OPEN) connection.socket.close();
    else connection.socket.terminate();
  }

  async *phrase(text: string, signal: AbortSignal): AsyncGenerator<Buffer> {
    signal.throwIfAborted();
    if (this.busy) throw new Error('tts_phrase_in_progress');
    clearTimeout(this.idle);
    const connection = this.connect();
    // Cartesia expires a context one second after its last output. A tool call or
    // a slow sentence can outlive that context while the WebSocket is still usable.
    if (performance.now() - this.lastFlush >= 750) connection.context = randomUUID();
    const { socket, context, closed } = connection;
    this.busy = true;
    const until = AbortSignal.any([signal, closed.signal, AbortSignal.timeout(90_000)]);
    let flushed = false;
    try {
      if (socket.readyState !== WebSocket.OPEN) await once(socket, 'open', { signal: until });
      until.throwIfAborted();
      const request = {
        model_id: this.settings.model, voice: { mode: 'id', id: this.settings.voice },
        language: this.settings.language, context_id: context, continue: true,
        output_format: { container: 'raw', encoding: 'pcm_s16le', sample_rate: 24000 },
      };
      // Register before sending so even the first audio frame is retained.
      const messages = on(socket, 'message', { signal: until });
      try {
        socket.send(JSON.stringify({ ...request, transcript: text.trimEnd() + ' ' }));
        socket.send(JSON.stringify({ ...request, transcript: '', flush: true }));
        for await (const [raw] of messages) {
          const frame = JSON.parse(raw.toString());
          if (frame.context_id && frame.context_id !== context) continue;
          if (frame.type === 'error') throw new Error('Cartesia: ' + (frame.message || frame.title || 'generation failed'));
          if (frame.context_id !== context) continue;
          if (frame.type === 'flush_done') { flushed = true; this.lastFlush = performance.now(); break; }
          if (frame.type === 'done') throw new Error('tts_incomplete_phrase');
          if (frame.type === 'chunk' && frame.data) yield Buffer.from(frame.data, 'base64');
        }
      } finally { await messages.return?.(); }
    } finally {
      this.busy = false;
      if (!flushed) this.close();
      // A slow tool may take minutes. Release the idle socket, then resume with a fresh context.
      else this.idle = setTimeout(() => this.close(), 25_000).unref();
    }
  }
}
