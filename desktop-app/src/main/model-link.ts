export interface LinkSession {
  url: string;
  key: string;
  access: string;
  refresh: string;
  instance: string;
  user: number;
  share: boolean;
}

export type ModelLink = { url: string; token: string; share: boolean } | { url: null };

// Only the link ticket leaves Electron. Neither login tokens nor
// server API keys are forwarded to the local backend.
export class DesktopModelLink {
  private current?: { identity: string; token: string; share: boolean };
  private pending?: { identity: string; share: boolean; done: Promise<void> };

  private readonly send: (link: ModelLink) => Promise<void>;
  private readonly renew: () => void;
  constructor(send: (link: ModelLink) => Promise<void>, renew: () => void) {
    this.send = send;
    this.renew = renew;
  }

  expired(token: string) {
    if (!this.current || this.current.token !== token) return;
    this.current = undefined;
    this.renew();
  }

  async connect(session: LinkSession | null) {
    const identity = session && JSON.stringify([session.url, session.instance, session.user]);
    if (session && this.pending?.identity === identity && this.pending.share === session.share)
      return this.pending.done;
    this.pending = undefined;
    if (session && identity && this.current?.identity === identity) {
      if (this.current.share !== session.share) {
        this.current.share = session.share;
        await this.send({ url: session.url, token: this.current.token, share: session.share });
      }
      return;
    }
    const previous = this.current;
    this.current = undefined;
    const closing = previous ? this.send({ url: null }) : Promise.resolve();
    if (!session || !identity) return closing;
    const start = async () => {
      await closing;
      if (this.pending !== pending) return;
      const ticket = await issueTicket(session);
      if (this.pending !== pending) return;
      if (!ticket || ticket.user_id !== session.user || ticket.instance_id !== session.instance ||
          typeof ticket.token !== 'string' || !ticket.token) throw Error('model_link_unavailable');
      this.current = { identity, token: ticket.token, share: session.share };
      await this.send({ url: session.url, token: ticket.token, share: session.share });
    };
    const pending = { identity, share: session.share, done: start() };
    this.pending = pending;
    try { await pending.done; }
    catch (error) {
      if (this.pending === pending) this.current = undefined;
      throw error;
    } finally { if (this.pending === pending) this.pending = undefined; }
  }
}

async function issueTicket(session: LinkSession) {
  const post = (route: string, auth: Record<string, string>, body?: string) =>
    fetch(session.url + '/api/v1/' + route, {
      method: 'POST', headers: { ...auth, 'X-Chatter-Server-Key': session.key }, body,
      redirect: 'error', signal: AbortSignal.timeout(10000),
    }).catch(() => { throw Error('model_link_retry'); });
  const request = (access: string) => post('models/link', { Authorization: 'Bearer ' + access });
  let response = await request(session.access);
  if (response.status === 401 && session.refresh) {
    await response.body?.cancel();
    // Refresh tokens are reusable in Chatter. The background link never
    // replaces the foreground login or writes credentials back to disk.
    const renewal = await post('auth/refresh', { 'Content-Type': 'application/json' },
      JSON.stringify({ refresh_token: session.refresh }));
    if (!renewal.ok) throw Error(renewal.status >= 500 ? 'model_link_retry' : 'model_link_session_expired');
    const tokens = await renewal.json() as { access_token: string };
    response = await request(tokens.access_token);
  }
  if (!response.ok) throw Error(response.status >= 500 ? 'model_link_retry' : 'model_link_unavailable');
  return response.json() as Promise<{ token: string; user_id: number; instance_id: string }>;
}
