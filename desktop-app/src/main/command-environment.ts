import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { app } from 'electron';
import { managedPythonPaths, nodeRuntime, uvRuntime } from './local-mcp-runtime';

const exec = promisify(execFile);
const windows = process.platform === 'win32';
const pythonName = windows ? 'python.exe' : 'python';
const bin = windows ? 'Scripts' : 'bin';
const probe = { windowsHide: true, timeout: 5000, maxBuffer: 4096 };
type Tools = { directories: string[]; variables?: NodeJS.ProcessEnv };

// Only prepare tools requested by this command. Never rewrite the approved text or
// retry a command after execution (a failing command may already have side effects).
function requestedTools(command: string) {
  const names = new Set<string>();
  // Ignore quoted arguments such as echo "a && npm" and Python source text.
  // Recognise simple shell wrappers, but leave explicit interpreter paths alone.
  const programs = /(?:^|[&|;(\r\n])\s*(?:(?:cmd(?:\.exe)?\s+\/c|(?:powershell|pwsh)(?:\.exe)?\s+-(?:command|c)|(?:ba)?sh\s+-c)\s+)?["']?(?:(?:where(?:\.exe)?|which|get-command|command\s+-v|call)\s+)?(python3?|pip3?|uvx?|node|npm|npx)(?:\.exe|\.cmd)?["']?(?=$|[\s"'&|;)>])|"(?:\\.|[^"\\])*"|'[^']*'/gi;
  for (const match of command.matchAll(programs)) if (match[1]) names.add(match[1].toLowerCase());
  return names;
}

async function available(file: string) {
  try { await fs.access(file, fs.constants.X_OK); return true; } catch { return false; }
}

async function find(dirs: string[], name: string) {
  for (const dir of dirs) {
    const file = path.join(dir, name);
    if (await available(file)) return file;
  }
}

async function pythonVersion(file: string, env: NodeJS.ProcessEnv) {
  try {
    const { stdout } = await exec(file, ['-I', '-B', '-c',
      'import sys, ssl, venv; print("%d.%d" % sys.version_info[:2])'], { ...probe, env });
    const version = stdout.trim();
    if (/^3\.\d+$/.test(version) && Number(version.slice(2)) >= 10) return version;
  } catch { /* Missing DLLs, stale launchers and broken installs are not usable. */ }
}

async function privatePython(venv: string): Promise<Tools> {
  const scripts = path.join(venv, bin);
  // Both uv and stdlib venv only create python.exe on Windows. The launcher
  // resolves pyvenv.cfg relative to itself, including under its second name.
  if (windows && !await available(path.join(scripts, 'python3.exe')))
    await fs.copyFile(path.join(scripts, pythonName), path.join(scripts, 'python3.exe'));
  return { directories: [scripts], variables: { VIRTUAL_ENV: venv, PYTHONHOME: undefined, PYTHONPATH: undefined } };
}

async function pythonTools(root: string, bundled: string | undefined, dirs: string[], env: NodeJS.ProcessEnv): Promise<Tools> {
  const runtime = path.join(root, 'mcp', 'runtime');
  const baseEnv = { ...env };
  delete baseEnv.PYTHONHOME;
  delete baseEnv.PYTHONPATH;
  const active = env.VIRTUAL_ENV || env.CONDA_PREFIX;
  if (active) {
    const directory = env.VIRTUAL_ENV ? path.join(active, bin) : windows ? active : path.join(active, bin);
    if (await pythonVersion(path.join(directory, pythonName), env))
      return { directories: [directory, path.join(active, bin)] };
  }

  // Local packages remain visible, but pip writes into Chatter's own environment.
  // Never run the Windows Store placeholder when checking for a system Python.
  const paths = dirs.filter(dir => !windows || !/\\Microsoft\\WindowsApps[\\]?$/i.test(dir));
  const system = await find(paths, windows ? 'python.exe' : 'python3') ?? await find(paths, windows ? 'python3.exe' : 'python');
  const home = path.join(root, 'command-environments');
  const run = { windowsHide: true, timeout: 90_000, env: baseEnv };
  for (const source of [system, bundled]) {
    if (!source) continue;
    const version = await pythonVersion(source, baseEnv);
    if (!version) continue;
    const venv = path.join(home, (source === bundled ? 'bundled-' : 'system-') + version);
    const scripts = path.join(venv, bin);
    const python = path.join(scripts, pythonName);
    try {
      const cfg = await fs.readFile(path.join(venv, 'pyvenv.cfg'), 'utf8').catch(() => '');
      if (!cfg.includes('home = ' + path.dirname(source)) ||
          !await available(path.join(scripts, windows ? 'pip.exe' : 'pip')) ||
          await pythonVersion(python, baseEnv) !== version) {
        await exec(source, ['-I', '-B', '-m', 'venv', ...(source === system ? ['--system-site-packages'] : []), venv], run);
      }
      return await privatePython(venv);
    } catch (error) {
      if (source === bundled) throw error;
      // Some system distributions ship venv without ensurepip.
    }
  }

  // Development builds and platforms without a bundled interpreter use the
  // same managed Python cache as MCP, never an MCP server's private packages.
  const venv = path.join(home, 'managed');
  const scripts = path.join(venv, bin);
  if (!await available(path.join(scripts, windows ? 'pip.exe' : 'pip')) ||
      !await pythonVersion(path.join(scripts, pythonName), baseEnv)) {
    const uv = await uvRuntime(runtime);
    await exec(uv, ['venv', '--seed', '--managed-python', '--no-config', '--allow-existing', venv],
      { ...run, env: { ...baseEnv, ...managedPythonPaths(runtime) } });
  }
  return privatePython(venv);
}

async function nodeTools(runtime: string, dirs: string[], env: NodeJS.ProcessEnv): Promise<Tools> {
  const node = await find(dirs, windows ? 'node.exe' : 'node');
  if (node) {
    try {
      const { stdout } = await exec(node, ['--version'], { ...probe, env });
      if (Number(stdout.trim().match(/^v(\d+)\./)?.[1]) >= 22 &&
          await find(dirs, windows ? 'npm.cmd' : 'npm') && await find(dirs, windows ? 'npx.cmd' : 'npx'))
        return { directories: [] };
    } catch { /* Fall back to the managed LTS distribution. */ }
  }
  const installed = await nodeRuntime(runtime);
  return { directories: [path.dirname(installed.node)] };
}

export function createCommandEnvironment(root: string, bundled: string | undefined, env: NodeJS.ProcessEnv) {
  const runtime = path.join(root, 'mcp', 'runtime');
  const key = windows ? Object.keys(env).find(k => k.toUpperCase() === 'PATH') ?? 'Path' : 'PATH';
  const original = env[key] || '';
  const dirs = original.split(path.delimiter).map(d => d.replace(/^"(.*)"$/, '$1')).filter(d => path.isAbsolute(d));
  const prepared = new Map<string, Promise<Tools>>();
  function once(name: string, prepare: () => Promise<Tools>) {
    let task = prepared.get(name);
    if (!task) {
      task = prepare().catch(error => { prepared.delete(name); throw error; });
      prepared.set(name, task);
    }
    return task;
  }
  return async (command: string, signal?: AbortSignal): Promise<NodeJS.ProcessEnv | undefined> => {
    signal?.throwIfAborted();
    const names = requestedTools(command);
    if (!names.size) return;
    const tasks: Promise<Tools>[] = [];
    const python = ['python', 'python3', 'pip', 'pip3'].some(n => names.has(n));
    if (python)
      tasks.push(once('python', () => pythonTools(root, bundled, dirs, env)));
    if (['node', 'npm', 'npx'].some(n => names.has(n)))
      tasks.push(once('node', () => nodeTools(runtime, dirs, env)));
    for (const name of ['uv', 'uvx']) if (names.has(name)) tasks.push(once(name, async () => {
      if (await find(dirs, windows ? name + '.exe' : name)) return { directories: [] };
      return { directories: [path.dirname(await uvRuntime(runtime))], variables: managedPythonPaths(runtime) };
    }));

    // Keep the 120s command budget inside the 150s desktop IPC window. A shared
    // download may finish later, but never start a timed-out or cancelled command.
    const limit = AbortSignal.timeout(25_000);
    const stop = signal ? AbortSignal.any([signal, limit]) : limit;
    let cancel: () => void;
    const aborted = new Promise<never>((_, reject) => {
      cancel = () => reject(signal?.aborted ? signal.reason : new Error('Runtime setup is still in progress. Command not started. Try again shortly.'));
      stop.addEventListener('abort', cancel, { once: true });
    });
    try {
      const tools = await Promise.race([Promise.all(tasks), aborted]);
      const paths = tools.flatMap(tool => tool.directories);
      const result = Object.assign({ ...env }, ...tools.map(tool => tool.variables));
      // Windows pipes otherwise default to the ANSI code page. The command
      // output reader and the PowerShell wrapper both consume UTF-8.
      if (windows && python) result.PYTHONIOENCODING = 'utf-8';
      if (paths.length) result[key] = [...new Set(paths), original].filter(Boolean).join(path.delimiter);
      return result;
    } finally { stop.removeEventListener('abort', cancel!); }
  };
}

let prepare: ReturnType<typeof createCommandEnvironment> | undefined;
export function commandEnvironment(command: string, signal?: AbortSignal) {
  prepare ??= createCommandEnvironment(app.getPath('userData'),
    windows && app.isPackaged ? path.join(process.resourcesPath, 'python', 'python.exe') : undefined, process.env);
  return prepare(command, signal);
}
