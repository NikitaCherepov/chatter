import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url),
  ts = require('typescript');
const { widgetCollisionTargets, layoutHeaderWidgets } =
  await import('../src/renderer/lib/widget-arrangement.ts');
const rects = [
  { id: 'dock-top', left: 100, right: 500, top: 40, bottom: 80 },
  { id: 'dock-item-one', left: 120, right: 200, top: 40, bottom: 80 },
];
assert.equal(
  widgetCollisionTargets({ x: 150, y: 60 }, rects)[0].id,
  'dock-item-one',
  'pointed item takes precedence over parent',
);
assert.equal(
  widgetCollisionTargets({ x: 400, y: 24 }, rects)[0].id,
  'dock-top',
  'header magnet catches a nearby pointer',
);
assert.equal(
  widgetCollisionTargets({ x: 400, y: 120 }, rects).length,
  0,
  'outside magnetic range stays floating',
);
assert.equal(
  widgetCollisionTargets(null, rects).length,
  0,
  'keyboard path remains a caller fallback',
);
const left = layoutHeaderWidgets([{ id: 'one', width: 160, dockPosition: 0.2 }], 600)[0];
const right = layoutHeaderWidgets([{ id: 'one', width: 160, dockPosition: 0.8 }], 600)[0];
assert(right.left > left.left + 200, 'landing position follows the requested location');
for (const available of [0, 64, 120, 240, 600, 1000])
  for (let n = 1; n <= 12; n++) {
    const items = Array.from({ length: n }, (_, i) => ({
      id: String(i),
      width: 80 + ((i * 137) % 400),
      dockPosition: ((i * 73) % 100) / 100,
    }));
    const layout = layoutHeaderWidgets(items, available);
    assert.equal(layout.length, n);
    let edge = 0;
    for (const item of layout) {
      assert(item.left >= edge - 1e-6, 'neighbours never overlap');
      assert(item.left >= 0);
      assert(item.width >= 0);
      assert(item.left + item.width <= available + 1e-6, 'never expands native header width');
      edge = item.left + item.width;
    }
  }
const source = fs.readFileSync(
    new URL('../src/main/interactive-preview.ts', import.meta.url),
    'utf8',
  ),
  ast = ts.createSourceFile('preview.ts', source, ts.ScriptTarget.Latest, true);
let method: any, handler: any;
function walk(node: any) {
  if (ts.isMethodDeclaration(node) && node.name.getText(ast) === 'snapshot') method = node;
  if (
    ts.isCallExpression(node) &&
    node.expression.getText(ast) === 'contents.on' &&
    node.arguments[0]?.text === 'ipc-message'
  )
    handler = node.arguments[1];
  ts.forEachChild(node, walk);
}
walk(ast);
const module: any = { exports: {} },
  owner = {},
  other = {},
  image = {
    getSize: () => ({ width: 640 }),
    resize: ({ width }: any) => {
      assert.equal(width, 480);
      return { toDataURL: () => 'data:image/png;base64,fixture' };
    },
  },
  entry: any = {
    owner,
    visible: true,
    appearance: { state: { scopeId: 'account-a' } },
    view: { webContents: { isDestroyed: () => false, capturePage: async () => image } },
  };
const code = ts.transpileModule(
  'exports.snapshot=async function(owner,id)' + method.body.getText(ast),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
).outputText;
vm.runInNewContext(code, { exports: module.exports });
const receiver = { entries: new Map([['one', entry]]) };
assert.equal(
  await module.exports.snapshot.call(receiver, other, 'one'),
  null,
  'another window cannot capture a widget',
);
assert.match(await module.exports.snapshot.call(receiver, owner, 'one'), /^data:image/);
entry.visible = false;
assert.equal(await module.exports.snapshot.call(receiver, owner, 'one'), null);
entry.visible = true;
entry.view.webContents.capturePage = async () => {
  entry.appearance.state.scopeId = 'account-b';
  return image;
};
assert.equal(
  await module.exports.snapshot.call(receiver, owner, 'one'),
  null,
  'account switch discards an in-flight thumbnail',
);
const sent: any[] = [],
  phase: any[] = [],
  frame = {},
  hoverEntry: any = { visible: true, ready: true, appearance: {} },
  context: any = {
    exports: {},
    sample: null,
    contents: { mainFrame: frame },
    entry: hoverEntry,
    id: 'hover',
    owner: {
      send: () => {
        throw Error('unexpected forward');
      },
    },
  };
const js = ts.transpileModule(
  'exports.handler=function(event,channel,value)' + handler.body.getText(ast),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
).outputText;
vm.runInNewContext(js, context);
const hoverReceiver = {
  entries: new Map([['hover', hoverEntry]]),
  emit: (_entry: any, _phase: any, detail: any) => phase.push(detail),
};
context.exports.handler.call(hoverReceiver, { senderFrame: frame }, 'appearance-shell:hover', true);
assert.equal(phase.at(-1).hovered, true);
hoverEntry.visible = false;
context.exports.handler.call(hoverReceiver, { senderFrame: frame }, 'appearance-shell:hover', true);
assert.equal(phase.at(-1).hovered, false, 'hidden native surfaces cannot keep hover controls open');
console.log(
  'PASS widget drag: magnetic collision, free landing positions, non-overlap across widths, native hover and owner/account-safe thumbnails',
);

// Exercise the real drag-start callback: hiding the native surface must also
// populate the overlay and the header's insertion preview, including on a cold capture.
const hostSource = fs.readFileSync(
  new URL('../src/renderer/components/WidgetsHost.tsx', import.meta.url), 'utf8',
);
const hostAst = ts.createSourceFile('WidgetsHost.tsx', hostSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let startHandler: any;
function findStart(node: any) {
  if (ts.isJsxAttribute(node) && node.name.getText(hostAst) === 'onDragStart')
    startHandler = node.initializer.expression;
  ts.forEachChild(node, findStart);
}
findStart(hostAst);
assert(startHandler, 'real drag start callback exists');
const instance = { id: 'clock-one', name: 'Clock', width: 280, height: 160 };
const dragState: any = {};
const dragContext: any = {
  exports: {}, instances: [instance], widgets: { scope: 'account-a' },
  snapshots: { current: new Map() },
  pointerX: { set: (x: number) => { dragState.x = x; } },
  setDragged: (value: any) => { dragState.dragged = value; },
  setDragging: (value: boolean) => { dragState.dragging = value; },
  setDragImage: (value: string | null) => { dragState.image = value; },
  setDragWidth: (value: number) => { dragState.width = value; },
};
vm.runInNewContext(ts.transpileModule('exports.start=' + startHandler.getText(hostAst), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText, dragContext);
const dragEvent = { active: { id: instance.id, rect: { current: { initial: { left: 100, width: 280 } } } } };
dragContext.exports.start(dragEvent);
assert.equal(dragState.dragged, instance, 'the overlay and docking ghost receive the grabbed widget');
assert.equal(dragState.dragging, true);
assert.equal(dragState.image, null, 'no thumbnail still renders the named fallback');
assert.equal(dragState.width, 280);
assert.equal(dragState.x, 240);
dragContext.snapshots.current.set('account-a:clock-one', 'data:image/png;base64,fixture');
dragContext.exports.start(dragEvent);
assert.equal(dragState.image, 'data:image/png;base64,fixture', 'a warm capture follows the pointer');
dragState.dragging = false;
dragContext.exports.start({ active: { id: 'removed-widget' } });
assert.equal(dragState.dragging, false, 'stale widget cannot hide all native surfaces');
console.log('PASS actual drag start: visible overlay with and without cached image, header ghost and stale-id guard');
