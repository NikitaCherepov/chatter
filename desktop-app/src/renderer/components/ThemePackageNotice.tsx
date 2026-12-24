import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { appearanceDependencies } from '../lib/appearance-project';
import type { AppearanceProfile } from '../lib/appearance-schema';
import { Tooltip } from './Tooltip';
import { Icon } from './Icon';
import s from './AppearancePanel.module.scss';

type Props = {
  shell?: AppearanceProfile['shell'];
  dependencies?: Record<string, string>;
  downloadsDisabled: boolean;
};

export function ThemeCodeNotice() {
  const { t } = useTranslation();
  return <Tooltip content={t('appearance.effectCodeHint')}>
    <span className={s.codeNotice}><Icon name="code" size={14} />{t('appearance.effectCode')}</span>
  </Tooltip>;
}

function showPackageSetting() {
  const toggle = document.getElementById('theme-package-downloads');
  toggle?.focus({ preventScroll: true });
  toggle?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
}

export const ThemePackageNotice = memo(function ThemePackageNotice({ shell, dependencies, downloadsDisabled }: Props) {
  const { t } = useTranslation();
  if (shell?.files['package.json']) {
    // An unfinished local draft must remain editable even if its manifest is invalid.
    try { dependencies = appearanceDependencies(shell); } catch { return null; }
  }
  const packages = Object.entries(dependencies ?? {});
  if (!packages.length) return null;
  return <div className={s.packages} data-downloads-disabled={downloadsDisabled}>
    <Tooltip content={<div className={s.packageList}>
      {packages.map(([name, version]) => <div key={name}>{name}@{version}</div>)}
    </div>}>
      <span className={s.packageBadge} tabIndex={0}>npm · {packages.length}</span>
    </Tooltip>
    {downloadsDisabled && <div>
      {t('themePackages.disabled')}{' '}
      <button type="button" onClick={showPackageSetting}>{t('themePackages.goToSetting')}</button>
    </div>}
  </div>;
});
