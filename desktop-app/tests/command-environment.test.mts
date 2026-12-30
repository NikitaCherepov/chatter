import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createCommandEnvironment } = require('../src/main/command-environment.ts');
const { executeForegroundCommand } = require('../src/main/command-output.ts');

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'chatter-tools-'));
try {
  const env = { PATH: '', CHATTER_TEST: 'ок' };
  const prepare = createCommandEnvironment(root, undefined, env);
  for (const command of ['echo python', 'echo "foo && npm install"', 'nodepad', './python script.py'])
    assert.equal(await prepare(command), undefined);
  await assert.rejects(prepare('python --version', AbortSignal.abort()), { name: 'AbortError' });
  assert.deepEqual(await fs.readdir(root), []);

  // Reuse MCP's cached tools offline, even for compound commands.
  const runtime = path.join(root, 'mcp', 'runtime');
  const win = process.platform === 'win32';
  const node = path.join(runtime, 'node-test', win ? '' : 'bin');
  const npm = path.join(runtime, 'node-test', win ? '' : 'lib', 'node_modules/npm/bin');
  const uv = path.join(runtime, 'uv-test');
  for (const dir of [node, npm, uv]) await fs.mkdir(dir, { recursive: true });
  for (const file of [path.join(node, win ? 'node.exe' : 'node'), path.join(npm, 'npm-cli.js'), path.join(uv, 'uv')])
    await fs.writeFile(file, '');
  await fs.writeFile(path.join(runtime, 'node-runtime.json'), JSON.stringify({ folder: 'node-test' }));
  await fs.writeFile(path.join(runtime, 'uv-runtime.json'), JSON.stringify({ folder: 'uv-test', executable: 'uv' }));
  const [both, single] = await Promise.all([prepare('cd project && npm test | uvx tool'), prepare('node -v')]);
  assert.equal(both.PATH, [node, uv].join(path.delimiter));
  assert.equal(both.UV_PYTHON_INSTALL_REGISTRY, 'false');
  assert.equal(single.PATH, node);
  assert.equal(single.UV_PYTHON_INSTALL_DIR, undefined);
  assert.equal(env.PATH, '');
  const result = await executeForegroundCommand('"' + process.execPath + '" -p "process.env.CHATTER_TEST"', undefined,
    { ...process.env, CHATTER_TEST: both.CHATTER_TEST });
  assert.equal(result.stdout.trim(), 'ок');
} finally {
  await fs.rm(root, { force: true, recursive: true });
}
