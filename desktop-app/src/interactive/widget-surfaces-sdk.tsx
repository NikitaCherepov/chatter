import * as React from 'react';
import { useChatterState } from './chatter-state';
import { measureSurface } from './surface-geometry';
import { Button, Select } from './ui-components';
import type { ThemeWidgetInfo, ThemeWidgetProject } from '../main/appearance-shell-types';
import type { SurfacePlacement } from '../main/tool-surfaces-types';

const empty: ThemeWidgetInfo[] = [];
export function useWidgets(): readonly ThemeWidgetInfo[] {
  return useChatterState({ select: state => state.widgets }) ?? empty;
}

const noProjects: readonly ThemeWidgetProject[] = [];
export function useWidgetLibrary() {
  const state = useChatterState({ select: s => ({ scope: s.scopeId, library: s.widgetLibrary }) });
  const library = state?.library;
  return {
    projects: library?.projects ?? noProjects,
    loading: !!library?.loading,
    adding: library?.adding ?? null,
    error: library?.error ?? null,
    labels: library?.labels,
    add: (id: string): boolean => !!library && (window as any).chatter.addWidget(state.scope, id),
    preview: (id: string): boolean => !!library && (window as any).chatter.previewWidget(state.scope, id),
  };
}

export function WidgetPicker({ style, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  const { projects, labels, loading, adding, error, add, preview } = useWidgetLibrary();
  const [selected, setSelected] = React.useState('');
  if (!labels) return null;
  const item = projects.find(p => p.id === selected) ?? projects.find(p => !p.unavailable) ?? projects[0];
  return <div {...props} data-widget-picker="" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, ...style }}>
    {item ? <>
      <div style={{ flex: '1 1 180px', minWidth: 0 }}>
        <Select ariaLabel={labels.title} value={item.id} onChange={setSelected} disabled={!!adding}
          searchable={projects.length > 5} searchPlaceholder={labels.search} emptyMessage={labels.nothingFound}
          options={projects.map(p => ({
            value: p.id, label: p.name, disabled: p.unavailable,
            hint: p.unavailable ? labels.unavailable : p.pending ? labels.update : !p.installed ? labels.preview : undefined,
          }))}/>
      </div>
      {item.installed && <Button variant="primary" busy={adding === item.id} disabled={!!adding}
        onClick={() => add(item.id)}>{labels.add}</Button>}
      {(!item.installed || item.pending) && <Button disabled={!!adding || item.unavailable}
        onClick={() => preview(item.id)}>{item.unavailable ? labels.unavailable : labels.preview}</Button>}
    </> : !error && <span role="status">{loading ? labels.loading : labels.empty}</span>}
    {error && <span role="alert" style={{ flexBasis: '100%' }}>{error}</span>}
  </div>;
}

const place = (p: SurfacePlacement) => (window as any).chatter.placeWidgetSurface(p);
const zero = { x: 0, y: 0, width: 0, height: 0 };
// Only one live DOM host per instance, even during overlapping layout transitions.
const owners = new Map<string, HTMLElement>();

export function WidgetViewport({ instanceId, enabled = true, style, ...props }:
  React.HTMLAttributes<HTMLDivElement> & { instanceId: string; enabled?: boolean }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const state = useChatterState({ select: s => ({
    scopeId: s.scopeId, widget: s.widgets?.find(w => w.id === instanceId), tools: s.tools,
  }) });
  const scopeId = state?.scopeId;
  const widget = state?.widget;
  const tools = React.useRef(state?.tools);
  tools.current = state?.tools;
  const active = enabled && !!widget;
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!active || !el || !scopeId) return;
    let last = '', frame = 0;
    const sync = () => {
      const { bounds, clip, visible } = measureSurface(el, true, tools.current?.instances ?? []);
      const owner = owners.get(instanceId);
      const busy = !!owner && owner !== el;
      if (el.hasAttribute('data-widget-busy') !== busy) el.toggleAttribute('data-widget-busy', busy);
      if (!busy && (visible || owner)) {
        const p = { scopeId, id: instanceId, bounds, clip, visible };
        const key = JSON.stringify(p);
        if (key !== last) { last = key; place(p); }
        if (visible) owners.set(instanceId, el);
        else { owners.delete(instanceId); last = ''; }
      }
      frame = requestAnimationFrame(sync);
    };
    sync();
    return () => {
      cancelAnimationFrame(frame);
      el.removeAttribute('data-widget-busy');
      if (owners.has(instanceId) && owners.get(instanceId) !== el) return;
      owners.delete(instanceId);
      place({ scopeId, id: instanceId, bounds: zero, clip: zero, visible: false });
    };
  }, [scopeId, instanceId, active]);
  return <div {...props} ref={ref} data-widget-viewport={instanceId}
    data-widget-unavailable={!widget || undefined}
    style={{ minWidth: 0, height: widget?.height, ...style }}/>;
}
