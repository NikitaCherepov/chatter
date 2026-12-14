import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { executeForegroundCommand } = require('../src/main/command-output.ts');
const { describeToolCall } = require('../src/renderer/lib/tool-activity.ts');
const { acceptCommandOutput, getCommandOutput, subscribeCommandOutput, clearCommandOutput } =
  require('../src/renderer/lib/command-output.ts');

const id = randomUUID();
const other = randomUUID();
const events: any[] = [];
const unsubscribe = subscribeCommandOutput(id, () => events.push(getCommandOutput(id)));
const publish = (value: object) => acceptCommandOutput({ ...value, output_id: id }, id);
acceptCommandOutput({ output_id: id, stdout: 'wrong', stderr: '' }, other);
assert.equal(events.length, 0);
const result = await executeForegroundCommand(
  `"${process.execPath}" -e "console.log('first');setTimeout(()=>{console.error('notice');console.log('last')},450)"`, publish);
assert.ok(events.some(e => e.stdout === 'first' && e.exit_code === undefined));
assert.equal(events.at(-1).exit_code, 0);
assert.equal(events.at(-1).stdout, 'first\nlast');
assert.equal(events.at(-1).stderr, 'notice');
assert.equal(result.stdout, 'first\nlast\n');
await assert.rejects(executeForegroundCommand(
  `"${process.execPath}" -e "console.error('failure');process.exitCode=7"`, publish),
  { code: 7, stderr: 'failure\n' });
assert.equal(events.at(-1).exit_code, 7);
unsubscribe();
publish({ stdout: 'x'.repeat(9000), stderr: 'old\r\x1b[31mnew\x1b[0m\r\n' });
assert.equal(getCommandOutput(id).stdout.length, 8192);
assert.equal(getCommandOutput(id).truncated, true);
assert.equal(getCommandOutput(id).stderr, 'new');
assert.equal(events.at(-1).exit_code, 7);
clearCommandOutput();
assert.equal(getCommandOutput(id), undefined);
for (const [name, result] of [
  ['execute_ssh_command', { status: 'error', stdout: 'x'.repeat(500), exit_code: 7 }],
  ['execute_pc_command', { status: 'success', output: '[error] command failed (exit 7)\n' + 'x'.repeat(500) }],
] as const) {
  const call = { name, arguments: {}, result_preview: JSON.stringify(result).slice(0, 250) };
  assert.equal(describeToolCall(call).status, 'error');
}
