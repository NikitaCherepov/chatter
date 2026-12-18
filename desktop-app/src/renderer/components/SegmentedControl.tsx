import { useId } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import s from './SegmentedControl.module.scss';

type Props = {
  label?: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  accent?: boolean;
  disabled?: boolean;
};

export function SegmentedControl({ label, value, options, onChange, accent, disabled }: Props) {
  const id = useId();
  const reduced = useReducedMotion();
  return (
    <div role={label ? 'group' : undefined} aria-label={label} className={s.segments} data-accent={accent}>
      {options.map(option => (
        <button type="button" key={option.value} disabled={disabled} aria-pressed={option.value === value}
          onClick={() => option.value !== value && onChange(option.value)}>
          {option.value === value && (
            <motion.span className={s.indicator} layoutId={id} layoutDependency={value}
              transition={{ duration: reduced ? 0 : .18, ease: [.2, .8, .25, 1] }} />
          )}
          {option.label}
        </button>
      ))}
    </div>
  );
}
