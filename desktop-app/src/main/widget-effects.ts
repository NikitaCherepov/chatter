import type { AppearanceProfile } from './appearance-schema';
import { EFFECT_ENTRY, isEffectModule } from './appearance-project';

export function overlayOnly(profile: AppearanceProfile) {
  return profile.shell?.entry === EFFECT_ENTRY;
}

// Runtime projection only. The project still has a single manifest and source archive.
const projections = new WeakMap<AppearanceProfile, AppearanceProfile>();
export function widgetEffectProfile(profile: AppearanceProfile) {
  const shell = profile.shell;
  if (shell?.language !== 'tsx' || !(EFFECT_ENTRY in shell.files)) return;
  const cached = projections.get(profile);
  if (cached) return cached;
  const { [EFFECT_ENTRY]: effectSource, ...files } = shell.files;
  const projected: AppearanceProfile = {
    ...profile, id: 'widget:' + profile.id, effectSource,
    effectFiles: Object.fromEntries(Object.entries(files).filter(([file]) => isEffectModule(file))),
    artwork: shell.assets,
    effectAssets: Object.keys(shell.assets ?? {}).filter(file => /\.(png|jpe?g|gif|webp)$/i.test(file)),
  };
  projections.set(profile, projected);
  return projected;
}
