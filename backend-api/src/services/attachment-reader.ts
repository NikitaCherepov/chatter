import { fork, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { resolveAttachmentFile } from './attachment-storage.js';

export type Request = { page: number; query?: string; limit?: number; offset?: number; auto?: boolean };
export type Result = {
  status: string;
  total_pages?: number;
  text?: string;
  page?: number;
  next_page?: number;
  next_offset?: number;
  matches?: { page: number; offset: number; snippet: string }[];
};

type Reader = { child: ChildProcess; pending: number; tail: Promise<void>; idle?: NodeJS.Timeout };
// One immutable upload per process. Bound both concurrency and the lifetime of cached pages.
const readers = new Map<string, Reader>();
export function releaseReader(filename: string) {
  const reader = readers.get(filename);
  if (!reader) return;
  readers.delete(filename);
  clearTimeout(reader.idle);
  reader.child.kill();
}

export async function inspectDocument(filename: string, name: string, request: Request): Promise<Result> {
  const filepath = resolveAttachmentFile(filename);
  if (!filepath) return { status: 'not_found_or_forbidden' };
  let reader = readers.get(filename);
  if (!reader) {
    if (readers.size >= 2) {
      const idle = [...readers].find(([, r]) => !r.pending);
      if (!idle) return { status: 'reader_busy' };
      releaseReader(idle[0]);
    }
    const source = __filename.endsWith('.ts');
    const child = fork(path.join(__dirname, source ? 'attachment-worker.ts' : 'attachment-worker.js'), [], {
      cwd: __dirname,
      execArgv: [
        ...(source ? ['--import', require('node:url').pathToFileURL(require.resolve('tsx')).href] : []),
        '--max-old-space-size=192',
      ],
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    reader = { child, pending: 0, tail: Promise.resolve() };
    readers.set(filename, reader);
    const clear = () => {
      if (readers.get(filename) === reader) readers.delete(filename);
    };
    child.once('exit', clear);
    child.once('error', clear);
  }
  if (reader.pending >= 6) return { status: 'reader_busy' };
  clearTimeout(reader.idle);
  reader.pending++;
  const { child } = reader;
  child.ref();
  child.channel?.ref();
  const task = reader.tail.then(
    () =>
      new Promise<Result>((resolve) => {
        if (!child.connected || child.killed) return resolve({ status: 'reader_unavailable' });
        const timer = setTimeout(() => {
          finish({ status: 'document_timeout' });
          releaseReader(filename);
        }, 20000);
        const failed = () => finish({ status: 'document_resource_limit' });
        function finish(result: Result) {
          clearTimeout(timer);
          child.off('message', finish);
          child.off('exit', failed);
          child.off('error', failed);
          resolve(result);
        }
        child.once('message', finish);
        child.once('exit', failed);
        child.once('error', failed);
        child.send({ filepath, name, request }, (error) => {
          if (error) failed();
        });
      }),
  );
  reader.tail = task.then(
    () => {},
    () => {},
  );
  try {
    return await task;
  } catch {
    return { status: 'reader_unavailable' };
  } finally {
    reader.pending--;
    if (!reader.pending && readers.get(filename) === reader) {
      reader.idle = setTimeout(() => releaseReader(filename), 30000);
      reader.idle.unref();
      child.unref();
      child.channel?.unref();
    }
  }
}
