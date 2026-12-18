type Response = {
  destroyed: boolean;
  writableEnded: boolean;
  headersSent: boolean;
  setHeader(name: string, value: string): unknown;
  flushHeaders(): void;
  write(chunk: string): unknown;
  end(): unknown;
  status(code: number): Response;
  json(value: unknown): unknown;
};

/** Optional SSE on existing utility routes; JSON clients keep their original response. */
export function utilityAiStream(req: Record<string, any>, res: Response) {
  const enabled = req.get('accept')?.includes('text/event-stream') === true;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  const send = (event: unknown) => {
    if (!enabled || res.destroyed || res.writableEnded) return;
    if (!res.headersSent) {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders();
      heartbeat = setInterval(() => {
        if (!res.destroyed && !res.writableEnded) res.write(': keep-alive\n\n');
      }, 15000);
    }
    res.write('data: ' + JSON.stringify(event) + '\n\n');
  };
  return {
    enabled,
    send,
    done(result: unknown) {
      if (enabled) {
        send({ type: 'done', result });
        res.end();
      } else if (!res.destroyed) res.json(result);
    },
    error(error: string, status = 400) {
      if (res.destroyed) return;
      if (enabled) {
        send({ type: 'error', error });
        res.end();
      } else res.status(status).json({ error });
    },
    dispose() {
      if (heartbeat) clearInterval(heartbeat);
    },
  };
}
