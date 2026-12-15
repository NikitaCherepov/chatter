import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { getWebSocketConnectionState, onSshTerminal, onWebSocketConnectionState, sendSshTerminal } from './api';
import type { TerminalEvent, TerminalRequest } from '../../main/terminal-types';

export type SessionStatus = 'connecting' | 'ready' | 'closed' | 'error';

export function startTerminal(node: HTMLElement, serverId: number | undefined, update: (state: SessionStatus) => void) {
  const local = serverId === undefined;
  const id = crypto.randomUUID();
  const api = window.electronAPI;
  const colors = () => {
    const css = getComputedStyle(node);
    return { foreground: css.color, background: css.backgroundColor, cursor: css.color };
  };
  const term = new Terminal({
    fontSize: 13, fontFamily: 'Consolas, Menlo, monospace', cursorBlink: true, minimumContrastRatio: 4.5, scrollback: 5000,
    theme: colors(), disableStdin: true, allowProposedApi: false,
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.open(node);
  let alive = true, started = false, ready = false;
  const send = (request: TerminalRequest) => local ? api.terminalControl(request) : sendSshTerminal(request);
  const timeout = window.setTimeout(() => stop('error'), 35000);
  const receive = (msg: TerminalEvent) => {
    if (!alive || msg.id !== id) return;
    if (msg.event === 'data') { if (typeof msg.data === 'string') term.write(msg.data); return; }
    if (msg.event === 'ready') {
      clearTimeout(timeout);
      ready = true;
      term.options.disableStdin = false;
      update('ready');
      resize();
      term.focus();
    } else stop(msg.event);
  };
  const unsub = local ? api.onTerminalEvent(receive) : onSshTerminal(receive);
  const off = local ? null : onWebSocketConnectionState(() => {
    if (getWebSocketConnectionState().status !== 'connected') stop('closed');
  });
  function stop(status?: 'closed' | 'error') {
    if (!alive) return;
    alive = ready = false;
    clearTimeout(timeout);
    off?.(); unsub();
    term.options.disableStdin = true;
    if (started) void send({ action: 'close', id }).catch(() => {});
    if (status) update(status);
  }
  function resize() {
    if (!alive || !node.clientWidth || !node.clientHeight) return;
    fit.fit();
    if (started && !ready) return;
    const action = started ? 'resize' : 'open';
    started = true;
    void send({ action, id, serverId, cols: term.cols, rows: term.rows }).catch(() => stop('error'));
  }
  let host = node.ownerDocument;
  let frame = 0;
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (host !== node.ownerDocument) {
        host = node.ownerDocument;
        // xterm rebinds its browser service on open without clearing the buffer.
        term.open(node);
        if (ready) term.focus();
      }
      resize();
    });
  });
  observer.observe(node);
  const theme = new MutationObserver(() => { term.options.theme = colors(); });
  theme.observe(document.documentElement, { attributes: true });
  term.onData(data => {
    if (!ready) return;
    for (let i = 0; i < data.length; i += 65536) {
      void send({ action: 'input', id, data: data.slice(i, i + 65536) }).catch(() => stop('error'));
    }
  });
  return () => {
    stop(); observer.disconnect(); theme.disconnect(); cancelAnimationFrame(frame); term.dispose();
  };
}
