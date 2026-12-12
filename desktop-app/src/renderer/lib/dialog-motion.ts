import { getAnimationPreference } from './animation-preferences';
import type { Variants } from 'framer-motion';

export const backdropVariants: Variants = {
  hidden: { opacity: 0, transition: { duration: .15 } },
  visible: { opacity: 1, transition: { duration: .16 } },
  exit: { opacity: 0, transition: { duration: .15 } },
};

const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const modalStyle = () => prefersReducedMotion() ? 'reduced' : getAnimationPreference('modalAnimation');
const reset = { y: 0, scale: 1, clipPath: 'none' };
// Motion can interpolate 'none' to inset(0%) on mounted dialogs, clipping the shadow.
const open = { ...reset, opacity: 1, transitionEnd: { clipPath: 'none' } };

const closed: Variants[string] = () => {
  const style = modalStyle();
  if (style === 'reduced') return { ...reset, opacity: 0, transition: { duration: .1 } };
  if (style === 'standard') return { ...reset, opacity: 0, y: 6, scale: .99, transition: { duration: .11, ease: 'easeIn' } };
  return {
    ...reset, opacity: 0, clipPath: 'inset(calc(47% - 0px) round 22px)',
    transition: { duration: .15, ease: [.42, .04, .75, .52] },
  };
};

export const modalVariants: Variants = {
  hidden: closed,
  visible: () => {
    const style = modalStyle();
    if (style === 'reduced') return { ...open, transition: { duration: .12 } };
    if (style === 'standard') return { ...open, transition: { duration: .2, ease: [.2, .8, .25, 1] } };
    return {
      ...open, clipPath: 'inset(calc(0% - 56px) round 12px)',
      transition: { duration: .28, ease: [.32, .42, .3, 1], opacity: { duration: .075 } },
    };
  },
  exit: closed,
};

export const modalContentVariants: Variants = {
  hidden: () => ({ opacity: modalStyle() === 'center' ? 0 : 1 }),
  visible: () => ({ opacity: 1, transition: { delay: modalStyle() === 'center' ? .065 : 0, duration: .14 } }),
  exit: () => ({ opacity: modalStyle() === 'center' ? 0 : 1, transition: { duration: .115, ease: 'easeIn' } }),
};
