import { useMemo, useRef, useLayoutEffect, useContext, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { WidgetInstance, WidgetSnapshot } from '../../main/widgets';
import { widgetPaneId, type WidgetPaneId } from '../lib/chat-windows';
import { OPEN_WIDGET_SETTINGS_EVENT } from '../lib/widget-arrangement';
import { openWidgetPreview } from '../lib/widget-preview';
import { WidgetUpdateButton } from './WidgetUpdateButton';
import { PaneControls } from './ChatWindows';
import { WindowChoices } from './ChatWindowPicker';
import { createPaneHost, PaneSlot } from './PaneSlot';
import { Icon } from './Icon';
import s from './ToolPane.module.scss';

export type PaneWidget = { instance: WidgetInstance; host: HTMLElement; pending: boolean };

// Layout commands replace instances in the query cache. Keep the portal destination stable by ID.
export function usePaneWidgets(data?: WidgetSnapshot) {
  const hosts = useRef(new Map<WidgetPaneId, HTMLElement>());
  const entries = useMemo(() => {
    const next = new Map<WidgetPaneId, PaneWidget>();
    if (!data) return next;
    for (const instance of data.instances) {
      if (instance.overlayOnly || ['desktop', 'tray', 'taskbar'].includes(instance.placement)) continue;
      const id = widgetPaneId(instance.id);
      const pending = data.projects.some(p => p.id === instance.projectId && p.pending);
      next.set(id, { instance, host: hosts.current.get(id) ?? createPaneHost(), pending });
    }
    return next;
  }, [data?.instances, data?.projects]);
  useLayoutEffect(() => {
    hosts.current = new Map([...entries].map(([id, widget]) => [id, widget.host]));
  }, [entries]);
  return entries;
}

export function WidgetPane({ id, scope, toolsTrigger }: { id: WidgetPaneId; scope: string; toolsTrigger?: ReactNode }) {
  const { t } = useTranslation();
  const { widgets, releaseWidget } = useContext(WindowChoices)!;
  const item = widgets.get(id);
  if (!item) return <section className={s.panel}>
    <header className={s.header}>
      <PaneControls><Icon name="widgets" size={16} /><h1>{t('workspace.widgets')}</h1></PaneControls>
      {toolsTrigger}
    </header>
  </section>;
  const { host, instance } = item;
  return <section className={s.panel} aria-label={instance.name}>
    <header className={s.header}>
      <PaneControls actions={<>
        {item.pending &&
          <WidgetUpdateButton onClick={() => openWidgetPreview({ scope, projectId: instance.projectId })} />}
        <button type="button" title={t('widgets.configure')} onClick={() =>
          window.dispatchEvent(new CustomEvent(OPEN_WIDGET_SETTINGS_EVENT, { detail: { projectId: instance.projectId } }))}>
          <Icon name="settings" size={15} />
        </button>
        <button type="button" title={t('widget.floating')} onClick={() => releaseWidget(id, { placement: 'floating' })}>
          <Icon name="floating" size={15} />
        </button>
      </>}>
        <Icon name="widgets" size={16} />
        <h1 title={instance.name}>{instance.name}</h1>
      </PaneControls>
      {toolsTrigger}
    </header>
    <PaneSlot host={host} />
  </section>;
}
