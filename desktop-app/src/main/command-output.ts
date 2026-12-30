import { exec } from 'node:child_process';

type Preview = { stdout: string; stderr: string; truncated: boolean; exit_code?: number | null };

/** Observe the same process that produces the normal IPC result, never re-run it. */
export function executeForegroundCommand(command: string, publish?: (preview: Preview) => void, env?: NodeJS.ProcessEnv) {
  return new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const preview: Preview = { stdout: '', stderr: '', truncated: false };
    const child = exec(command, {
      env, encoding: 'utf-8', timeout: 120000, maxBuffer: 4 * 1024 * 1024, windowsHide: true,
    }, (error, stdout, stderr) => {
      clearTimeout(timer);
      publish?.({ ...preview, exit_code: !error ? 0 : typeof error.code === 'number' ? error.code : null });
      if (error) reject(Object.assign(error, { stdout, stderr }));
      else resolve({ stdout, stderr });
    });
    if (!publish) return;
    publish({ ...preview });
    const collect = (channel: 'stdout' | 'stderr', chunk: string) => {
      const limit = channel === 'stdout' ? 8192 : 4096;
      const value = preview[channel] + chunk;
      preview.truncated ||= value.length > limit;
      preview[channel] = value.slice(-limit);
      if (!timer) timer = setTimeout(() => {
        timer = undefined;
        publish({ ...preview });
      }, 120);
    };
    child.stdout?.on('data', chunk => collect('stdout', chunk));
    child.stderr?.on('data', chunk => collect('stderr', chunk));
  });
}
