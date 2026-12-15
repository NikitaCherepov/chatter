import type { ClientChannel } from 'ssh2';
import { connectTerminal } from './ssh.js';
import { wsClients, type WsClient } from '../ws-clients.js';

// Owned by one authenticated socket. Never forward typed input to the agent,
// room event stream, confirmation queue or history.
export function sshTerminals(client: WsClient) {
  const sessions = new Map<string, { connection: ReturnType<typeof connectTerminal>; shell?: ClientChannel }>();
  const send = (id: string, event: 'data' | 'ready' | 'error' | 'closed', data?: string) => {
    if (client.ws.readyState === 1 && wsClients.get(client.accountId) === client)
      client.ws.send(JSON.stringify({ type: 'terminal', id, event, data }));
  };
  const finish = (id: string, failed = false) => {
    const current = sessions.get(id);
    if (!current) return;
    sessions.delete(id);
    current.connection.end();
    send(id, failed ? 'error' : 'closed');
  };
  const dispose = () => { for (const id of sessions.keys()) finish(id); };
  function handle(msg: Record<string, unknown>) {
    const { id, action, serverId, data } = msg;
    if (wsClients.get(client.accountId) !== client || typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) return;
    const session = sessions.get(id);
    if (action === 'close') return finish(id);
    if (action === 'input') {
      if (typeof data === 'string' && data.length <= 65536) session?.shell?.write(data);
      return;
    }
    const cols = Number(msg.cols), rows = Number(msg.rows);
    if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 2 || rows < 1 || cols > 1000 || rows > 500) return;
    if (action === 'resize') { session?.shell?.setWindow(rows, cols, 0, 0); return; }
    if (action !== 'open' || session || typeof serverId !== 'number' || !Number.isSafeInteger(serverId)) return;
    if (sessions.size >= 4) return send(id, 'error');
    try {
      const connection = connectTerminal(client.accountId, serverId);
      sessions.set(id, { connection });
      const current = () => sessions.get(id)?.connection === connection;
      const end = (failed: boolean) => { if (current()) finish(id, failed); };
      connection.on('error', () => end(true)).on('close', () => end(false));
      connection.once('ready', () => {
        if (!current()) return connection.end();
        connection.shell({ term: 'xterm-256color', cols, rows }, (error, shell) => {
          if (error) return end(true);
          if (!current()) return shell.close();
          sessions.get(id)!.shell = shell;
          shell.on('error', () => end(true)).on('close', () => end(false));
          shell.setEncoding('utf8');
          shell.on('data', (text: string) => {
            if (!current()) return;
            if (client.ws.bufferedAmount > 4 * 1024 * 1024) return end(true);
            send(id, 'data', text);
          });
          send(id, 'ready');
        });
      });
    } catch { send(id, 'error'); }
  }
  return { handle, dispose };
}
