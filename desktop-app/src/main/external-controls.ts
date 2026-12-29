import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { Rectangle } from 'electron';

export type ExternalControl = Rectangle & { key: string; role: string };
const roles = new Set(['button', 'tab', 'toolbar', 'treeitem', 'listitem', 'menuitem']);
function valid(item: ExternalControl) {
  return item && roles.has(item.role) && typeof item.key === 'string' && /^[a-f0-9]{32}$/.test(item.key)
    && [item.x, item.y, item.width, item.height].every(n => Number.isInteger(n) && Math.abs(n) < 100000)
    && item.width > 0 && item.height > 0;
}

// A UIA provider can block indefinitely. Never queue its work behind native
// input, window tracking, or another scan from the same controller.
export class ControlReader {
  private worker?: ChildProcessWithoutNullStreams;
  private pending?: { id: number; finish: (items?: ExternalControl[]) => void };
  private serial = 0;
  private idle?: NodeJS.Timeout;
  constructor(private helper: string) {}

  stop = () => {
    const child = this.worker;
    this.worker = undefined;
    this.pending?.finish();
    clearTimeout(this.idle);
    child?.kill();
  };

  private start() {
    const child = this.worker = spawn(this.helper, ['--uia'], { windowsHide: true });
    const lost = () => { if (this.worker === child) this.stop(); };
    child.on('error', lost).on('exit', lost);
    child.stdin.on('error', lost);
    child.stderr.resume();
    createInterface({ input: child.stdout }).on('line', line => {
      if (this.worker !== child || !this.pending) return;
      try {
        const { id, ok, items } = JSON.parse(line);
        if (id !== this.pending.id) return;
        this.pending.finish(ok === true && Array.isArray(items) && items.length <= 256 && items.every(valid)
          ? items : undefined);
      } catch { lost(); }
    });
    return child;
  }

  async scan(handle: number, pid: number) {
    if (this.pending) return;
    clearTimeout(this.idle);
    const child = this.worker ?? this.start();
    const id = ++this.serial;
    return new Promise<ExternalControl[] | undefined>(resolve => {
      const timeout = setTimeout(this.stop, 1800);
      this.pending = { id, finish: items => {
        clearTimeout(timeout);
        this.pending = undefined;
        if (this.worker) this.idle = setTimeout(this.stop, 4000);
        resolve(items);
      } };
      child.stdin.write(id + ' ' + handle + ' ' + pid + '\n');
    });
  }
}
