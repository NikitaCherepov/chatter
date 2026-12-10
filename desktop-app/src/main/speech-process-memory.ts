import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const unitBytes: Record<string, number> = { '': 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4 };

// Values are resident bytes private to the worker. A missing entry means
// the process exited or its private working set could not be measured.
export async function speechProcessMemory(processIds: number[]): Promise<Record<number, number>> {
  const pids = processIds.filter(pid => Number.isSafeInteger(pid) && pid > 0);
  const bytes: Record<number, number> = {};
  if (!pids.length) return bytes;

  if (process.platform === 'linux') {
    await Promise.all(pids.map(async pid => {
      const stats = await readFile('/proc/' + pid + '/smaps_rollup', 'utf8').catch(() => '');
      const clean = /^Private_Clean:\s+(\d+) kB$/m.exec(stats);
      const dirty = /^Private_Dirty:\s+(\d+) kB$/m.exec(stats);
      if (clean && dirty) bytes[pid] = (Number(clean[1]) + Number(dirty[1])) * 1024;
    }));
    return bytes;
  }

  let executable: string;
  let args: string[];
  if (process.platform === 'win32') {
    executable = join(process.env.SystemRoot || 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
    const filter = pids.map(pid => 'IDProcess=' + pid).join(' OR ');
    const query = "Get-CimInstance Win32_PerfFormattedData_PerfProc_Process -Filter '" + filter + "'";
    args = ['-NoProfile', '-NonInteractive', '-Command', query +
      " | ForEach-Object { if ($null -ne $_.WorkingSetPrivate) { [string]$_.IDProcess + ' ' + $_.WorkingSetPrivate } }"];
  } else if (process.platform === 'darwin') {
    executable = '/usr/bin/top';
    args = ['-l', '1', '-r', '-stats', 'pid,rprvt', ...pids.flatMap(pid => ['-pid', String(pid)])];
  } else return bytes;

  const { stdout } = await run(executable, args, { windowsHide: true, timeout: 10_000 });
  for (const line of stdout.split(/\r?\n/)) {
    const row = /^\s*(\d+)[+*-]?\s+(\d+(?:\.\d+)?)([KMGT]?)B?[+-]?\s*$/i.exec(line);
    if (!row) continue;
    const pid = Number(row[1]);
    const size = Math.round(Number(row[2]) * unitBytes[row[3].toUpperCase()]);
    if (pids.includes(pid) && Number.isSafeInteger(size)) bytes[pid] = size;
  }
  return bytes;
}
