import type { Variants } from 'framer-motion';

export const backdropVariants: Variants = {
  hidden: { opacity: 0, transition: { duration: .11 } },
  visible: { opacity: 1, transition: { duration: .14 } },
  exit: { opacity: 0, transition: { duration: .11 } },
};

const closed = { opacity: 0, y: 6, scale: .99, transition: { duration: .11, ease: 'easeIn' as const } };

export const modalVariants: Variants = {
  hidden: closed,
  visible: { opacity: 1, y: 0, scale: 1, transition: { duration: .2, ease: [.2, .8, .25, 1] } },
  exit: closed,
};
