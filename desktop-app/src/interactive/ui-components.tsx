import * as React from 'react';
import { useWidget } from './runtime-sdk';
import { WidgetSurface as Surface, type WidgetSurfaceProps } from '../renderer/components/UiPrimitives';
import { SelectControl, type SelectProps } from '../renderer/components/Select';
import styles from '../renderer/components/UiPrimitives.module.scss?inline';
import selectStyles from '../renderer/components/Select.module.scss?inline';
export type { SelectProps, SelectOption, SelectBadge, SelectOptionMeta, BadgeColor } from '../renderer/components/Select';
export { Button, Toggle, WidgetRow, WidgetMetric, WidgetSlider } from '../renderer/components/UiPrimitives';
export type { ButtonProps, ToggleProps, WidgetSurfaceProps, WidgetMetricProps, WidgetSliderProps } from '../renderer/components/UiPrimitives';
const style = document.createElement('style');
style.textContent = styles + '\n' + selectStyles;
document.head.append(style);

/** Optional native styling. Pass layout explicitly or let placement and shape choose it. */
export function WidgetSurface(props: WidgetSurfaceProps) {
  const widget = useWidget();
  const width = widget?.layout.width ?? 320;
  const height = widget?.layout.height ?? 240;
  const layout = props.layout ?? (height <= 64 && width >= 180 ? 'horizontal' : width < 140 ? 'vertical' : 'card');
  return <Surface {...props} layout={layout} />;
}

/** Native Chatter selector. Its menu can extend outside an embedded widget. */
export function Select({ compact, floating = true, ...props }: SelectProps) {
  const widget = useWidget();
  const placement = widget?.layout.placement;
  return <SelectControl {...props} compact={compact ?? (placement === 'top' || placement === 'bottom')}
    floating={floating} />;
}
