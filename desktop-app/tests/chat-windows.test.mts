import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { widgetWindowHit, availablePlacements, closeMainPane, dockPane, panes, readWindowLayout, removePane, replaceNode, windowAreas, withMainPane } = require('../src/renderer/lib/chat-windows.ts');
const { recentChats } = require('../src/renderer/lib/chat-list-order.ts');
const { TOOL_CATALOG } = require('../src/main/tool-surfaces-types.ts');
const { parseSavedWorkspace, persistentWindows, widgetGeometry } = require('../src/renderer/lib/chat-workspace.ts');

test('floating widgets dock at the rim and in explicit vacancies, leaving the interior free', () => {
  const box = { left: 620, top: 100, right: 820, bottom: 600 };
  const hit = (x: number, target = 'workspace', edge = 'right') => widgetWindowHit({ x, y: 200 }, { target, edge }, box);
  assert.ok(hit(812));
  assert.ok(!hit(720) && !hit(821));
  assert.ok(!hit(720, 'main', 'fill'));
  assert.ok(hit(720, 'empty', 'fill') && hit(720, 'space', 'fill'));
});

test('named workspaces retain widget panes without stale tab IDs or widget contents', () => {
  const tree = dockPane('main', 'widget:clock-1', 'workspace', 'top-right');
  const filled = dockPane(tree, 'web:12', 'empty', 'fill');
  const windows = persistentWindows(filled);
  assert.deepEqual(panes(windows), ['main', 'widget:clock-1']);
  const widget = { id: 'clock-1', placement: 'top', x: 1, y: 2, width: 300, height: 120, shape: 'auto', dockPosition: .6 };
  const widgets = widgetGeometry([{ ...widget, config: 'private' }, { ...widget, placement: 'tray' }]);
  assert.deepEqual(widgets, [widget]);
  const current = { windows, tabs: [], tools: ['map'] };
  const preset = { ...current, name: 'Research', mainId: 7, widgets };
  assert.deepEqual(parseSavedWorkspace(current), { ...current, presets: [] });
  assert.deepEqual(parseSavedWorkspace({ ...current, presets: [preset] }).presets, [preset]);
  assert.equal(readWindowLayout(replaceNode(tree, 'empty', 'widget:clock-1')), 'main');
  assert.equal(readWindowLayout('widget:'), 'main');
  assert.equal(closeMainPane(windows).tree, 'widget:clock-1');
});

test('returning a detached panel can reuse a blank main slot even after rearranging', () => {
  const tree = dockPane('main', 'terminal2', 'workspace', 'right');
  for (const id of ['activity', 'terminal', 'widget:clock-1', 'web:12']) {
    assert.deepEqual(panes(dockPane(tree, id, 'main', 'fill', true)), [id, 'terminal2']);
    assert.equal(dockPane(tree, id, 'main', 'fill', false), tree);
  }
  assert.equal(dockPane(tree, 'terminal2', 'main', 'fill', true), tree);
});

test('browser placement offers free quarters and preserves existing panes', () => {
  assert.equal(availablePlacements('main').size, 8);
  const tree = dockPane('main', 'web:12', 'workspace', 'top-right');
  assert.deepEqual([...availablePlacements(tree).keys()], ['bottom-right']);
  const filled = dockPane(tree, 'terminal', 'empty', 'fill');
  const slots = availablePlacements(filled);
  assert.deepEqual([...slots.keys()], ['top-left', 'bottom-left']);
  const { target, edge } = slots.get('bottom-left');
  const full = dockPane(filled, 'web:13', target, edge);
  assert.equal(availablePlacements(full).size, 0);
  assert.deepEqual(panes(full), ['main', 'web:13', 'web:12', 'terminal']);
});

test('each catalog tool restores as one movable pane alongside activity and a chat', () => {
  for (const { id } of TOOL_CATALOG) {
    const tree = dockPane(dockPane('main', 'activity', 'workspace', 'right'), id, 'activity', 'bottom');
    const restored = readWindowLayout(JSON.parse(JSON.stringify(tree)));
    assert.deepEqual(restored, tree);
    const moved = dockPane(restored, id, 'workspace', 'left');
    assert.deepEqual(panes(moved), [id, 'main', 'activity']);
    assert.equal(readWindowLayout(replaceNode(moved, 'activity', id)), 'main');
  }
});

test('recent choices span folders, skip open chats and preserve the sidebar order', () => {
  const chats = [
    { id: 1, folder_id: 1, created_at: 20 },
    { id: 2, folder_id: 1, created_at: 1, updated_at: 15 },
    { id: 3, folder_id: 2, created_at: 3, updated_at: 30 },
    { id: 4, folder_id: null, created_at: 20 },
    { id: 5, folder_id: null, created_at: 45 },
  ];
  assert.deepEqual(recentChats(chats, new Set([2, 5])).map(c => c.id), [3, 4, 1]);
  assert.deepEqual(chats.map(c => c.id), [1, 2, 3, 4, 5]);
});

test('a panel can fill a quarter, move and survive closing the main chat without becoming a chat', () => {
  const solo = dockPane('main', 'main', 'workspace', 'top-left');
  const filled = dockPane(solo, 'activity', 'empty', 'fill');
  assert.equal(readWindowLayout(filled), filled);
  const moved = dockPane(filled, 'activity', 'workspace', 'bottom');
  assert.deepEqual(panes(moved), ['main', 'activity']);
  assert.deepEqual(closeMainPane(moved), { next: null, tree: moved });
  const activityOnly = removePane(moved, 'main');
  assert.equal(readWindowLayout(activityOnly), 'activity');
  assert.deepEqual(panes(withMainPane(activityOnly)), ['main', 'activity']);
  const three = dockPane(moved, 5, 'activity', 'right');
  assert.equal(closeMainPane(three).next, 5);
  assert.deepEqual(panes(closeMainPane(three).tree), ['activity', 'main']);
  assert.equal(readWindowLayout(replaceNode(three, 5, 'activity')), 'main');
  assert.equal(readWindowLayout(replaceNode(three, 5, 'unknown')), 'main');
});

test('a solo drag reserves the other half without creating a chat or losing a resize', () => {
  for (const edge of ['left', 'right', 'top', 'bottom']) {
    const layout = dockPane('main', 'main', 'main', edge);
    assert.equal(layout.axis, edge === 'left' || edge === 'right' ? 'x' : 'y');
    assert.equal(layout.first, edge === 'top' || edge === 'left' ? 'main' : 'empty');
    assert.deepEqual(readWindowLayout(JSON.parse(JSON.stringify(layout))), layout);
    assert.equal(removePane(layout, 'empty'), 'main');
    assert.deepEqual(closeMainPane(layout), { next: null, tree: 'main' });
    const swapped = dockPane(layout, 'main', 'empty', 'fill');
    assert.deepEqual(panes(swapped), panes(layout).reverse());
    const pair = dockPane({ ...layout, ratio: .4 }, 8, 'empty', 'fill');
    assert.equal(pair.ratio, .4);
    assert.deepEqual(panes(pair), panes(layout).map((id: string) => id === 'empty' ? 8 : id));
  }
});

test('workspace edges move a right pane to the bottom, including over its own old area', () => {
  for (const neighbour of ['empty', 7]) {
    const right = { axis: 'x', ratio: .42, first: neighbour, second: 'main' };
    const below = dockPane(right, 'main', 'workspace', 'bottom');
    assert.deepEqual(below, { axis: 'y', ratio: .5, first: neighbour, second: 'main' });
    assert.equal(right.ratio, .42);
  }
});

test('quarter layouts offer a single picker and keep all chats through snap, swap and restore', () => {
  const snap = (tree: any, id: string | number, zone: string) => dockPane(tree, id, 'workspace', zone);
  const rects = (tree: any) => windowAreas(tree, 1200, 900).windows;
  for (const zone of ['top-left', 'top-right', 'bottom-left', 'bottom-right']) {
    const single = snap('main', 'main', zone);
    assert.deepEqual(rects(single).get('main'), {
      x: zone.endsWith('left') ? 0 : 600, y: zone.startsWith('top') ? 0 : 450, width: 600, height: 450,
    });
    assert.equal(panes(single).length, 2);
    assert.equal(removePane(single, 'empty'), 'main');
    assert.deepEqual(readWindowLayout(JSON.parse(JSON.stringify(single))), single);
    const pair = dockPane(single, 1, 'empty', 'fill');
    assert.deepEqual(rects(pair).get('main'), rects(single).get('main'));
    assert.equal(panes(pair).includes('empty'), true);
    assert.equal(closeMainPane(pair).next, 1);
  }
  const one = snap('main', 'main', 'top-right');
  const pair = snap(one, 1, 'bottom-left');
  const three = snap(pair, 2, 'bottom-right');
  const grid = snap(three, 3, 'top-left');
  assert.deepEqual(panes(grid), [3, 1, 'main', 2]);
  assert.deepEqual(panes(snap(grid, 1, 'top-right')), [3, 'main', 1, 2]);
  assert.equal(snap(grid, 4, 'bottom-right'), grid);
  for (const zone of ['left', 'top', 'bottom', 'right', 'top-left', 'bottom-right']) {
    const moved = snap(grid, 'main', zone);
    assert.deepEqual(new Set(panes(moved)), new Set(['main', 1, 2, 3]));
    assert.equal(readWindowLayout(moved), moved);
  }
});

test('closing the main pane preserves the other split and its proportions', () => {
  const side = { axis: 'y', ratio: .42, first: 7, second: 9 };
  const tree = { axis: 'x', ratio: .5, first: 'main', second: side };
  const first = closeMainPane(tree);
  assert.deepEqual(first, { next: 7, tree: { ...side, first: 'main' } });
  assert.deepEqual(closeMainPane(first.tree), { next: 9, tree: 'main' });
  assert.deepEqual(closeMainPane(dockPane('main', 7, 'main', 'left')), { next: 7, tree: 'main' });
  assert.deepEqual(closeMainPane('main'), { next: null, tree: 'main' });
});

test('docking, resizing and moving preserve the other windows', () => {
  const pair = dockPane('main', 7, 'main', 'right');
  const triple = dockPane(pair, 9, 7, 'bottom');
  const { windows, handles } = windowAreas(triple, 1200, 900);
  assert.deepEqual(windows.get(7), { x: 600, y: 0, width: 600, height: 450 });
  assert.deepEqual(windows.get(9), { x: 600, y: 450, width: 600, height: 450 });
  const split = handles[0].split;
  const resized = replaceNode(triple, split, { ...split, ratio: .4 });
  assert.equal(windowAreas(resized, 1200, 900).windows.get(7)?.width, 720);
  assert.deepEqual(readWindowLayout(JSON.parse(JSON.stringify(resized))), resized);
  const moved = dockPane(resized, 'main', 9, 'left');
  assert.deepEqual(panes(moved), [7, 'main', 9]);
  assert.deepEqual(removePane(removePane(moved, 9), 7), 'main');
});

test('a tool can own the workspace, split, and survive the last chat closing', () => {
  const solo = dockPane('main', 'notebook', 'main', 'fill', true);
  assert.equal(solo, 'notebook');
  assert.equal(dockPane('main', 'notebook', 'main', 'fill'), 'main');
  assert.equal(readWindowLayout(solo), solo);
  const quarter = dockPane('main', solo, 'workspace', 'top-left', true);
  assert.deepEqual(quarter, dockPane(solo, solo, 'workspace', 'top-left'));
  assert.equal(removePane(quarter, 'empty'), solo);
  assert.deepEqual(panes(removePane(quarter, 'space')), [solo, 'empty']);
  assert.equal(removePane(quarter, solo), 'main');
  assert.deepEqual(panes(withMainPane(quarter)), [solo, 'empty', 'main']);
  const pair = dockPane(solo, 'tasks', solo, 'right');
  assert.deepEqual(panes(readWindowLayout(pair)), [solo, 'tasks']);
  assert.deepEqual(closeMainPane(withMainPane(pair)), { next: null, tree: pair });
  assert.equal(removePane(solo, solo), 'main');
  assert.equal(readWindowLayout(replaceNode(pair, 'tasks', 7)), 'main');
});

test('restored conversations have one main view and up to three distinct companions', () => {
  const four = dockPane(dockPane(dockPane('main', 1, 'main', 'right'), 2, 1, 'top'), 3, 2, 'left');
  assert.equal(readWindowLayout(four), four);
  assert.equal(dockPane(four, 4, 'main', 'right'), four);
  assert.equal(panes(dockPane(four, 2, 3, 'bottom')).length, 4);
  for (const other of [null, 1, {}, { axis: 'x', first: 'main', second: 'main', ratio: .5 },
    { axis: 'y', first: 'main', second: 1, ratio: 2 }]) {
    assert.equal(readWindowLayout(other), 'main');
  }
  for (const area of windowAreas(four, 360, 300).windows.values()) {
    assert.ok(area.width >= 330 && area.height >= 270);
  }
});
