import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { useWidgets } from './widgets';
import { openWidgetPreview } from './widget-preview';
import { syncAppearance } from '../components/DetachedWindow';
import type { PaneWidget } from '../components/WidgetPane';
import { canUseWidgetAction, type ThemeWidgetAction, type ThemeWidgetInfo, type ThemeWidgetLibrary } from '../../main/appearance-shell-types';

// Share metadata only for expanded in-app widgets. Native placement and preferences stay private.
export function themeWidgetCatalog(panes: Iterable<PaneWidget>): ThemeWidgetInfo[] {
  return Array.from(panes).flatMap(({ instance: { id, projectId, name, width, height, collapsed } }) =>
    collapsed ? [] : [{ id, projectId, name, width, height }]);
}

export function useThemeWidgetLibrary(widgets: ReturnType<typeof useWidgets>, scopeId?: string) {
  const { t } = useTranslation();
  const pending = useRef(false);
  const [adding, setAdding] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const library = useMemo<ThemeWidgetLibrary | undefined>(() => scopeId ? {
    // Draft diagnostics can include source text and file paths. Expose status only.
    projects: (widgets.data?.projects ?? []).map(({ id, name, installed, pending, error }) => ({
      id, name, installed: !!installed, pending: !!installed && !!pending, unavailable: !installed && !!error,
    })),
    loading: widgets.isLoading,
    adding,
    error: widgets.error ? t('widgets.libraryFailed') : failed ? t('widgets.addFailed') : null,
    labels: {
      title: t('widgets.title'), add: t('widgets.add'), preview: t('appearance.preview'),
      update: t('widgets.preview.update'), unavailable: t('widgets.unavailable'),
      search: t('common.searchPlaceholder'), nothingFound: t('common.nothingFound'),
      empty: t('widgets.noProjects'), loading: t('common.loading'),
    },
  } : undefined, [scopeId, widgets.data?.projects, widgets.isLoading, widgets.error, adding, failed, t]);

  const handle = async (action: ThemeWidgetAction) => {
    if (pending.current || action.scopeId !== scopeId || !canUseWidgetAction(library, action)) return;
    const { projectId } = action;
    setFailed(false);
    if (action.action === 'preview') {
      openWidgetPreview({ scope: widgets.scope, projectId });
      return;
    }
    pending.current = true;
    setAdding(projectId);
    try {
      await widgets.command('install', { projectId, installedOnly: true });
    } catch (error) {
      console.error('Widget installation failed', error);
      setFailed(true);
    } finally {
      pending.current = false;
      setAdding(null);
    }
  };
  return { library, handle };
}

type Target = { frame: string; child: Window };

// Only the trusted renderer can move a live widget into a reserved child view.
export function useThemeWidgetSlots() {
  const [slots, setSlots] = useState<Map<string, Target>>(() => new Map());
  useLayoutEffect(() => window.electronAPI?.onThemeWidgetSlot?.(({ id, frame, open }) => {
    const child = open ? window.open('about:blank', frame) : null;
    if (open && (!child || child.closed)) return;
    setSlots(previous => {
      if (!open && previous.get(id)?.frame !== frame) return previous;
      const next = new Map(previous);
      if (child && !child.closed) next.set(id, { frame, child });
      else next.delete(id);
      return next;
    });
  }), []);
  return slots;
}

export function mountThemeWidget(child: Window, host: HTMLElement) {
  const dispose = syncAppearance(child);
  const body = child.document.body;
  body.style.cssText = 'margin:0;display:flex;height:100dvh;overflow:hidden';
  body.appendChild(host);
  return () => {
    dispose();
    if (host.parentElement === body) host.remove();
  };
}
