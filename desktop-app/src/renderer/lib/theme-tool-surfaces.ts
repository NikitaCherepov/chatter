import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import {
  TOOL_CATALOG,
  canUseToolAction,
  type ThemeToolAction,
  type ThemeToolsState,
} from '../../main/tool-surfaces-types';
import {
  getToolsPanelState,
  setToolsPanelState,
  getToolLayout,
  setToolLayout,
  subscribeToolInstances,
  toolInstancesVersion,
  openToolInLastLayout,
  closeTool,
} from './tools';
export function useThemeToolSurfaces(
  scopeId: string,
  activeChatId: number | null,
  enabled: boolean,
  t: (key: string) => string,
) {
  const live = useRef({ scopeId, enabled });
  live.current = { scopeId, enabled };
  const version = useSyncExternalStore(subscribeToolInstances, toolInstancesVersion);
  const state = useMemo<ThemeToolsState>(() => {
    const open = getToolsPanelState();
    return {
      scopeId,
      catalog: TOOL_CATALOG.map((tool) => ({
        id: tool.id,
        title: t(tool.title),
        description: t(tool.description),
        icon: tool.icon,
        context: tool.context,
        multiple: false,
        embedded: tool.embedded,
        available:
          tool.context === 'account' ||
          !!activeChatId ||
          (getToolLayout(tool.id).mode === 'theme' && !!getToolLayout(tool.id).chatId),
      })),
      instances: open.openTools.flatMap((id, index) => {
        const tool = TOOL_CATALOG.find((tool) => tool.id === id);
        if (!tool) return [];
        const layout = getToolLayout(id);
        return [
          {
            id: tool.id,
            toolId: tool.id,
            chatId:
              tool.context === 'chat'
                ? layout.mode === 'theme' || layout.mode === 'workspace'
                  ? (layout.chatId ?? activeChatId)
                  : activeChatId
                : null,
            presentation:
              layout.mode === 'theme'
                ? 'theme'
                : layout.mode === 'external'
                  ? 'external'
                  : 'native',
            minimized: layout.minimized === true,
            order: open.openTools.length - index,
          },
        ];
      }),
    };
  }, [scopeId, version, activeChatId, t]);
  const previousScope = useRef(scopeId);
  useEffect(() => {
    if (previousScope.current !== scopeId) {
      previousScope.current = scopeId;
      for (const id of getToolsPanelState().openTools)
        if (getToolLayout(id).mode === 'theme') {
          closeTool(id);
          setToolLayout(id, { mode: 'sidebar', minimized: false, chatId: null });
        }
    }
  }, [scopeId]);
  useEffect(() => {
    if (!enabled) {
      const open = getToolsPanelState();
      for (const id of open.openTools)
        if (getToolLayout(id).mode === 'theme')
          setToolLayout(id, { mode: 'sidebar', minimized: false });
    }
  }, [enabled]);
  const handle = async (action: ThemeToolAction) => {
    if (!enabled || !canUseToolAction(state, action)) return false;
    const id = action.action === 'open' ? action.toolId : action.id;
    if (action.action === 'open') {
      const tool = state.catalog.find((tool) => tool.id === id)!;
      const presentation = action.presentation ?? (tool.embedded ? 'theme' : 'external');
      if (getToolLayout(id).mode === 'external' && presentation !== 'external')
        await window.electronAPI.dockToolWindow(id);
      if (live.current.scopeId !== scopeId || !live.current.enabled) return false;
      if (presentation === 'theme') {
        setToolLayout(id, {
          mode: 'theme',
          minimized: false,
          chatId:
            tool.context === 'chat'
              ? getToolLayout(id).mode === 'theme'
                ? (getToolLayout(id).chatId ?? activeChatId)
                : activeChatId
              : null,
        });
        const open = getToolsPanelState();
        setToolsPanelState({ openTools: [id, ...open.openTools.filter((item) => item !== id)] });
      } else {
        setToolLayout(id, {
          mode: presentation === 'external' ? 'external' : 'sidebar',
          minimized: false,
        });
        openToolInLastLayout(id, { title: tool.title, activeChatId });
      }
    } else if (action.action === 'close') {
      if (getToolLayout(id).mode === 'external') await window.electronAPI.dockToolWindow(id);
      if (live.current.scopeId !== scopeId || !live.current.enabled) return false;
      if (getToolLayout(id).mode === 'theme')
        setToolLayout(id, { mode: 'sidebar', minimized: false, chatId: null });
      closeTool(id);
    } else if (action.action === 'minimize') setToolLayout(id, { minimized: true });
    else if (getToolLayout(id).mode !== 'theme') {
      openToolInLastLayout(id, {
        title: state.catalog.find((item) => item.id === id)?.title,
        activeChatId,
      });
    } else {
      setToolLayout(id, { minimized: false });
      const open = getToolsPanelState();
      setToolsPanelState({ openTools: [id, ...open.openTools.filter((item) => item !== id)] });
    }
    return true;
  };
  return { state, handle };
}
