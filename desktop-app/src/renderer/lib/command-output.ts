export type CommandOutput = {
  stdout: string;
  stderr: string;
  truncated: boolean;
  exit_code?: number | null;
};

// Keep recent tails across chat switches without updating messages or query caches.
const previews = new Map<string, CommandOutput>();
const listeners = new Map<string, Set<() => void>>();

export function subscribeCommandOutput(id: string, notify: () => void) {
  const set = listeners.get(id) ?? new Set();
  listeners.set(id, set);
  set.add(notify);
  return () => {
    set.delete(notify);
    if (!set.size) listeners.delete(id);
  };
}

export const getCommandOutput = (id: string) => previews.get(id);

function plainText(value: string) {
  // Strip terminal formatting and keep only the latest progress rewrite per line.
  return value.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').replace(/\r\n/g, '\n').replace(/\r$/, '')
    .split('\n').map(line => line.slice(line.lastIndexOf('\r') + 1)).join('\n').trimEnd();
}

export function plainOutput(output: CommandOutput) {
  return { ...output, stdout: plainText(output.stdout), stderr: plainText(output.stderr) };
}

export function acceptCommandOutput(value: unknown, expectedId?: string) {
  if (!value || typeof value !== 'object') return;
  const { output_id: id, stdout, stderr, exit_code, truncated } = value as Partial<CommandOutput> & { output_id?: string };
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id) || (expectedId && expectedId !== id)
      || typeof stdout !== 'string' || typeof stderr !== 'string'
      || (exit_code != null && !Number.isInteger(exit_code))) return;
  previews.delete(id);
  previews.set(id, { stdout: plainText(stdout.slice(-8192)), stderr: plainText(stderr.slice(-4096)),
    truncated: Boolean(truncated) || stdout.length > 8192 || stderr.length > 4096, exit_code });
  if (previews.size > 32) {
    const oldest = previews.keys().next().value!;
    previews.delete(oldest);
    listeners.get(oldest)?.forEach(notify => notify());
  }
  listeners.get(id)?.forEach(notify => notify());
}

export function clearCommandOutput() {
  previews.clear();
  listeners.forEach(set => set.forEach(notify => notify()));
}
