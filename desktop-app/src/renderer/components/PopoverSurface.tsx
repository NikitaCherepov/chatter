import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, type HTMLAttributes } from 'react';
import { usePresence } from 'framer-motion';

/** Pair with AnimatePresence and motion.popover. CSS handles reversals and reduced motion. */
export const PopoverSurface = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  function PopoverSurface(props, forwardedRef) {
    const ref = useRef<HTMLDivElement>(null);
    const [present, safeToRemove] = usePresence();
    useImperativeHandle(forwardedRef, () => ref.current!, []);

    useLayoutEffect(() => {
      if (present) return;
      const transitions = ref.current!.getAnimations().filter(animation =>
        animation instanceof CSSTransition && animation.transitionProperty === 'opacity'
      );

      // Even with reduced motion, wait for AnimatePresence's layout effect to register
      // the exit. A quick reopen must cancel the pending removal.
      let cancelled = false;
      void Promise.allSettled(transitions.map(animation => animation.finished)).then(() => {
        if (!cancelled) safeToRemove();
      });
      return () => { cancelled = true; };
    }, [present, safeToRemove]);

    return <div data-native-overlay {...props} ref={ref} {...(present ? {} : { inert: '' })} />;
  },
);
