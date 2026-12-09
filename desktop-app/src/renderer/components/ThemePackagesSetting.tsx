import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { localAppearance } from '../lib/appearance-service';
import rows from './RestrictionsSettings.module.scss';
import switches from './MemoryPopover.module.scss';
import s from './ThemeEffectsControls.module.scss';

export function ThemePackagesSetting() {
  const { t } = useTranslation(), client = useQueryClient();
  const queryKey = ['appearance-packages'] as const;
  const query = useQuery({ queryKey, queryFn: () => localAppearance('package-settings') as Promise<{ downloadsAllowed: boolean }>, staleTime: 30_000 });
  const change = useMutation({
    mutationFn: (downloadsAllowed: boolean) => localAppearance('set-package-settings', { downloadsAllowed }),
    onSuccess: value => client.setQueryData(queryKey, value),
  });
  const enabled = query.data?.downloadsAllowed ?? false;
  return <section className={`${rows.group} ${s.section}`}>
    <h3>{t('themePackages.title')}</h3>
    <div className={switches.toggleRow}>
      <label className={rows.label} htmlFor="theme-package-downloads">{t('themePackages.allow')}</label>
      <button id="theme-package-downloads" type="button" role="switch" aria-checked={enabled}
        aria-describedby="theme-package-help" disabled={!query.data || change.isPending}
        className={`${switches.toggle} ${enabled ? switches.toggleActive : ''}`}
        onClick={() => change.mutate(!enabled)}><span /></button>
    </div>
    <p id="theme-package-help" className={s.help}>{t('themePackages.help')}</p>
    {(query.error || change.error) && <p role="alert">{String((query.error || change.error)?.message)}</p>}
  </section>;
}
