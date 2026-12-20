import { useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { MarkdownRenderer } from './MarkdownRenderer';
import type { Announcement } from '../lib/announcements';
import { Button } from './UiPrimitives';
import { Icon } from './Icon';
import { startPractice } from './WindowPractice';
import { TourDemo } from './TourDemo';
import s from './OnboardingModal.module.scss';

type Props = {
  announcements: Announcement[];
  onDone: (seenIds: string[]) => void;
};

export function OnboardingModal({ announcements, onDone }: Props) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  const reduce = useReducedMotion();
  const [practice, setPractice] = useState(false);
  const [index, setStep] = useState(0);
  const [hold, setHold] = useState<'all' | 'slide'>();
  const paused = !!hold;
  const setIndex = (i: number) => {
    if (i !== index && hold === 'slide') setHold(undefined);
    setStep(i);
  };
  const slides = announcements.flatMap(a => a.slides);
  const slide = slides[index];
  const last = index === slides.length - 1;
  const finish = () => onDone(announcements.map(a => a.id));

  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, [practice]);

  if (practice || !slide) return null;
  const title = t(slide.titleKey).replace(/^#+\s*/, '');
  const body = t(slide.bodyKey, { keyName: /Mac/i.test(navigator.platform) ? '⌘' : 'Ctrl' });
  const playback = t(paused ? 'onboarding.tour.play' : 'tools.transcription.pause');
  return (
    <dialog ref={dialog} className={s.modal} aria-labelledby="announcement-heading"
      onCancel={event => { event.preventDefault(); finish(); }}
      onKeyDown={event => {
        if (event.key === 'Escape') event.stopPropagation();
        if (event.target instanceof HTMLInputElement || event.altKey || event.ctrlKey || event.metaKey) return;
        if (event.key === 'ArrowLeft' && index > 0) setIndex(index - 1);
        if (event.key === 'ArrowRight' && !last) setIndex(index + 1);
      }}>
      <div className={s.header}>
        <span className={s.brand}><Icon name="check" size={15} /></span>
        <strong>Chatter{slide.demo && ' 3.0'}</strong>
        {slide.demo && !reduce && <Button variant="ghost" className={s.play} onClick={() => setHold(paused ? undefined : 'all')}
          title={playback} aria-label={playback}><Icon name={paused ? 'play' : 'pause'} size={16} /></Button>}
        <Button variant="ghost" onClick={finish} aria-label={last ? t('common.close') : t('onboarding.tour.skip')}>
          {!last && t('onboarding.tour.skip')}<Icon name="close" size={15} />
        </Button>
      </div>
      <div className={s.body}>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={slide.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            transition={{ duration: reduce ? 0 : 0.12 }} className={s.slide}>
            {slide.demo ? <>
              <TourDemo demo={slide.demo} paused={paused || !!reduce} stop={() => setHold(hold ?? 'slide')} />
              <div className={s.copy} aria-live="polite">
                <h2 id="announcement-heading">{title}</h2>
                {body.includes('\n') ? <div className={s.notes}><MarkdownRenderer content={body} /></div> : <p>{body}</p>}
              </div>
            </> : <div className={s.legacy}>
              {slide.image && <img className={s.image} src={slide.image} alt="" />}
              <div id="announcement-heading" className={s.slideTitle}><MarkdownRenderer content={title} /></div>
              <MarkdownRenderer content={t(slide.bodyKey)} />
            </div>}
          </motion.div>
        </AnimatePresence>
      </div>
      {slide.demo === 'split' && <Button className={s.tryIt} onClick={() => {
        const event = new CustomEvent(startPractice, { cancelable: true, detail: () => setPractice(false) });
        if (!window.dispatchEvent(event)) setPractice(true);
      }}>{t('onboarding.tour.practice.start')}</Button>}
      <div className={s.footer}>
        {slides.length > 1 && <>
          <Button disabled={!index} onClick={() => setIndex(index - 1)}>{t('onboarding.back')}</Button>
          <div className={s.steps}>
            <span>{t('onboarding.stepIndicator', { current: index + 1, total: slides.length })}</span>
            {slides.map((item, i) => <button key={item.id} type="button" aria-current={index === i ? 'step' : undefined}
              title={t(item.titleKey).replace(/^#+\s*/, '')} onClick={() => setIndex(i)} />)}
          </div>
        </>}
        <Button variant="primary" onClick={() => last ? finish() : setIndex(index + 1)}>
          {t(last ? 'onboarding.done' : 'onboarding.next')}<Icon name={last ? 'check' : 'next'} size={14} />
        </Button>
      </div>
    </dialog>
  );
}
