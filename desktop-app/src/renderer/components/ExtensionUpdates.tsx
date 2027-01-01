import { instanceKey } from '../lib/storage-identity';
import { useEffect, useEffectEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import s from './ExtensionHeader.module.scss';
import type { WidgetSnapshot } from '../../main/widgets';
import { captureDesktopRequestScope, onWebSocketConnect } from '../lib/api';
import { useAppearance } from '../lib/appearance-service';
import { availableUpdate, libraryKey, libraryVersions, readLinks } from '../lib/theme-library';

type Target = {
  section: 'themes' | 'wallpapers' | 'shells' | 'widgets';
  widgetProjectId?: string;
  extensionUpdates: true;
};

export function ExtensionUpdates({ widgets, userId, open }: {
  widgets: WidgetSnapshot; userId: number; open: (target: Target) => void;
}) {
  const { t } = useTranslation();
  const { workspace } = useAppearance();
  const installed = useEffectEvent(() => {
    const themes = readLinks(libraryKey(userId, workspace?.directory));
    const links = readLinks(libraryKey(userId, widgets.directory));
    return [
      ...(workspace?.profiles ?? []).map(item => ({
        link: themes.get(item.id), code: !!item.shell, wallpaper: !!item.wallpaper,
        target: { section: item.wallpaper ? 'wallpapers' : item.shell ? 'shells' : 'themes', extensionUpdates: true } satisfies Target,
      })),
      ...widgets.projects.filter(p => p.installed).map(item => ({
        link: links.get(item.id), code: true, wallpaper: false,
        target: { section: 'widgets', widgetProjectId: item.id, extensionUpdates: true } satisfies Target,
      })),
    ];
  });
  const directory = workspace?.directory;
  useEffect(() => {
    if (!directory) return;
    const key = JSON.stringify(['extension-updates', instanceKey(), userId, directory, widgets.directory]);
    const current = captureDesktopRequestScope();
    const controller = new AbortController();
    const { signal } = controller;
    let busy = false;
    let notification: string | number | undefined;
    let seen = new Set<string>();
    try { seen = new Set(JSON.parse(localStorage.getItem(key) ?? '[]')); } catch { /* session only */ }

    async function check() {
      if (busy || !current()) return;
      const ids = new Set<string>();
      for (const { link } of installed()) if (link?.id) ids.add(link.id);
      if (!ids.size) return;
      busy = true;
      try {
        const versions = await libraryVersions([...ids], signal);
        if (signal.aborted || !current()) return;
        // A linked project can be detached or updated while the request is in flight.
        const updates = new Map<string, Target>();
        for (const { link, code, wallpaper, target } of installed()) {
          if (!link) continue;
          const next = availableUpdate(link, versions.get(link.id), wallpaper, code);
          if (next) updates.set(next.id + ':' + next.version, target);
        }
        const first = [...updates].find(([id]) => !seen.has(id));
        if (!first) return;
        const groups = new Map<Target['section'], Target[]>();
        for (const target of updates.values()) {
          if (!groups.has(target.section)) groups.set(target.section, []);
          groups.get(target.section)!.push(target);
        }
        const navigate = (target: Target) => {
          if (current() && !signal.aborted) open(target);
          toast.dismiss('extension-updates');
        };
        notification = toast(t('appearance.library.updatesAvailable', { count: updates.size }), {
          id: 'extension-updates', duration: 12000,
          description: groups.size > 1 ? <div className={s.updateLinks}>
            {[...groups].map(([section, targets]) => <button key={section} type="button" onClick={() => navigate(targets[0])}>
              {t('settings.sections.' + section)} · {targets.length}
            </button>)}
          </div> : undefined,
          action: groups.size === 1 ? { label: t('appearance.library.viewUpdates'), onClick: () => navigate(first[1]) } : undefined,
        });
        seen = new Set(updates.keys());
        localStorage.setItem(key, JSON.stringify([...seen]));
      } catch { /* Optional check. The library still reports errors on explicit refresh. */ }
      finally { busy = false; }
    }

    // Do not consume a one-off notification during a hidden startup.
    const refresh = () => { if (!document.hidden) void check(); else document.addEventListener('visibilitychange', refresh, { once: true }); };
    refresh();
    const unsubscribe = onWebSocketConnect(refresh);
    return () => {
      controller.abort();
      unsubscribe();
      document.removeEventListener('visibilitychange', refresh);
      if (notification !== undefined) toast.dismiss(notification);
    };
  }, [directory, widgets.directory, userId, open, t]);
  return null;
}
