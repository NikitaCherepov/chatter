import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { describeToolCall, groupToolActivities } = require('../src/renderer/lib/tool-activity.ts');
const note = describeToolCall({ name: 'save_note', arguments: '{"title":"Weekend"}', result_preview: 'Note saved: #12' });
assert.equal(note.confirmed, true);
assert.equal(note.target, 'Weekend');
assert.equal(describeToolCall({name:'save_note',arguments:{},result_preview:'Pending approval'}).confirmed,false);
assert.equal(describeToolCall({name:'custom_tool',arguments:'bad json'}).status,'unknown');
for (const result of ['Tool error x: failed','Error: bad title','{"ok":false}', '{"error":"denied"}', '{"success":false,"data":', 'Tool "x" is disabled by current restriction settings.']) {
  assert.equal(describeToolCall({ name:'custom_tool', arguments:{}, result_preview:result }).status,'error',result);
}
for (const result of ['{"error":null}', '{"error":false}', '{"error":""}', 'Article discusses error handling.']) {
  assert.equal(describeToolCall({ name:'web_reader', arguments:{}, result_preview:result }).status,'returned',result);
}
const calls = Array.from({length:7},(_,i)=>({name:'web_search',arguments:{query:String(i)},result_preview:'Results'}));
calls.push({name:'set_display_state',arguments:{},result_preview:'Done'} as any);
calls.push({name:'set_display_state',arguments:{},result_preview:'Error: not supported'} as any);
const groups = groupToolActivities(calls);
assert.equal(groups.visible.length,4,'three ordinary results plus every error');
assert.equal(groups.visible.at(-1).status,'error','an internal error is never hidden');
assert.equal(groups.more.length,4);
assert.equal(groups.internal.length,1);
console.log('PASS: tool labels, explicit confirmation, malformed arguments, truncated errors, overflow and internal calls');

for(const name of ['execute_pc_command','execute_ssh_command']){
 for(const running of [true,false]){
  const args={command:'echo ok',description:'  Проверяю доступность сервера  '};
  const row=describeToolCall({name,running,arguments:running?args:JSON.stringify(args),result_preview:running?undefined:'{"status":"success"}'});
  assert.equal(row.description,'Проверяю доступность сервера');assert.equal(row.target,'echo ok');
 }
 assert.equal(describeToolCall({name,arguments:{description:null}}).description,'');
 assert.equal(describeToolCall({name,arguments:{description:'x'.repeat(500)}}).description.length,400);
}
assert.equal(describeToolCall({name:'search_web',arguments:{description:'Unrelated',query:'test'}}).description,'');
console.log('PASS: command intent survives streaming, persisted JSON arguments and malformed/legacy descriptions');

const { groupImageInspections } = require('../src/renderer/lib/tool-activity.ts');
const viewRow = (url: string, args: unknown = { image_url: url }) => ({
  step: { type: 'tool', call: { name: 'describe_image', arguments: args, image_views: [{ url }] } },
});
const first = viewRow('a');
const crop = viewRow('a', JSON.stringify({ image_url: 'a', x: 10, y: 20 }));
const read = { step: { type: 'tool', call: { name: 'read_file' } } };
const grouped = groupImageInspections([first, crop, read, crop, viewRow('b')]);
assert.deepEqual(grouped.map(row => row.inspections?.length), [2, undefined, 1, 1]);
assert.equal(grouped[1], read);
assert.equal('inspections' in first, false);
const pending = { step: { type: 'tool', call: { name: 'describe_image', running: true, arguments: { image_url: 'a' } } } };
assert.equal(groupImageInspections([first, pending]).length, 1);
const failed = { step: { type: 'tool', call: { ...crop.step.call, result_preview: '{"status":"error"}' } } };
assert.equal(groupImageInspections([first, failed, crop]).length, 3);
const local = { file_path: 'C:/photos/1.jpg' };
assert.equal(groupImageInspections([viewRow('thumb1', local), viewRow('thumb2', local)]).length, 1);
console.log('PASS: consecutive image views, intervening document, pending previews, errors and local thumbnails');
