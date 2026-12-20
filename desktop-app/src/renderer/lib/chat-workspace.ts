import { useCallback, useEffect, useMemo, useState } from 'react';
import type { WidgetInstance } from '../../main/widgets';
import { WIDGET_SHAPES } from '../../main/widget-shape';
import { widgetPlacementOptions } from '../../main/widget-placements';
import { closeMainPane, isTabPane, panes, removePane, readWindowLayout, type WindowLayout } from './chat-windows';

export type WorkspaceTab = { id: number; title: string; pinned: boolean };

type Workspace = { tabs: WorkspaceTab[]; tools: string[]; windows: WindowLayout };

type Geometry = Pick<WidgetInstance, 'id' | 'x' | 'y' | 'width' | 'height' | 'shape' | 'dockPosition' | 'placement'>;
export type WorkspacePreset = Workspace & { name: string; mainId: number | null; widgets: Geometry[] };
type SavedWorkspace = Workspace & { presets: WorkspacePreset[] };
const defaultWorkspace: SavedWorkspace = { tabs: [], tools: ['notebook', 'tasks'], windows: 'main', presets: [] };

// Native webContents IDs only identify tabs in the current Electron process.
export function persistentWindows(tree: WindowLayout) {
  for (const id of panes(tree)) if (isTabPane(id)) tree = removePane(tree, id);
  return tree;
}

export function widgetGeometry(instances: readonly WidgetInstance[] = []): Geometry[] {
  return instances.filter(item => item && typeof item.id === 'string' &&
    widgetPlacementOptions('app').includes(item.placement) &&
    [item.x, item.y, item.width, item.height].every(Number.isFinite))
    .map(({ id, x, y, width, height, shape, dockPosition, placement }) => ({
      id, x, y, width, height, placement, shape: shape && shape !== 'square' && WIDGET_SHAPES.includes(shape) ? shape : 'auto',
      dockPosition: Number.isFinite(dockPosition) ? dockPosition : .5,
    }));
}
export const MAX_TOOL_FAVORITES = 3;

function parseWorkspace(raw: any): Workspace {
  const tabs = new Map<number, WorkspaceTab>();
  for (const tab of Array.isArray(raw.tabs) ? raw.tabs : []) {
    if (!tab || !Number.isSafeInteger(tab.id) || tab.id <= 0 || typeof tab.title !== 'string') continue;
    tabs.set(tab.id, { id: tab.id, title: tab.title, pinned: tab.pinned === true });
  }
  const tools = Array.isArray(raw.tools)
    ? [...new Set<string>(raw.tools.filter((id: unknown): id is string => typeof id === 'string'))].slice(0, MAX_TOOL_FAVORITES)
    : defaultWorkspace.tools;
  return { tabs: [...tabs.values()], tools, windows: readWindowLayout(raw.windows) };
}

export function parseSavedWorkspace(raw: any): SavedWorkspace {
  if (!raw || typeof raw !== 'object') return defaultWorkspace;
  const presets: WorkspacePreset[] = [];
  for (const saved of Array.isArray(raw.presets) ? raw.presets : []) {
    if (typeof saved?.name !== 'string' || !saved.name.trim() || presets.some(p => p.name === saved.name)) continue;
    const value = parseWorkspace(saved);
    const mainId = panes(value.windows).includes('main') && Number.isSafeInteger(saved.mainId) && saved.mainId > 0
      ? saved.mainId : null;
    presets.push({ ...value, name: saved.name, mainId,
      widgets: widgetGeometry(Array.isArray(saved.widgets) ? saved.widgets : []) });
  }
  return { ...parseWorkspace(raw), presets };
}

function readWorkspace(key: string): SavedWorkspace {
  try {
    return parseSavedWorkspace(JSON.parse(localStorage.getItem(key) ?? 'null'));
  } catch {
    return defaultWorkspace;
  }
}

export function useChatWorkspace(
  scope: string,
  activeId: number | null,
  chats: readonly { id: number; title: string }[],
  tabsEnabled: boolean,
  onStorageError?: () => void,
  temporary = false,
) {
  const key = 'chatter_workspace:' + scope;
  const initial = useMemo(() => readWorkspace(key), [key]);
  const [saved, setSaved] = useState(() => ({ key, value: initial }));
  const workspace = saved.key === key ? saved.value : initial;

  const update = useCallback((change: (value: SavedWorkspace) => SavedWorkspace) => {
    setSaved(previous => {
      const current = previous.key === key ? previous.value : initial;
      const value = change(current);
      return value === current && previous.key === key ? previous : { key, value };
    });
  }, [key, initial]);

  useEffect(() => {
    if (temporary || saved.key !== key) return;
    const windows = persistentWindows(saved.value.windows);
    try { localStorage.setItem(key, JSON.stringify({ ...saved.value, windows })); } catch { onStorageError?.(); }
  }, [saved, key, onStorageError, temporary]);

  useEffect(() => {
    update(current => {
      let changed = false;
      const tabs = current.tabs.map(tab => {
        const title = chats.find(chat => chat.id === tab.id)?.title;
        if (!title || title === tab.title) return tab;
        changed = true;
        return { ...tab, title };
      });
      if (tabsEnabled && activeId !== null && !tabs.some(tab => tab.id === activeId)) {
        const title = chats.find(chat => chat.id === activeId)?.title ?? '';
        tabs.push({ id: activeId, title, pinned: false });
        changed = true;
      }
      return changed ? { ...current, tabs } : current;
    });
  }, [activeId, chats, tabsEnabled, update]);

  const tabs = useMemo(() => [
    ...workspace.tabs.filter(tab => tab.pinned),
    ...workspace.tabs.filter(tab => !tab.pinned),
  ], [workspace.tabs]);

  const removeTab = useCallback((id: number) => update(current => current.tabs.some(tab => tab.id === id)
    ? { ...current, tabs: current.tabs.filter(tab => tab.id !== id) } : current), [update]);

  // Closing a tab is temporary. Deletion or lost access must also clear saved titles and pane IDs.
  const forgetChat = useCallback((id: number) => update(current => ({
    ...current,
    tabs: current.tabs.filter(tab => tab.id !== id),
    presets: current.presets.map(preset => {
      const tabs = preset.tabs.filter(tab => tab.id !== id);
      if (preset.mainId === id) {
        const { next, tree } = closeMainPane(preset.windows);
        return { ...preset, tabs, mainId: next, windows: tree };
      }
      const windows = removePane(preset.windows, id);
      return windows === preset.windows && tabs.length === preset.tabs.length ? preset : { ...preset, tabs, windows };
    }),
  })), [update]);

  const setWindows = useCallback((change: (tree: WindowLayout) => WindowLayout) =>
    update(current => {
      const windows = change(current.windows);
      return windows === current.windows ? current : { ...current, windows };
    }), [update]);
  return {
    tabs, windows: workspace.windows, setWindows,
    presets: workspace.presets,
    setPresets: (presets: WorkspacePreset[]) => update(current => ({ ...current, presets })),
    restore: ({ tabs, tools, windows }: Workspace) => update(current => ({ ...current, tabs, tools, windows })),
    tools: workspace.tools,
    removeTab, forgetChat,
    togglePin: (id: number) => update(current => ({
      ...current, tabs: current.tabs.map(tab => tab.id === id ? { ...tab, pinned: !tab.pinned } : tab),
    })),
    setFavorite: (id: string, favorite: boolean) => update(current => {
      const tools = current.tools.filter(tool => tool !== id);
      if (favorite && tools.length >= MAX_TOOL_FAVORITES) return current;
      return { ...current, tools: favorite ? [...tools, id] : tools };
    }),
  };
}
