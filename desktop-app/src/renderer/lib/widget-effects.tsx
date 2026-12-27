import { createContext, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { widgetEffectProfile } from '../../main/widget-effects';
import type { WidgetSnapshot } from '../../main/widgets';
import type { EffectActions } from './native-effect-actions';
import type { EffectWidget } from '../components/NativeEffectLayer';
import type { AppearanceProfile } from './appearance-schema';

type Entry = EffectWidget & { profile: AppearanceProfile; mode?: 'light' | 'dark' };
export const WidgetEffects = createContext<readonly Entry[]>([]);

// The entry is also the runtime key. Moving a card, changing its shape or switching
// themes keeps it alive. Removing, hiding or replacing the program releases it.
export function WidgetEffectsProvider({ snapshot, scope, actions, children }: {
  snapshot?: WidgetSnapshot; scope: string; actions: EffectActions | null; children: ReactNode;
}) {
  const previous = useRef(new Map<string, Entry>());
  const entries = useMemo(() => {
    const next: Entry[] = [];
    if (!snapshot || !actions || scope !== actions.scope) return next;
    const profiles = new Map(snapshot.profiles.map(p => [p.id, widgetEffectProfile(p)]));
    for (const { id, projectId, collapsed } of snapshot.instances) {
      const profile = profiles.get(projectId);
      if (collapsed || !profile) continue;
      const old = previous.current.get(id);
      next.push(old?.profile === profile && old.actions === actions ? old : { profile, scope, instanceId: id, projectId, actions });
    }
    return next;
  }, [scope, actions, snapshot?.profiles, snapshot?.instances]);
  useLayoutEffect(() => {
    previous.current = new Map(entries.map(entry => [entry.instanceId, entry]));
  }, [entries]);
  return <WidgetEffects.Provider value={entries}>{children}</WidgetEffects.Provider>;
}
