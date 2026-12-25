import { useState, type ComponentProps, type ReactNode, type Ref } from 'react';
import { motion, useIsPresent } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { backdropVariants, modalContentVariants, modalVariants } from '../lib/dialog-motion';
import { ChatVideoWallpaper } from './VideoWallpaper';
import { SettingsNavigation } from './SettingsNavigation';
import s from './SettingsModal.module.scss';

type Props = ComponentProps<typeof SettingsNavigation> & {
  caption: string;
  onClose: () => void;
  panel: ReactNode;
  panelRef?: Ref<HTMLDivElement>;
  panelHeader?: ReactNode;
  assistant?: ReactNode;
  children?: ReactNode;
};

export function SettingsFrame({ section, caption, onClose, panel, panelRef, panelHeader, assistant, children, ...navigation }: Props) {
  const { t } = useTranslation();
  const present = useIsPresent();
  const [headerReady, setHeaderReady] = useState(false);

  return (
    <div className={s.overlay} data-show-decoration={present && headerReady} style={{ pointerEvents: present ? undefined : 'none' }}>
      {/* Fading the wrapper changes what backdrop-filter can see during opening. */}
      <motion.div
        className={s.backdrop}
        aria-hidden="true"
        variants={backdropVariants}
        initial="hidden"
        animate="visible"
        exit="exit"
      />
      <motion.div
        className={s.frame}
        onClick={(e) => e.stopPropagation()}
        variants={modalVariants}
        initial="hidden"
        animate="visible"
        exit="exit"
      >
        {present && assistant}
        <div className={s.modal} data-appearance-part="settings" data-effect-target="settings" data-settling={!headerReady}>
          <motion.div className={s.header} data-appearance-part="settings-header" variants={modalContentVariants}
            onAnimationComplete={phase => { if (phase === 'visible') setHeaderReady(true); }}>
            <span className={s.title} data-appearance-part="settings-title">{t('settings.title')}</span>
            <span className={s.versionLabel}>{caption}</span>
            <button className={s.closeBtn} data-appearance-part="settings-close" onClick={onClose} aria-label={t('common.close')}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" strokeWidth="2" strokeLinecap="round">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </motion.div>

          <motion.div className={s.body} variants={modalContentVariants}>
            <SettingsNavigation section={section} {...navigation} />
            <div className={s.settingsContent} data-appearance-part="settings-content" data-effect-target={`settings.${section}`}>
              {panelHeader}
              <div className={s.settingsPanelHost} ref={panelRef}>{panel}</div>
            </div>
          </motion.div>
        </div>
      </motion.div>
      {/* Prepare the isolated layer during opening and keep it through the exit. */}
      <ChatVideoWallpaper overlay="SettingsOverlay" />
      {children}
    </div>
  );
}
