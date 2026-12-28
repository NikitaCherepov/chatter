import { usesWallpaper } from '../../main/wallpaper-selection';
import { useEffect, useState, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { ConfirmationCard } from './ConfirmationCard';
import { AppearanceSample } from './AppearancePanel';
import { ThemeCover } from './ThemeCover';
import { ThemeCodeNotice } from './ThemePackageNotice';
import { WallpaperSample } from './WallpaperSample';
import { useMonitors } from '../lib/wallpaper-layout';
import { useAppearance } from '../lib/appearance-service';
import {
  APPEARANCE_APPLIED_EVENT,
  finishAppearancePreview,
  previewAppearance,
} from '../lib/appearance-runtime';
import type { AppearanceProfile } from '../lib/appearance-schema';
import s from './SettingsModal.module.scss';
import styles from './AppearancePanel.module.scss';
export type AppearanceProposal = { proposal_id: string; profile: AppearanceProfile; local_draft?: string };
export function AppearanceConfirmation({
  proposal,
  onResolved,
  ...queueProps
}: {
  proposal: AppearanceProposal;
  onResolved: () => void;
} & Pick<ComponentProps<typeof ConfirmationCard>, 'queueControl' | 'onBusyChange'>) {
  useEffect(() => {
    const done = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail.id === proposal.profile.id && detail.revision === proposal.profile.revision)
        onResolved();
    };
    window.addEventListener(APPEARANCE_APPLIED_EVENT, done);
    return () => window.removeEventListener(APPEARANCE_APPLIED_EVENT, done);
  }, [proposal, onResolved]);
  const query = useAppearance(),
    { t } = useTranslation(),
    [error, setError] = useState(''),
    [sample, setSample] = useState(false);
  const wallpaper = proposal.profile.wallpaper;
  const separate = !!wallpaper && query.workspace?.wallpaperMode === 'separate';
  const screens = useMonitors(separate);
  const [target, setTarget] = useState('');
  const displayId = separate ? (screens.find(d => d.display_id === target) ?? screens.find(d => d.primary) ?? screens[0])?.display_id : undefined;
  const active = (wallpaper ? usesWallpaper(query.workspace, proposal.profile.id) : query.data?.activeId === proposal.profile.id) ||
    query.baseId === proposal.profile.id;
  return (
    <ConfirmationCard
      {...queueProps}
      id={proposal.proposal_id}
      title={t(wallpaper ? 'desktopWallpaper.proposal' : proposal.profile.shell ? 'appearance.shellProposal' : 'appearance.proposal')}
      actions={
        <>
          <button
            className={s.cancelBtn}
            disabled={query.saving}
            onClick={async () => {
              try {
                const profile =
                  active
                    ? {
                        ...proposal.profile,
                        id: crypto.randomUUID(),
                        revision: 0,
                        name: proposal.profile.name,
                      }
                    : proposal.profile;
                await query.change({ action: 'save', profile, apply: false });
                if (!wallpaper) previewAppearance(null);
                onResolved();
              } catch {
                setError(t('appearance.failed'));
              }
            }}
          >
            {active
              ? t('appearance.copy')
              : t('appearance.save')}
          </button>
          <button className={s.cancelBtn} onClick={() => wallpaper ? setSample(!sample) : previewAppearance(proposal.profile, proposal.local_draft)}>
            {t(wallpaper && sample ? 'desktopWallpaper.hide' : 'appearance.preview')}
          </button>
          <button
            className={s.saveBtn}
            disabled={query.saving || separate && !displayId}
            onClick={async () => {
              try {
                await query.change({ action: 'save', profile: proposal.profile, displayId, apply: true });
                if (!wallpaper) finishAppearancePreview(proposal.profile);
                onResolved();
              } catch {
                setError(t('appearance.failed'));
              }
            }}
          >
            {t('appearance.saveApply')}
          </button>
          <button
            className={s.cancelBtn}
            disabled={query.saving}
            onClick={() => {
              if (!wallpaper) previewAppearance(null);
              onResolved();
            }}
          >
            {t('appearance.dismiss')}
          </button>
        </>
      }
    >
      <div className={styles.section}>
        <strong>{proposal.profile.name}</strong>
        {separate && <select aria-label={t('desktopWallpaper.separate')} value={displayId ?? ''} onChange={e => setTarget(e.target.value)}>
          {screens.map((d, i) => <option key={d.display_id} value={d.display_id}>
            {i + 1} · {d.name} · {d.pixel_size.width} × {d.pixel_size.height}
          </option>)}
        </select>}
        {proposal.profile.effectSource && <ThemeCodeNotice />}
        {wallpaper ? sample && <WallpaperSample profile={proposal.profile} /> :
          <ThemeCover profile={proposal.profile}><AppearanceSample profile={proposal.profile} /></ThemeCover>}
        <p className={styles.hint}>{t(wallpaper ? 'desktopWallpaper.proposalHelp' : 'appearance.proposalHelp')}</p>
        {proposal.profile.shell && <p className={styles.hint}>{t('appearance.shellWarning')}</p>}
        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
      </div>
    </ConfirmationCard>
  );
}
