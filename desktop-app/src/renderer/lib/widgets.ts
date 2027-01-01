import { accountScope } from './storage-identity';
import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from './auth';
import { normalizeWidgetShape, widgetPreset } from '../../main/widget-shape';
import { carryDraftPermissions } from './theme-permissions';
import { widgetEffectProfile, withWidgetLayout } from '../../main/widget-effects';
import type { WidgetSnapshot } from '../../main/widgets';
const commandVersions = new Map<string, number>();
/** Use the existing shared query cache so a drop is visible before disk IPC completes. */
export function applyWidgetLayout(
  snapshot: WidgetSnapshot,
  id: string,
  patch: Record<string, unknown>,
): WidgetSnapshot {
  const index = snapshot.instances.findIndex((item) => item.id === id);
  if (index < 0) return snapshot;
  const instance = { ...snapshot.instances[index] };
  for (const field of [
    'x',
    'y',
    'width',
    'height',
    'collapsed',
    'placement',
    'chrome',
    'sizing',
    'shape',
    'dockPosition',
  ] as const)
    if (patch[field] !== undefined) (instance as any)[field] = patch[field];
  instance.sizing = 'fixed';
  if (patch.shape !== undefined) {
    instance.shape = normalizeWidgetShape(patch.shape as any);
    const preset = widgetPreset(instance.shape);
    if (patch.width === undefined) instance.width = preset.width;
    if (patch.height === undefined) instance.height = preset.height;
  }
  const instances = [...snapshot.instances];
  instances[index] = instance;
  if (
    typeof patch.beforeId === 'string' &&
    patch.beforeId !== id &&
    instances.some((item) => item.id === patch.beforeId)
  ) {
    instances.splice(index, 1);
    instances.splice(
      instances.findIndex((item) => item.id === patch.beforeId),
      0,
      instance,
    );
  }
  return { ...snapshot, instances };
}
export function useWidgets(enabled = true) {
  const { user } = useAuth(),
    client = useQueryClient(),
    scope = accountScope(user?.id),
    key = ['widgets', scope];
  const load = () =>
    window.electronAPI.localWidgets({ action: 'load', scope }) as Promise<WidgetSnapshot>;
  const query = useQuery({
    queryKey: key,
    queryFn: load,
    enabled: enabled && !!user && !!window.electronAPI?.localWidgets,
  });
  useEffect(
    () => enabled ?
      window.electronAPI?.onWidgetsChanged?.(() => {
        void client.invalidateQueries({ queryKey: ['widgets'] });
      }) : undefined,
    [client, enabled],
  );
  const command = async (action: string, params: object = {}) => {
    const version = (commandVersions.get(scope) ?? 0) + 1;
    commandVersions.set(scope, version);
    const previous = client.getQueryData<WidgetSnapshot>(key);
    const layout = params as { id: string; patch: Record<string, unknown> };
    if (action === 'layout' && previous) {
      void client.cancelQueries({ queryKey: key });
      client.setQueryData(key, applyWidgetLayout(previous, layout.id, layout.patch ?? {}));
    }
    try {
      const result = await window.electronAPI.localWidgets({ action, scope, ...params });
      const snapshot: WidgetSnapshot = action === 'layout'
        ? previous ? withWidgetLayout(client.getQueryData<WidgetSnapshot>(key) ?? previous, result.instances) : await load()
        : result;
      if (user?.id && previous && (action === 'apply' || action === 'install')) {
        const { projectId, installedOnly } = params as { projectId?: string; installedOnly?: boolean };
        const saved = !installedOnly && previous.profiles.find(p => p.id === projectId);
        const updated = saved && snapshot.profiles.find(p => p.id === projectId);
        const before = saved && widgetEffectProfile(saved);
        const after = updated && widgetEffectProfile(updated);
        if (before && after) await carryDraftPermissions(scope, before, after).catch(() => {});
      }
      if (commandVersions.get(scope) === version) client.setQueryData(key, snapshot);
      return snapshot;
    } catch (error) {
      if (action === 'layout' && previous && commandVersions.get(scope) === version)
        client.setQueryData(key, previous);
      throw error;
    }
  };
  const importBundle = async (data: Uint8Array): Promise<string> => {
    const result: { projectId: string } =
      await window.electronAPI.localWidgets({ action: 'import-bundle', scope, data });
    await client.invalidateQueries({ queryKey: ['widgets'] });
    return result.projectId;
  };
  return { ...query, scope, command, importBundle };
}
