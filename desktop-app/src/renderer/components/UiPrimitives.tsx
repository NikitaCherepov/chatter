import { Loader } from './Loader';
import * as React from 'react';
import s from './UiPrimitives.module.scss';

export type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost';
  busy?: boolean;
};
export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', busy, disabled, className = '', children, type = 'button', ...props }, ref,
) {
  return <button {...props} ref={ref} type={type} disabled={disabled || busy}
    aria-busy={busy || undefined} className={`${s.button} ${s[variant]} ${className}`}>
    {busy && <Loader size="1em" />}{children}
  </button>;
});

export type ToggleProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange' | 'size'> & {
  label: React.ReactNode;
  hideLabel?: boolean;
  onCheckedChange?: (checked: boolean) => void;
};
export function Toggle({ label, hideLabel, onCheckedChange, className = '', ...props }: ToggleProps) {
  return <label className={`${s.toggle} ${className}`}>
    <input {...props} type="checkbox" role="switch" onChange={event => onCheckedChange?.(event.target.checked)} />
    <span className={hideLabel ? s.visuallyHidden : undefined}>{label}</span>
  </label>;
}

export type WidgetSurfaceProps = React.HTMLAttributes<HTMLElement> & {
  title?: string;
  icon?: React.ReactNode;
  actions?: React.ReactNode;
  /** Primary input, kept ahead of secondary content in a constrained dock. */
  controls?: React.ReactNode;
  layout?: 'card' | 'horizontal' | 'vertical';
};
export function WidgetSurface({ title, icon, actions, controls, layout = 'card', className = '', children, ...props }: WidgetSurfaceProps) {
  return <section {...props} className={`${s.surface} ${className}`} data-widget-layout={layout} data-has-controls={controls ? true : undefined}>
    {(title || icon || actions) && <header className={s.heading}>
      {(title || icon) && <div className={s.identity}>{icon && <span className={s.icon}>{icon}</span>}
        {title && <strong title={title}>{title}</strong>}</div>}
      {actions && <div className={s.actions}>{actions}</div>}
    </header>}
    {children != null && <div className={s.body}>{children}</div>}
    {controls && <div className={s.controls}>{controls}</div>}
  </section>;
}
export function WidgetRow({ className = '', ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div {...props} className={`${s.row} ${className}`} />;
}
export type WidgetMetricProps = Omit<React.HTMLAttributes<HTMLDivElement>, 'children'> & {
  label: string;
  value: React.ReactNode;
  unit?: string;
};
export function WidgetMetric({ label, value, unit, className = '', ...props }: WidgetMetricProps) {
  return <div {...props} className={`${s.metric} ${className}`} aria-label={label}>
    <span className={s.value}>{value}{unit && <span className={s.unit}>{unit}</span>}</span>
    <span className={s.label}>{label}</span>
  </div>;
}

export type WidgetSliderProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'size' | 'min' | 'max' | 'step' | 'value'> & {
  label: string;
  min: number;
  max: number;
  step?: number;
  value: number;
  displayValue?: string;
  compact?: boolean;
  stepButtons?: {
    decreaseLabel: string;
    increaseLabel: string;
    onStep: (amount: number) => void;
  };
};

export function WidgetSlider({
  label, min, max, step = 1, value, displayValue = String(value), compact, stepButtons,
  className = '', disabled, ...props
}: WidgetSliderProps) {
  return <div className={`${s.sliderGroup} ${className}`} data-compact={compact || undefined}>
    <span className={compact ? s.visuallyHidden : s.sliderLabel}>{label}</span>
    <div className={s.sliderControl}>
      {stepButtons && <Button className={s.sliderStep} disabled={disabled || value <= min}
        aria-label={stepButtons.decreaseLabel} onClick={() => stepButtons.onStep(-step)}>−</Button>}
      <input {...props} className={s.sliderInput} type="range" min={min} max={max} step={step}
        value={value} disabled={disabled} aria-label={label} aria-valuetext={displayValue} />
      <span className={s.sliderValue} aria-hidden="true">{displayValue}</span>
      {stepButtons && <Button className={s.sliderStep} disabled={disabled || value >= max}
        aria-label={stepButtons.increaseLabel} onClick={() => stepButtons.onStep(step)}>+</Button>}
    </div>
  </div>;
}
