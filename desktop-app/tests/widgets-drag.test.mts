import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url),
  ts = require("typescript");
const { widgetCollisionTargets, layoutHeaderWidgets, widgetPlacementOptions, widgetSideBulgeBounds, floatingWidgetSize } =
  await import("../src/renderer/lib/widget-arrangement.ts");
assert.deepEqual(widgetPlacementOptions("win32").slice(-3), ["desktop", "taskbar", "tray"]);
assert.deepEqual(widgetPlacementOptions("linux"), ["floating", "panel", "top", "composer-left", "composer-right"]);
const { resolveWidgetShapeSize, desktopGripVisible } = await import("../src/main/widget-shape.ts");
const leftScreen = { scale: 1, workArea: { x: -1920, y: 360, width: 1920, height: 1040 } };
const mainScreen = { scale: 1, workArea: { x: 0, y: 0, width: 2560, height: 1400 } };
const displays = [leftScreen, mainScreen];
assert.ok(desktopGripVisible(displays, { x: -210, y: 540, width: 400, height: 300 }));
assert.ok(!desktopGripVisible(displays, { x: -210, y: 100, width: 400, height: 300 }));
const preferred = { width: 320, height: 180 };
assert.deepEqual(resolveWidgetShapeSize(preferred), preferred);
assert.deepEqual(resolveWidgetShapeSize(preferred, "horizontal"), { width: 280, height: 48 });
assert.deepEqual(resolveWidgetShapeSize(preferred, "vertical"), { width: 180, height: 120 });
assert.deepEqual(resolveWidgetShapeSize(preferred, "square", { width: 240, height: 120 }), { width: 240, height: 120 });
assert.deepEqual(resolveWidgetShapeSize(preferred, "vertical", { width: 120, height: 250 }), { width: 120, height: 120 });
const composer = { left: 396, top: 400, width: 400, height: 112 };
const sideItem = { left: 208, top: 400, width: 180, height: 112 };
assert.deepEqual(widgetSideBulgeBounds(sideItem, composer, 16), { left: 387, top: 416, width: 10, height: 80 });
assert.deepEqual(widgetSideBulgeBounds({ ...sideItem, left: 804 }, composer, 16),
  { left: 795, top: 416, width: 10, height: 80 });
assert.deepEqual(widgetSideBulgeBounds({ ...sideItem, top: 482, height: 30 }, composer, 24),
  { left: 387, top: 488, width: 10, height: 18 });
assert.equal(widgetSideBulgeBounds({ ...sideItem, top: 200 }, composer, 16), null);
const rects = [
  { id: "dock-top", left: 100, right: 500, top: 40, bottom: 80 },
  { id: "dock-item-one", left: 120, right: 200, top: 40, bottom: 80 },
];
assert.equal(
  widgetCollisionTargets({ x: 150, y: 60 }, rects)[0].id,
  "dock-item-one",
  "pointed item takes precedence over parent",
);
assert.equal(
  widgetCollisionTargets({ x: 400, y: 24 }, rects)[0].id,
  "dock-top",
  "header magnet catches a nearby pointer",
);
assert.equal(
  widgetCollisionTargets({ x: 400, y: 120 }, rects).length,
  0,
  "outside magnetic range stays floating",
);
assert.equal(
  widgetCollisionTargets(null, rects).length,
  0,
  "keyboard path remains a caller fallback",
);
const left = layoutHeaderWidgets(
  [{ id: "one", width: 160, dockPosition: 0.2 }],
  600,
)[0];
const right = layoutHeaderWidgets(
  [{ id: "one", width: 160, dockPosition: 0.8 }],
  600,
)[0];
assert(
  right.left > left.left + 200,
  "landing position follows the requested location",
);
for (const available of [160, 300, 600]) {
  const [widget] = layoutHeaderWidgets([{ id: "controls", width: 300 }], available);
  assert.equal(widget.width, Math.min(300, available), "header honours the widget's preferred width when there is room");
}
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
      assert(item.left >= edge - 1e-6, "neighbours never overlap");
      assert(item.left >= 0);
      assert(item.width >= 0);
      assert(
        item.left + item.width <= available + 1e-6,
        "never expands native header width",
      );
      edge = item.left + item.width;
    }
  }
const source = fs.readFileSync(
    new URL("../src/main/interactive-preview.ts", import.meta.url),
    "utf8",
  ),
  ast = ts.createSourceFile("preview.ts", source, ts.ScriptTarget.Latest, true);
let method: any, handler: any;
function walk(node: any) {
  if (ts.isMethodDeclaration(node) && node.name.getText(ast) === "snapshot")
    method = node;
  if (
    ts.isCallExpression(node) &&
    node.expression.getText(ast) === "contents.on" &&
    node.arguments[0]?.text === "ipc-message"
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
      return { toDataURL: () => "data:image/png;base64,fixture" };
    },
  },
  entry: any = {
    owner,
    visible: true,
    appearance: { state: { scopeId: "account-a" } },
    view: {
      webContents: { isDestroyed: () => false, capturePage: async () => image },
    },
  };
const code = ts.transpileModule(
  "exports.snapshot=async function(owner,id)" + method.body.getText(ast),
  {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  },
).outputText;
vm.runInNewContext(code, { exports: module.exports });
const receiver = { entries: new Map([["one", entry]]) };
assert.equal(
  await module.exports.snapshot.call(receiver, other, "one"),
  null,
  "another window cannot capture a widget",
);
assert.match(
  await module.exports.snapshot.call(receiver, owner, "one"),
  /^data:image/,
);
entry.visible = false;
assert.equal(await module.exports.snapshot.call(receiver, owner, "one"), null);
entry.visible = true;
entry.view.webContents.capturePage = async () => {
  entry.appearance.state.scopeId = "account-b";
  return image;
};
assert.equal(
  await module.exports.snapshot.call(receiver, owner, "one"),
  null,
  "account switch discards an in-flight thumbnail",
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
    id: "hover",
    owner: {
      send: () => {
        throw Error("unexpected forward");
      },
    },
  };
const js = ts.transpileModule(
  "exports.handler=function(event,channel,value)" + handler.body.getText(ast),
  {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  },
).outputText;
vm.runInNewContext(js, context);
const hoverReceiver = {
  entries: new Map([["hover", hoverEntry]]),
  emit: (_entry: any, _phase: any, detail: any) => phase.push(detail),
};
context.exports.handler.call(
  hoverReceiver,
  { senderFrame: frame },
  "appearance-shell:hover",
  true,
);
assert.equal(phase.at(-1).hovered, true);
hoverEntry.visible = false;
context.exports.handler.call(
  hoverReceiver,
  { senderFrame: frame },
  "appearance-shell:hover",
  true,
);
assert.equal(
  phase.at(-1).hovered,
  false,
  "hidden native surfaces cannot keep hover controls open",
);
console.log(
  "PASS widget drag: magnetic collision, free landing positions, non-overlap across widths, native hover and owner/account-safe thumbnails",
);

// Exercise the real drag-start callback with a small cached bitmap, never a second renderer.
const hostSource = fs.readFileSync(
  new URL("../src/renderer/components/WidgetsHost.tsx", import.meta.url),
  "utf8",
);
const hostAst = ts.createSourceFile(
  "WidgetsHost.tsx",
  hostSource,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX,
);
let startHandler: any;
function findStart(node: any) {
  if (ts.isJsxAttribute(node) && node.name.getText(hostAst) === "onDragStart")
    startHandler = node.initializer.expression;
  ts.forEachChild(node, findStart);
}
findStart(hostAst);
const instance = {
  id: "clock-one",
  name: "Clock",
  placement: "floating",
  width: 280,
  height: 160,
};
const dragState: any = {};
const { isWidgetPane, widgetPaneId } = require("../src/renderer/lib/chat-windows.ts");
const data = { current: { paneId: widgetPaneId(instance.id) } };
const dragContext: any = {
  exports: {},
  isWidgetPane,
  floatingWidgetSize,
  inPane: () => false,
  innerWidth: 1200, innerHeight: 760,
  workspace: { widgets: new Map([[data.current.paneId, { instance }]]) },
  startPoint: { current: { x: 0, y: 0 } },
  window: { electronAPI: { getZoomFactor: () => 1.25 } },
  document: {
    getElementById: () => ({
      getBoundingClientRect: () => ({
        left: 100,
        top: 200,
        width: 280,
        height: 160,
      }),
    }),
  },
  setDragged: (value: any) => {
    dragState.dragged = value;
  },
  dragPoint: { set: (value: any) => { dragState.point = value; } },
};
vm.runInNewContext(
  ts.transpileModule("exports.start=" + startHandler.getText(hostAst), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
    },
  }).outputText,
  dragContext,
);
dragContext.exports.start({
  activatorEvent: {},
  active: {
    id: instance.id,
    data,
    rect: {
      current: { initial: { left: 100, top: 200, width: 280, height: 160 } },
    },
  },
});
assert.equal(dragState.dragged, instance);
assert.equal(dragState.point.x, 240);
assert.equal(dragState.point.y, 280);
dragState.dragged = null;
dragContext.exports.start({
  activatorEvent: {clientX: 123, clientY: 210},
  active: { id: instance.id, data, rect: { current: { initial: { width: 24, height: 22 } } } },
});
assert.equal(
  dragState.dragged,
  instance,
  "the pointer activates the widget through its grip",
);
assert.deepEqual({ ...dragState.point }, { x: 123, y: 210 });
assert.deepEqual({ ...dragContext.startPoint.current }, {
  x: 123, y: 210, width: 280, height: 160, offsetX: 23, offsetY: 10, zoom: 1.25,
});
dragState.dragged = null;
dragContext.exports.start({ activatorEvent: {}, active: { id: "pane-" + data.current.paneId, data } });
assert.equal(dragState.dragged, instance, "a docked header can drag the same widget back");
dragState.dragged = null;
dragContext.exports.start({ active: { id: "removed-widget", data: { current: { paneId: "widget:removed-widget" } } } });
assert.equal(dragState.dragged, null);
const dockItem = { ...instance, placement: "top", width: 340, height: 204 };
dragContext.document.getElementById = () => ({
  getBoundingClientRect: () => ({ left: 400, top: 50, width: 84, height: 34 }),
});
for (const [shape, width, height] of [["auto", 340, 204], ["vertical", 180, 120]]) {
  dragContext.workspace.widgets.set(data.current.paneId, { instance: { ...dockItem, shape } });
  dragContext.exports.start({ activatorEvent: { clientX: 440, clientY: 94 }, active: { id: instance.id, data } });
  const held = dragContext.startPoint.current;
  assert.deepEqual([held.width, held.height], [width, height], "the dock slot is never the free size");
  assert.ok(held.y - held.offsetY >= 42, "undocking keeps the card below the title bar");
}
const { widgetDragInstances, widgetLayoutSize } =
  await import("../src/renderer/lib/widget-arrangement.ts");
assert.deepEqual(widgetLayoutSize(instance, 'horizontal', 1.25), { width: 350, height: 200, shape: 'auto' });
assert.deepEqual(widgetLayoutSize({ width: 280, height: 48 }, 'horizontal'), { width: 280, height: 48, shape: 'horizontal' });
const otherWidget = { ...instance, id: "other", placement: "top" };
const originals = [instance, otherWidget];
let preview = widgetDragInstances(
  originals,
  instance.id,
  { placement: "top" },
  { x: 400, y: 60 },
  { left: 100, width: 600 },
);
assert.equal(
  preview.length,
  originals.length,
  "drag never creates a cloned widget",
);
assert.equal(preview[0].id, instance.id);
assert.equal(preview[0].placement, "top");
assert.equal(preview[0].dockPosition, 0.5);
assert.equal(
  preview[1],
  otherWidget,
  "unaffected widgets retain their identity",
);
assert.equal(
  instance.placement,
  "floating",
  "preview does not save before drop",
);
preview = widgetDragInstances(
  originals,
  instance.id,
  { placement: "composer-left", beforeId: "other" },
  { x: 20, y: 500 },
);
assert.equal(preview[0].placement, "composer-left");
assert.equal(preview[0].width, instance.width, "a dock negotiates its own size");
for (const placement of ["floating", "top", "composer-left", "panel"]) {
  const saved = { ...instance, placement, sizing: "content" };
  const [held] = widgetDragInstances([saved], saved.id, null, { x: 400, y: 200 });
  assert.deepEqual([held.placement, held.width, held.height, held.sizing], ["floating", 280, 160, "content"]);
  const [released] = widgetDragInstances([saved], undefined, null, { x: 400, y: 200 });
  assert.equal(released, saved);
  assert.deepEqual([released.width, released.height, released.sizing], [280, 160, "content"]);
}

const { widgetJellyDeformation } =
  await import("../src/renderer/lib/widget-arrangement.ts");
for (const [vx, vy] of [
  [0, 0],
  [100, 200],
  [10000, -50000],
  [-1e9, 1e9],
]) {
  const shape = widgetJellyDeformation(vx, vy, true);
  assert(shape.scaleX >= 0.96 && shape.scaleX <= 1.06);
  assert(shape.scaleY >= 0.96 && shape.scaleY <= 1.06);
  assert(Math.abs(shape.rotate) <= 2.5);
}
assert.deepEqual(widgetJellyDeformation(5000, 5000, false), {
  scaleX: 1,
  scaleY: 1,
  rotate: 0,
});
assert.deepEqual(widgetJellyDeformation(0, 0, true), {
  scaleX: 1,
  scaleY: 1,
  rotate: 0,
});
console.log(
  "PASS jelly presentation: one instance, preserved pickup geometry, safe deformation, rest/reduced-motion targets and responsive docking",
);

// Drive the real spring with a controllable display clock, including a retarget
// while moving. The layout box has no measurement API and stays at its full size.
const { createWidgetMotion } = await import("../src/renderer/lib/widget-motion.ts");
const frames = new Map<number, FrameRequestCallback>();
let frameId = 0, timestamp = performance.now(), completions = 0;
globalThis.requestAnimationFrame = (fn) => { frames.set(++frameId, fn); return frameId; };
globalThis.cancelAnimationFrame = (id) => { frames.delete(id); };
const stepFrame = () => {
  timestamp += 1000 / 60;
  const callbacks = [...frames.values()];
  frames.clear();
  callbacks.forEach(fn => fn(timestamp));
};
const surface = { style: { transform: "", translate: "" } };
const base = { left: 100, top: 200, width: 280, height: 160 };
const spring = createWidgetMotion(surface as HTMLElement, base, () => completions++);
const pickup = { ...base, left: 220, top: 260 };
for (let sample = 0; sample < 100; sample++) {
  spring.move(base, { ...pickup, left: pickup.left + sample }, false, true);
}
assert.equal(frames.size, 1, "input bursts schedule just one animation frame");
stepFrame();
assert.match(surface.style.transform, /rotate\((?!0deg)/, "the moving surface deforms");
for (let frame = 0; frame < 120; frame++) stepFrame();
assert.equal(frames.size, 0, "holding the widget still stops animation work");
assert.equal(completions, 1);
assert.ok(surface.style.transform.includes("scale("), "the held widget retains its size at rest");
const dock = { left: 42, top: 64, width: 180, height: 32 };
spring.move(dock, dock, false, false);
assert.ok(surface.style.transform, "switching the layout box keeps the visual rectangle in flight");
for (let frame = 0; frame < 120; frame++) stepFrame();
assert.equal(surface.style.transform, "", "the settled native view has an untransformed final slot");
assert.equal(completions, 2);
spring.move(base, pickup, false, true);
stepFrame();
const expanding = { ...surface.style };
spring.follow(pickup.left + 20, pickup.top + 10);
assert.notEqual(surface.style.translate, expanding.translate);
assert.equal(surface.style.transform, expanding.transform, "the pointer does not interrupt expansion");
assert.equal(frames.size, 1);
spring.move(base, base, true, false);
assert.equal(frames.size, 0, "reduced motion jumps to the final target and cancels pending work");
assert.equal(surface.style.transform, "");
assert.equal(surface.style.translate, "");
spring.stop();
delete (globalThis as any).requestAnimationFrame;
delete (globalThis as any).cancelAnimationFrame;

// Run the actual placement synchronizer: a frozen container must not resize its
// hidden native renderer on each animation frame; revealing sends final geometry.
const presentationSource = fs.readFileSync(new URL('../src/renderer/components/InteractivePreview.tsx', import.meta.url), 'utf8');
const presentationAst = ts.createSourceFile('InteractivePreview.tsx', presentationSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let syncNode: any;
function findSync(node: any) {
  if (ts.isVariableDeclaration(node) && node.name.getText(presentationAst) === 'sync') syncNode = node.initializer;
  ts.forEachChild(node, findSync);
}
findSync(presentationAst);
const placements: any[] = [];
let measurements = 0;
const element = {
  ownerDocument: { querySelectorAll: () => [] },
  parentElement: null,
  getBoundingClientRect: () => { measurements++; return { x: 120, y: 200, left: 120, top: 200, right: 400, bottom: 360, width: 280, height: 160 }; },
  getClientRects: () => [1], contains: () => false,
};
const presentationContext: any = {
  exports: {}, bridge: 'appearance-chat-list-v1', expanded: false, visible: false, stopped: false, phase: 'ready', devicePixelRatio: 1,
  innerWidth: 1200, innerHeight: 800, id: { current: 'one' }, slot: { current: element },
  expandedSlot: { current: null }, appearanceRef: { current: null }, overlay: { current: null },
  requestAnimationFrame: () => 1,
  nativeViewCovered: require('../src/renderer/lib/use-tool-viewport.ts').nativeViewCovered,
  getComputedStyle: () => ({ visibility: 'visible', overflowX: 'visible', overflowY: 'visible' }),
  window: { electronAPI: { interactivePlace: (p: any) => { placements.push(p); return Promise.resolve(); } } },
};
vm.runInNewContext(ts.transpileModule('exports.make=function(){let frame=0,last="";const sync=' + syncNode.getText(presentationAst) + ';return sync}', {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText, presentationContext);
const syncPlacement = presentationContext.exports.make();
syncPlacement();
assert.equal(placements.length, 1);
assert.equal(placements[0].visible, false);
for (let frame = 0; frame < 60; frame++) syncPlacement();
assert.equal(placements.length, 1, 'frozen animation emits no geometry IPC');
assert.equal(measurements, 1, 'frozen animation does not repeatedly measure the native slot');
presentationContext.visible = true;
syncPlacement();
assert.equal(placements.length, 2);
assert.equal(placements[1].visible, true);
assert.equal(placements[1].bounds.width, 280);
console.log('PASS actual presentation handoff: hidden geometry work suppressed, final live bounds restored');
