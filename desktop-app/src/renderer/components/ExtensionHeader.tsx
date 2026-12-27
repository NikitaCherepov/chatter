import { useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { ThemeView, useThemeLibrary } from '../lib/theme-library';
import { SegmentedControl } from './SegmentedControl';
import { useVirtualRows, VirtualRowsContext } from './VirtualRows';
import settings from './SettingsModal.module.scss';
import s from './ExtensionHeader.module.scss';

type Props = {
  section: 'themes' | 'shells' | 'widgets' | 'wallpapers';
  library: Pick<ReturnType<typeof useThemeLibrary>, 'view' | 'switchView' | 'busy'>;
  disabled?: boolean;
  onSwitch?: () => void;
  children?: ReactNode;
};

export function ExtensionPanel({ section, className = '', children }: Pick<Props, 'section' | 'children'> & { className?: string }) {
  const scroller = useRef<HTMLDivElement>(null);
  const viewport = useVirtualRows(scroller, section, true, 320);
  return <div ref={scroller} className={`${settings.panel} ${className}`}>
    <VirtualRowsContext.Provider value={viewport}>{children}</VirtualRowsContext.Provider>
  </div>;
}

export function ExtensionHeader({ section, library, disabled, onSwitch, children }: Props) {
  const { t } = useTranslation();
  const title = t('settings.sections.' + section);
  return (
    <header className={s.header}>
      <h2 className={settings.panelTitle}>{title}</h2>
      <p>{t('settings.extensions.' + section)}</p>
      <div className={s.toolbar}>
        <SegmentedControl label={title} value={library.view} disabled={disabled || library.busy}
          options={['local', 'mine', 'catalog'].map(value => ({ value, label: t('appearance.library.' + value) }))}
          onChange={value => {
            onSwitch?.();
            library.switchView(value as ThemeView);
          }} />
        {library.view === 'local' && children && (
          <div className={s.actions} data-settings-editor={section === 'widgets' || section === 'wallpapers' ? section : undefined}>
            {children}
          </div>
        )}
      </div>
    </header>
  );
}
