import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from './auth';
import { API_BASE } from './api';
import { validateAppearanceCode } from './appearance-validation';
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
    'dockPosition',
  ] as const)
    if (patch[field] !== undefined) (instance as any)[field] = patch[field];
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
export function useWidgets() {
  const { user } = useAuth(),
    client = useQueryClient(),
    scope = JSON.stringify([API_BASE, user?.id]),
    key = ['widgets', scope];
  const load = () =>
    window.electronAPI.localWidgets({ action: 'load', scope }) as Promise<WidgetSnapshot>;
  const query = useQuery({
    queryKey: key,
    queryFn: load,
    enabled: !!user && !!window.electronAPI?.localWidgets,
  });
  useEffect(
    () =>
      window.electronAPI?.onWidgetsChanged(() => {
        void client.invalidateQueries({ queryKey: ['widgets'] });
      }),
    [client],
  );
  const command = async (action: string, params: object = {}) => {
    if (action === 'install') {
      const draft = await window.electronAPI.localWidgets({
        action: 'read-draft',
        scope,
        ...params,
        id: (params as any).projectId,
      });
      await validateAppearanceCode(draft);
    }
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
      if (commandVersions.get(scope) === version) client.setQueryData(key, result);
      return result as WidgetSnapshot;
    } catch (error) {
      if (action === 'layout' && previous && commandVersions.get(scope) === version)
        client.setQueryData(key, previous);
      throw error;
    }
  };
  return { ...query, scope, command };
}
