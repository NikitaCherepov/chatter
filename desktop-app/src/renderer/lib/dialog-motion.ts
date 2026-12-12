import type { Variants } from 'framer-motion';

export const backdropVariants: Variants = {
  hidden: { opacity: 0, transition: { duration: .15 } },
  visible: { opacity: 1, transition: { duration: .16 } },
  exit: { opacity: 0, transition: { duration: .15 } },
};

// Reveal the panel at its final size, leaving room for its shadow when open.
const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const closed = () => prefersReducedMotion()
  ? { opacity: 0, clipPath: 'none', transition: { duration: .1 } }
  : {
      opacity: 0, clipPath: 'inset(calc(47% - 0px) round 22px)',
      transition: { duration: .15, ease: [.42, .04, .75, .52] as const },
    };

export const modalVariants: Variants = {
  hidden: closed,
  visible: () => prefersReducedMotion()
    ? { opacity: 1, clipPath: 'none', transition: { duration: .12 } }
    : {
        opacity: 1, clipPath: 'inset(calc(0% - 56px) round 12px)',
        transition: { duration: .28, ease: [.32, .42, .3, 1], opacity: { duration: .075 } },
        transitionEnd: { clipPath: 'none' },
      },
  exit: closed,
};

export const modalContentVariants: Variants = {
  hidden: { opacity: 0 },
  visible: () => ({ opacity: 1, transition: { delay: prefersReducedMotion() ? 0 : .065, duration: .14 } }),
  exit: { opacity: 0, transition: { duration: .115, ease: 'easeIn' } },
};
