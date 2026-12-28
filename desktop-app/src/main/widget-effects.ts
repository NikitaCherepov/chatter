import type { WidgetInstance, WidgetSnapshot } from './widgets';
import type { AppearanceProfile } from './appearance-schema';
import { EFFECT_ENTRY, isEffectModule } from './appearance-project';

// Runtime only. The main process inspects the entry before sending a snapshot or preview.
export type WidgetProfile = AppearanceProfile & { definedWidget?: { view: [number, number]; isolated?: boolean } };

export function overlayOnly(profile: AppearanceProfile) {
  return profile.shell?.entry === EFFECT_ENTRY;
}

// Layout commands change neither the reviewed code nor the catalog. Resolve
// persisted rows against the same profiles as a full load, in their saved order.
export function withWidgetLayout(snapshot: Omit<WidgetSnapshot, 'instances'>, rows: WidgetInstance[]): WidgetSnapshot {
  const profiles = new Map(snapshot.profiles.map(profile => [profile.id, profile]));
  const instances = rows.flatMap(row => {
    const profile = profiles.get(row.projectId);
    if (!profile) return [];
    return [{ ...row, name: profile.name,
      ...(overlayOnly(profile) && { overlayOnly: true, placement: 'floating' as const }) }];
  });
  return { ...snapshot, instances };
}

// Runtime projection only. The project still has a single manifest and source archive.
const projections = new WeakMap<AppearanceProfile, AppearanceProfile>();
export function widgetEffectProfile(profile: WidgetProfile) {
  const shell = profile.shell;
  if (shell?.language !== 'tsx' || (!profile.definedWidget && !overlayOnly(profile))) return;
  const cached = projections.get(profile);
  if (cached) return cached;
  // The card's default supplies the controller. Named visual layers are the
  // same exports as in effects.tsx. Never mount the card as a foreground.
  const { [EFFECT_ENTRY]: effectSource = `export { default as SharedRuntime } from './${shell.entry}'; export * from './${shell.entry}'`, ...files } = shell.files;
  if (profile.definedWidget && !profile.definedWidget.isolated) {
    // Let the TS loader drop imports used only by the view, including components
    // with DOM initialization. Keep line numbers for controller diagnostics.
    const [start, end] = profile.definedWidget.view;
    const source = files[shell.entry];
    const lines = source.slice(start, end).replace(/[^\n]/g, '');
    files[shell.entry] = source.slice(0, start) + lines + 'view(){}' + source.slice(end);
  }
  const projected: AppearanceProfile = {
    ...profile, id: 'widget:' + profile.id, effectSource,
    effectFiles: Object.fromEntries(Object.entries(files).filter(([file]) => isEffectModule(file, true))),
    artwork: shell.assets,
    effectAssets: Object.keys(shell.assets ?? {}).filter(file => /\.(png|jpe?g|gif|webp)$/i.test(file)),
  };
  projections.set(profile, projected);
  return projected;
}
