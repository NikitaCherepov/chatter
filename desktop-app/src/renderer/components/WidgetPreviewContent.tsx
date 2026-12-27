import { lazy, Suspense, useLayoutEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { overlayOnly, widgetEffectProfile, type WidgetProfile } from '../../main/widget-effects';
import { thumbnailDemoState } from '../../main/theme-thumbnail-demo';
import { createEffectActions } from '../lib/native-effect-actions';
import { WidgetEffects } from '../lib/widget-effects';
import { EmbeddedWidget, WidgetErrorBoundary } from './EmbeddedWidget';
import { NativeEffectLayer } from './NativeEffectLayer';

const DemoChat = lazy(() => import('../ThemeInspection').then(module => ({ default: module.DemoChat })));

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
  const mode = card.state.dark ? 'dark' : 'light';
  // Keep the same runtime key in the window, chat and settings, even after a resize.
  const scene = useMemo(() => !hasCard && effect && ({
    seed: thumbnailDemoState(profile, mode),
    widgets: [{ ...controller, profile: effect, mode }] as const,
  }), [hasCard, effect, profile, controller, mode]);
  if (scene) return <WidgetErrorBoundary fail={error => card.onFailure(error instanceof Error ? error.message : String(error))}>
    <WidgetEffects.Provider value={scene.widgets}>
      <Suspense fallback={null}><DemoChat seed={scene.seed} effects={false} widgetPreview /></Suspense>
    </WidgetEffects.Provider>
  </WidgetErrorBoundary>;
  return <>
    {hasCard && <EmbeddedWidget {...card} project={profile.shell!} visible fillShape onPreviewToken={setToken} />}
    {effect && token && <NativeEffectLayer widget={controller} overlay="WindowOverlay" profile={effect} mode={mode} />}
  </>;
}
