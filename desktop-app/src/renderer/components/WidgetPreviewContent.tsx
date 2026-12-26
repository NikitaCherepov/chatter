import { useLayoutEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { overlayOnly, widgetEffectProfile, type WidgetProfile } from '../../main/widget-effects';
import { createEffectActions } from '../lib/native-effect-actions';
import { EmbeddedWidget } from './EmbeddedWidget';
import { NativeEffectLayer } from './NativeEffectLayer';

type Props = Omit<ComponentProps<typeof EmbeddedWidget>, 'project' | 'visible' | 'fillShape'> & {
  profile: WidgetProfile;
  widget: NonNullable<ComponentProps<typeof NativeEffectLayer>['widget']>;
};

// Manual preview and inspect_ui both use the card's private copy of storage
// and its existing request bridge. Neither registers live tools or desktop layers.
export function WidgetPreviewContent({ profile, widget, ...card }: Props) {
  const [token, setToken] = useState<string>();
  const current = useRef(card);
  current.current = card;
  const controller = useMemo<Props['widget']>(() => {
    if (!token) return widget;
    const actions = createEffectActions(widget.scope, () => {}, current.current.state, () => {});
    return { ...widget, previewSdk: { ...actions, preview: {
      token, request: current.current.bridge?.onRequest && ((request, context) =>
        current.current.bridge!.onRequest(request, context)),
    } } };
  }, [widget, token]);
  useLayoutEffect(() => controller.previewSdk?.update(card.state), [controller, card.state]);
  const effect = widgetEffectProfile(profile);
  const hasCard = !overlayOnly(profile);
  return <>
    {hasCard && <EmbeddedWidget {...card} project={profile.shell!} visible fillShape onPreviewToken={setToken} />}
    {effect && (!hasCard || token) && <NativeEffectLayer widget={controller} overlay="WindowOverlay"
      profile={effect} mode={card.state.dark ? 'dark' : 'light'} />}
  </>;
}
