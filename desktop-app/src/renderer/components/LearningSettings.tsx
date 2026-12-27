import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DESKTOP_ANNOUNCEMENTS, type Announcement, type TourScene } from '../lib/announcements';
import { Button } from './UiPrimitives';
import { Icon } from './Icon';
import { OnboardingModal } from './OnboardingModal';
import { TourDemo } from './TourDemo';
import settings from './SettingsModal.module.scss';
import s from './LearningSettings.module.scss';

const titles: Partial<Record<TourScene, string>> = {
  newspapers: 'tools.panel.newspapers',
  transcription: 'tools.panel.transcription',
  subtitles: 'tools.transcription.subtitles',
  telegram: 'telegram.title',
  panels: 'workspace.layouts',
  widgets: 'workspace.widgets',
  themes: 'settings.sections.themes',
  shells: 'settings.sections.shells',
  helper: 'settings.assistant.title',
};

// The four room slides form one walkthrough. Each other slide stands on its own.
const lessons: Announcement[] = DESKTOP_ANNOUNCEMENTS.flatMap(group => group.lessonTitleKey
  ? [group] : group.slides.map(slide => ({ id: group.id, slides: [slide] })))
  .sort((a, b) => Number(isExtra(a)) - Number(isExtra(b)));

function isExtra(lesson: Announcement) {
  return ['features', 'experimental'].includes(lesson.slides[0].id);
}

export function LearningSettings() {
  const { t } = useTranslation();
  const [selection, setSelection] = useState<Announcement[] | null>(null);

  return <div className={settings.panel}>
    <header className={s.header} data-settings-field>
      <div className={settings.panelTitle}>{t('settings.sections.learning')}</div>
      <Button variant="primary" onClick={() => setSelection(DESKTOP_ANNOUNCEMENTS)}>
        <Icon name="play" size={14} /><span>{t('onboarding.tour.replay')}</span>
      </Button>
    </header>
    <div className={s.grid}>
      {lessons.map(lesson => {
        const slide = lesson.slides[0];
        const label = lesson.lessonTitleKey || (slide.demo && titles[slide.demo]);
        const title = t(label || slide.titleKey).replace(/^#+\s*/, '');
        return <div key={slide.id} className={s.lesson} data-lesson={slide.id} data-settings-field>
          {slide.demo && !isExtra(lesson) ? <div className={s.cover} inert aria-hidden>
            <TourDemo demo={slide.demo} preview paused stop={() => {}} />
          </div> : <Icon name={slide.id === 'features' ? 'shield' : 'tools'} size={16} />}
          <button type="button" className={s.open} onClick={() => setSelection([lesson])}>
            <span>{title}</span><Icon name="next" size={15} />
          </button>
        </div>;
      })}
    </div>
    {selection && <OnboardingModal announcements={selection} onDone={() => setSelection(null)} />}
  </div>;
}
