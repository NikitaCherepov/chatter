import { utilityProcess } from 'electron';
import { join } from 'node:path';
import type { AppearanceCodeDiagnostic } from './appearance-project';

// Checking a full TypeScript program blocks for much longer than an esbuild
// transform. Only explicit author checks pay this cost, outside the UI process.
let pending = Promise.resolve();
export function checkWidgetTypes(files: Record<string, string>) {
  const task = pending.then(() => new Promise<AppearanceCodeDiagnostic[]>((resolve, reject) => {
    const child = utilityProcess.fork(join(__dirname, 'widget-typecheck-worker.js'), [], { serviceName: 'Chatter widget types' });
    const timer = setTimeout(() => {
      reject(Error('widget_typecheck_timeout'));
      child.kill();
    }, 20_000);
    child.once('exit', () => {
      clearTimeout(timer);
      reject(Error('widget_typecheck_unavailable'));
    });
    child.once('message', (diagnostics: AppearanceCodeDiagnostic[]) => {
      clearTimeout(timer);
      resolve(diagnostics);
      child.kill();
    });
    child.postMessage(files);
  }));
  pending = task.then(() => {}, () => {});
  return task;
}
