import { useTranslation } from 'react-i18next';
import { ARRIVAL_EFFECTS, PARTICLE_KINDS, type Arrival } from '../lib/appearance-effects';
import { arrivalParticles } from '../lib/theme-arrival';
import { artworkFiles, type AppearanceProfile } from '../lib/appearance-schema';
import { Select } from './Select';
import s from './AppearancePanel.module.scss';

export function NativeEffectsEditor({ profile: draft, onChange }: {
  profile: AppearanceProfile;
  onChange: (profile: AppearanceProfile) => void;
}) {
  const { t } = useTranslation();
  const editDecorations = (patch: Partial<AppearanceProfile>) => {
    const updated = { ...draft, ...patch };
    if (draft.artwork) {
      const files = artworkFiles(updated);
      updated.artwork = Object.fromEntries(Object.entries(draft.artwork).filter(([file]) => files.has(file)));
    }
    onChange(updated);
  };
  const ambient = draft.effects?.[0];
  const ambientPreset = !ambient ? 'none' :
    draft.effects?.length === 1 && ambient.type === 'particles' && ambient.kind &&
    Object.keys(ambient).length === 2 ? ambient.kind : 'custom';
  const effectChoice = (key: string, value: string, choices: readonly string[], change: (choice: string) => void) => (
    <label className={s.field} key={key}>
      {t('appearance.fx.' + key)}
      <Select ariaLabel={t('appearance.fx.' + key)} value={value}
        options={['none', ...choices, ...(value === 'custom' ? ['custom'] : [])].map(id => ({
          value: id, label: id === 'custom' ? t('appearance.values.custom') : id === 'none'
            ? t(key === 'userMessage' ? 'appearance.standard' : 'appearance.values.none') : t('appearance.fx.' + id),
        }))} onChange={choice => { if (choice !== 'custom') change(choice); }} />
    </label>
  );
  return <>
    <h4>{t('themeEffects.enabled')}</h4>
    <div className={s.effectsGrid}>
      {effectChoice('ambient', ambientPreset, PARTICLE_KINDS, kind =>
        editDecorations({ effects: kind === 'none' ? undefined :
          [{ type: 'particles', kind: kind as typeof PARTICLE_KINDS[number] }] }))}
      {(['userMessage','assistantMessage'] as const).map(key => {
        const arrival = draft.animations?.[key];
        const reply = key === 'assistantMessage';
        const value = !arrival || (reply && !arrivalParticles(arrival)) ? 'none'
          : Object.keys(arrival).length === 1 && arrival.effect || 'custom';
        const choices = reply ? ARRIVAL_EFFECTS.filter(effect => arrivalParticles({ effect })) : ARRIVAL_EFFECTS;
        return effectChoice(key, value, choices, effect => {
          const animations = { ...draft.animations };
          if (effect === 'none') delete animations[key];
          else animations[key] = { effect: effect as Arrival['effect'] };
          editDecorations({ animations: Object.keys(animations).length ? animations : undefined });
        });
      })}
    </div>
  </>;
}
