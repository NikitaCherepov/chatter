import type { IPty } from 'node-pty';
import { homedir } from 'node:os';
import type { TerminalEvent, TerminalRequest } from './terminal-types';

// The renderer can only open the user's default shell, never choose an executable or environment.
export class LocalTerminals {
  private sessions = new Map<string, IPty>();

  get active() { return this.sessions.size > 0; }

  constructor(private send: (event: TerminalEvent) => void) {}

  handle(message: TerminalRequest) {
    const { id, action } = message;
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) return;
    const session = this.sessions.get(id);
    if (action === 'close') {
      this.sessions.delete(id);
      session?.kill();
    } else if (action === 'input') {
      if (typeof message.data === 'string' && message.data.length <= 65536) session?.write(message.data);
    } else {
      const { cols, rows } = message;
      if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 2 || rows < 1 || cols > 1000 || rows > 500) return;
      if (action === 'resize') { session?.resize(cols, rows); return; }
      if (action !== 'open' || session || this.sessions.size >= 4) throw Error('terminal_unavailable');
      const pty = require('node-pty') as typeof import('node-pty');
      const shell = process.platform === 'win32' ? 'powershell.exe' : process.env.SHELL || '/bin/sh';
      const child = pty.spawn(shell, process.platform === 'win32' ? ['-NoLogo'] : [], {
        name: 'xterm-256color', cols, rows, cwd: homedir(), env: process.env, useConptyDll: process.platform === 'win32',
      });
      this.sessions.set(id, child);
      child.onData(data => {
        if (this.sessions.get(id) === child) this.send({ id, event: 'data', data });
      });
      child.onExit(() => {
        if (this.sessions.get(id) !== child) return;
        this.sessions.delete(id);
        this.send({ id, event: 'closed' });
      });
      this.send({ id, event: 'ready' });
    }
  }

  dispose() {
    for (const child of this.sessions.values()) child.kill();
    this.sessions.clear();
  }
}
