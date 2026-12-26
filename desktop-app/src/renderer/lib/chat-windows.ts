import { toolKind, type ToolKind } from '../../main/tool-surfaces-types';

// Stable slot IDs keep the existing layout format. Only pane placement is persisted.
export const activityIds = ['activity', 'activity2', 'activity3', 'activity4'] as const;
export const terminalIds = ['terminal', 'terminal2', 'terminal3', 'terminal4'] as const;
export const panelIds = [...activityIds, ...terminalIds] as const;
export const isActivity = (id: unknown): id is typeof activityIds[number] => activityIds.some(key => id === key);
export const isTerminal = (id: unknown): id is typeof terminalIds[number] => terminalIds.some(key => id === key);
export type TabPane = `web:${number}`;
export const isTabPane = (id: unknown): id is TabPane => typeof id === 'string' && /^web:\d+$/.test(id);
export type WidgetPaneId = `widget:${string}`;
export const widgetPaneId = (id: string): WidgetPaneId => `widget:${id}`;
export const isWidgetPane = (id: unknown): id is WidgetPaneId => typeof id === 'string' && /^widget:[\w-]{1,128}$/.test(id);
export type PanelId = typeof panelIds[number] | ToolKind | TabPane | WidgetPaneId;
export type PaneId = 'main' | 'empty' | number | PanelId;
export type Edge = 'left' | 'right' | 'top' | 'bottom';
export type SnapZone = Edge | `${'top' | 'bottom'}-${'left' | 'right'}`;
export type DockTarget = PaneId | 'space' | 'workspace';
export type WindowChoice = PanelId | number | 'new';
export type Placement = { target: DockTarget; edge: SnapZone | 'fill' };
// Floating cards can rest near the perimeter. Only the outer strip of a
// split target grabs them. Explicit vacancies accept the whole rectangle.
export function widgetWindowHit(point: { x: number; y: number }, { target, edge }: Placement,
  rect: Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>) {
  const { x, y } = point;
  if (x < rect.left || x >= rect.right || y < rect.top || y >= rect.bottom) return false;
  if (edge === 'fill') return target === 'empty' || target === 'space';
  if (target !== 'workspace') return false;
  const depth = 36;
  return (edge.includes('left') && x - rect.left <= depth)
    || (edge.includes('right') && rect.right - x <= depth)
    || (edge.includes('top') && y - rect.top <= depth)
    || (edge.includes('bottom') && rect.bottom - y <= depth);
}

// A quarter can leave two separate spaces. Only 'empty' renders a picker.
export type WindowLayout = PaneId | 'space' | Split;
export type Split = { axis: 'x' | 'y'; ratio: number; first: WindowLayout; second: WindowLayout };
export const MAX_PANES = 4;
export const clampRatio = (ratio: number) => Math.min(.78, Math.max(.22, ratio));

export function panes(tree: WindowLayout): PaneId[] {
  if (tree === 'space') return [];
  return typeof tree === 'object' ? [...panes(tree.first), ...panes(tree.second)] : [tree];
}

export function readWindowLayout(value: unknown): WindowLayout {
  const seen = new Set<PaneId | 'space'>();
  function valid(node: any, depth: number): node is WindowLayout {
    if (depth >= MAX_PANES) return false;
    if (node === 'main' || node === 'empty' || node === 'space' || panelIds.includes(node) || toolKind(node) || isWidgetPane(node) || (Number.isSafeInteger(node) && node > 0)) {
      if (seen.has(node) || seen.size >= MAX_PANES) return false;
      seen.add(node);
      return true;
    }
    return !!node && (node.axis === 'x' || node.axis === 'y') &&
      clampRatio(node.ratio) === node.ratio && valid(node.first, depth + 1) && valid(node.second, depth + 1);
  }
  if (!valid(value, 0) || (seen.has('space') && !seen.has('empty'))) return 'main';
  // Only a conversation needs a main stream owner. A workspace can contain just tools.
  if (seen.has('main')) return value;
  const ids = [...seen];
  return ids.some(id => toolKind(id) || isWidgetPane(id) || isActivity(id) || isTerminal(id)) && !ids.some(id => typeof id === 'number') ? value : 'main';
}

export function replaceNode(tree: WindowLayout, target: WindowLayout, replacement: WindowLayout): WindowLayout {
  if (tree === target) return replacement;
  if (typeof tree !== 'object') return tree;
  const first = replaceNode(tree.first, target, replacement);
  const second = replaceNode(tree.second, target, replacement);
  return first === tree.first && second === tree.second ? tree : { ...tree, first, second };
}

function without(tree: WindowLayout, id: PaneId | 'space'): WindowLayout {
  if (typeof tree !== 'object') return tree;
  if (tree.first === id) return tree.second;
  if (tree.second === id) return tree.first;
  const first = without(tree.first, id);
  const second = without(tree.second, id);
  return first === tree.first && second === tree.second ? tree : { ...tree, first, second };
}

export function removePane(tree: WindowLayout, id: PaneId | 'space'): WindowLayout {
  if (tree === id) return 'main';
  const rest = without(tree, id);
  if (tree === rest) return tree;
  if (panes(rest).every(item => item === 'empty')) return 'main';
  return id === 'empty' || id === 'main' ? without(rest, 'space') : rest;
}

// Library navigation returns to the main conversation. Explicit drops choose their own split.
export function withMainPane(tree: WindowLayout): WindowLayout {
  const ids = panes(tree);
  if (ids.includes('main')) return tree;
  if (ids.includes('empty')) return dockPane(tree, 'main', 'empty', 'fill');
  if (ids.length === 1 && !isActivity(tree) && !isTerminal(tree) && !isTabPane(tree)) return 'main';
  if (ids.length === MAX_PANES) return replaceNode(tree, ids[0], 'main');
  return split('left', 'main', tree);
}

// Collapse the vacated split first. Only the neighbour's role changes, not its position.
export function closeMainPane(tree: WindowLayout) {
  const ids = panes(tree).filter(id => id === 'main' || typeof id === 'number');
  const index = ids.indexOf('main');
  const next = ids[index + 1] ?? ids[index - 1];
  if (typeof next !== 'number') {
    const rest = removePane(tree, 'empty');
    return { next: null, tree: panes(rest).some(id => toolKind(id) || isWidgetPane(id)) ? removePane(rest, 'main') : rest };
  }
  return { next, tree: replaceNode(removePane(tree, 'main'), next, 'main') };
}

function split(edge: Edge, item: WindowLayout, rest: WindowLayout): Split {
  const before = edge === 'left' || edge === 'top';
  return {
    axis: edge === 'left' || edge === 'right' ? 'x' : 'y', ratio: .5,
    first: before ? item : rest, second: before ? rest : item,
  };
}

// Read the old layout relative to the chosen corner so all four directions
// follow the same rule. A pane spanning two corners can expand or give way.
function snapCorner(tree: WindowLayout, id: PaneId, zone: SnapZone, others: PaneId[]): WindowLayout {
  const horizontal = zone.endsWith('left') ? 'left' : 'right';
  const vertical = zone.startsWith('top') ? 'top' : 'bottom';
  function corner(sameColumn: boolean, sameRow: boolean) {
    let node = tree;
    while (typeof node === 'object') {
      const first = node.axis === 'x' ? sameColumn === (horizontal === 'left') : sameRow === (vertical === 'top');
      node = first ? node.first : node.second;
    }
    return node;
  }
  const old = [corner(true, true), corner(true, false), corner(false, true), corner(false, false)];
  const cells: (PaneId | undefined)[] = [id];
  const previous = old.indexOf(id);
  // A full grid swaps two panes instead of displacing a third one.
  if (previous >= 0 && others.length === 3 && new Set(old).size === 4 && old[0] !== 'space') {
    cells[previous] = old[0];
  }
  for (const other of others) {
    const at = old.indexOf(other);
    if (at >= 0 && old.lastIndexOf(other) === at && !cells[at]) cells[at] = other;
  }
  const pinnedAcross = cells[2] || cells[3];
  const order = [2, 1, 3]; // opposite half, adjacent quarter, diagonal
  for (const other of others) {
    if (cells.includes(other)) continue;
    const at = order.find(i => !cells[i] && old[i] === other) ?? order.find(i => !cells[i])!;
    cells[at] = other;
  }

  const [, adjacent, across, diagonal] = cells;
  const opposite = (across && diagonal) || (!adjacent && pinnedAcross)
    ? split(vertical, across ?? 'space', diagonal ?? 'space')
    : across ?? diagonal ?? 'empty';
  const beside = adjacent ?? (opposite === 'empty' ? 'space' : 'empty');
  return split(horizontal, split(vertical, id, beside), opposite);
}

export function swapPanes(tree: WindowLayout, a: PaneId | 'space', b: PaneId | 'space'): WindowLayout {
  if (typeof tree !== 'object') return tree === a ? b : tree === b ? a : tree;
  return { ...tree, first: swapPanes(tree.first, a, b), second: swapPanes(tree.second, a, b) };
}

export function dockPane(tree: WindowLayout, id: PaneId, target: DockTarget, edge: SnapZone | 'fill', blankHome = false): WindowLayout {
  const ids = panes(tree);
  if (id === 'empty') return tree;
  // Dragging to an edge in a blank workspace leaves a closable picker opposite the tool.
  if (blankHome && tree === 'main' && (toolKind(id) || isTerminal(id) || isWidgetPane(id)) && edge !== 'fill') return dockPane(id, id, 'workspace', edge);
  if (edge === 'fill') {
    if (blankHome && target === 'main' && typeof id === 'string' && id !== 'main' && !ids.includes(id)) return replaceNode(tree, 'main', id);
    if ((target !== 'empty' && target !== 'space') || !ids.includes('empty')) return tree;
    if (ids.includes(id)) return swapPanes(tree, id, target);
    const filled = replaceNode(tree, target, id);
    return target === 'empty' ? replaceNode(filled, 'space', 'empty') : filled;
  }
  if (target === 'space' || (target !== 'workspace' && !ids.includes(target))) return tree;

  const others = ids.filter(other => other !== id && other !== 'empty');
  if (others.length >= MAX_PANES) return tree;
  if (edge !== 'left' && edge !== 'right' && edge !== 'top' && edge !== 'bottom') {
    return snapCorner(tree, id, edge, others);
  }
  const base = without(removePane(tree, 'empty'), id);
  if (target === 'workspace' || typeof tree !== 'object') {
    // Drop against the whole canvas after removing the source, even over its own old bounds.
    const axis = edge === 'left' || edge === 'right' ? 'y' : 'x';
    const rest: WindowLayout = others.length === 2 && typeof base === 'object'
      ? { ...base, axis } : base;
    return split(edge, id, others.length ? rest : 'empty');
  }
  if (id === target || target === 'empty') return tree;
  return replaceNode(base, target, split(edge, id, target));
}

// Flat, stable React siblings keep focus, scroll, drafts and subscriptions when re-docking.
export type Area = { x: number; y: number; width: number; height: number };

// Automatic placement may fill a vacancy or split a full row/column. It
// must never rearrange an already occupied quarter or replace another pane.
export function availablePlacements(tree: WindowLayout) {
  const slots = new Map<SnapZone, Placement>();
  const { windows, space, width, height } = windowAreas(tree, 1600, 1200);
  if (typeof tree !== 'object') {
    const zones: SnapZone[] = ['right', 'left', 'top', 'bottom', 'top-right', 'bottom-right', 'top-left', 'bottom-left'];
    for (const edge of zones) slots.set(edge, { target: 'workspace', edge });
    return slots;
  }
  function offer(target: PaneId | 'space', area: Area) {
    const vacant = target === 'empty' || target === 'space';
    const row = area.width === width, column = area.height === height;
    const side = area.x === 0 ? 'left' : 'right';
    const end = area.y === 0 ? 'top' : 'bottom';
    if (vacant) {
      slots.set(row ? end : column ? side : `${end}-${side}`, { target, edge: 'fill' });
    } else if (!windows.has('empty') && windows.size < MAX_PANES) {
      if (column) {
        slots.set(`top-${side}`, { target, edge: 'top' });
        slots.set(`bottom-${side}`, { target, edge: 'bottom' });
      } else if (row) {
        slots.set(`${end}-left`, { target, edge: 'left' });
        slots.set(`${end}-right`, { target, edge: 'right' });
      }
    }
  }
  for (const [id, area] of windows) offer(id, area);
  if (space) offer('space', space);
  return slots;
}

export function windowAreas(tree: WindowLayout, width: number, height: number, minimumPane = { x: 330, y: 270 }) {
  const windows = new Map<PaneId, Area>();
  let space: Area | undefined;
  const handles: { split: Split; area: Area; offset: number; min: number; max: number }[] = [];
  const minimum = (node: WindowLayout, axis: Split['axis']): number => {
    if (typeof node !== 'object') return minimumPane[axis];
    const a = minimum(node.first, axis), b = minimum(node.second, axis);
    return node.axis === axis ? a + b : Math.max(a, b);
  };
  width = Math.max(width, minimum(tree, 'x'));
  height = Math.max(height, minimum(tree, 'y'));
  function place(node: WindowLayout, area: Area) {
    if (node === 'space') { space = area; return; }
    if (typeof node !== 'object') { windows.set(node, area); return; }
    const axis = node.axis, size = axis === 'x' ? 'width' : 'height';
    const min = minimum(node.first, axis), max = area[size] - minimum(node.second, axis);
    const offset = Math.max(min, Math.min(max, Math.round(area[size] * node.ratio)));
    handles.push({ split: node, area, offset, min, max });
    place(node.first, { ...area, [size]: offset });
    place(node.second, { ...area, [axis]: area[axis] + offset, [size]: area[size] - offset });
  }
  place(tree, { x: 0, y: 0, width, height });
  return { windows, handles, width, height, space };
}
