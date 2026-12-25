import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { TOOL_CATALOG, type ToolKind } from '../../main/tool-surfaces-types';
import {
  closeTool, getToolLayout, getToolNav, getToolsPanelState, setToolLayout, setToolsPanelState,
  subscribeToolLayout, subscribeToolNav, subscribeToolsPanel,
} from '../lib/tools';
import { PaneControls } from './ChatWindows';
import { Icon } from './Icon';
import { createPaneHost, PaneSlot } from './PaneSlot';
import s from './ToolPane.module.scss';

export function createToolHosts() {
  return new Map(TOOL_CATALOG.map(({ id }) => {
    const host = createPaneHost();
    host.dataset.toolContent = id;
    return [id, host] as const;
  }));
}

export function ToolBack({ id, className }: { id: string; className: string }) {
  const { t } = useTranslation();
  const back = useSyncExternalStore(subscribeToolNav, () => getToolNav(id));
  return back && <button type="button" className={className} title={t('common.back')} onClick={back}>
    <Icon name="back" size={16} />
  </button>;
}

type Props = {
  id: ToolKind;
  host: HTMLElement;
  close: (id: ToolKind) => void;
  restore: (id: null) => void;
  focus: { subscribe: (listener: () => void) => () => void; read: () => number | null };
  mainId: number | null;
  onDock?: () => void;
  toolsTrigger?: React.ReactNode;
};

export function ToolPane({ id, host, close, restore, focus, mainId, onDock, toolsTrigger }: Props) {
  const { t } = useTranslation();
  const root = useRef<HTMLElement>(null);
  const tool = TOOL_CATALOG.find(item => item.id === id)!;
  const [previousMode] = useState<'floating' | 'sidebar'>(() => getToolLayout(id).mode === 'floating' ? 'floating' : 'sidebar');
  const chatId = useSyncExternalStore(focus.subscribe, () => tool.context === 'chat' ? focus.read() ?? mainId : null);

  useLayoutEffect(() => {
    const focusPane = () => {
      if (root.current?.closest('[hidden]')) restore(null);
      requestAnimationFrame(() => root.current?.focus());
    };
    setToolLayout(id, { mode: 'workspace', minimized: false, focusPane });
    const { openTools } = getToolsPanelState();
    if (!openTools.includes(id)) setToolsPanelState({ openTools: [...openTools, id] });

    // A bot, theme or another window can explicitly close or take this tool.
    const offPanel = subscribeToolsPanel(state => { if (!state.openTools.includes(id)) close(id); });
    const offLayout = subscribeToolLayout(id, layout => { if (layout.mode !== 'workspace') close(id); });
    return () => {
      offPanel();
      offLayout();
      if (getToolLayout(id).focusPane !== focusPane) return;
      setToolLayout(id, { mode: 'sidebar', chatId: null });
      closeTool(id);
    };
  }, [id, close, restore]);

  useLayoutEffect(() => {
    if (getToolLayout(id).chatId !== chatId) setToolLayout(id, { chatId });
  }, [id, chatId]);

  function move(mode: 'sidebar' | 'floating') {
    const { openTools } = getToolsPanelState();
    setToolLayout(id, { mode, chatId: null });
    setToolsPanelState({ isOpen: mode === 'sidebar', openTools: [id, ...openTools.filter(key => key !== id)] });
  }

  return <section ref={root} data-appearance-part="tool-content" data-effect-target={`tools.${id}`} tabIndex={-1} aria-label={t(tool.title)} className={s.panel}>
    <header className={s.header}>
      <ToolBack id={id} className={s.back} />
      <PaneControls onDock={onDock} onRestore={onDock ? () => move(previousMode) : undefined} actions={<>
        <button type="button" title={t('widget.toSidebar')} onClick={() => move('sidebar')}><Icon name="sidebar" size={15} /></button>
        <button type="button" title={t('widget.floating')} onClick={() => move('floating')}><Icon name="floating" size={15} /></button>
      </>}>
        <Icon name={tool.icon} size={16} />
        <h1>{t(tool.title)}</h1>
      </PaneControls>
      {toolsTrigger}
    </header>
    <PaneSlot host={host} />
  </section>;
}
