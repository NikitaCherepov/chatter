import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import { DesktopContext } from './DesktopLayer';
import { EffectDisplays } from './EffectDisplays';
import type { ScreenDisplay } from '../../main/effect-desktop';
import { ConfirmDialog } from './ConfirmDialog';
import { effectTargets } from '../lib/native-effect-targets';
import { permissionIdentity, subscribePermissions, setPermission, themeCodeVersion, ThemeAccess, wallpaperPermissionId } from '../lib/theme-permissions';
import { connectEffectSdk, type WidgetPreviewSdk } from '../lib/native-effect-sdk';
import type { AppearanceProfile } from '../lib/appearance-schema';
import { localAppearance } from '../lib/appearance-service';
import { readThemeEffectsPreferences, subscribeThemeEffects } from '../lib/theme-effects-preferences';
import { subscribeWidgetViews } from '../lib/widget-runtime-view';
import type { WorldObjects } from '../lib/world-objects';
import { effectSite } from '../lib/effect-site';
import { observeEffect, recordEffect } from '../lib/effect-metrics';
import { subscribeEffectScene, type Scene, type EffectOverlay } from '../lib/native-effect-scene';
import { effectRuntime } from '../lib/native-effect-runtime';
import { holdWallpaperFrame } from '../lib/wallpaper-frame';
import { connectEffectTools, effectNavigation, NativeEffectActions } from '../lib/native-effect-actions';
import { effectInteraction } from '../lib/native-effect-interaction';
import { useChatWindow } from '../lib/chat-window-context';
import { getAppearancePreview, setAppearancePreviewError } from '../lib/appearance-runtime';
import { formatAppearanceDiagnostic } from '../lib/appearance-validation';
import { connectWallpaperClock, requestWallpaperFrame } from '../lib/wallpaper-scheduler';
import s from './VideoWallpaper.module.scss';

export type EffectWidget = {
  scope: string; instanceId: string; projectId?: string; preview?: boolean; actions?: React.ContextType<typeof NativeEffectActions>;
  previewSdk?: WidgetPreviewSdk;
  onReady?: (layer: string, layers: string[]) => void; onFailure?: (message: string) => void; request?: typeof localAppearance;
};
type Props = { widget?: EffectWidget; profile: AppearanceProfile; mode: 'light' | 'dark'; overlay?: EffectOverlay; chatId?: number;
  wallpaperScope?: { scope: string }; wallpaperPreview?: boolean };

type Channel = {
  stopClock?: () => void;
  port: MessagePort;
  interaction?: ReturnType<typeof effectInteraction>;
  tools?: ReturnType<typeof connectEffectTools>;
  sdk?: ReturnType<typeof connectEffectSdk>;
  objects?: ReturnType<WorldObjects['connect']>;
  stopWatch?: () => void;
  stopMetrics?: () => void;
  stopTargets?: () => void;
};
type Program = { version: string; sessions: WeakMap<object, ThemeAccess>; code: string; css?: string; libraries: string[]; layers: string[]; runtime?: boolean; shared?: boolean; desktop?: boolean; wallpaper?: { controller: boolean; only: boolean }; images: Record<string, Blob> };
type Prepared = {
  profile: AppearanceProfile;
  program?: Program;
  content?: Element | null;
  runtime?: ReturnType<typeof effectRuntime>;
};
let nextSurface = 0;
// Compiled code and assets can be reused even across detached windows.
const idle = () => () => {};
const preparations = new WeakMap<AppearanceProfile, Promise<Program>>();
async function prepare(profile: AppearanceProfile, request = localAppearance): Promise<Program> {
  const result = await request('compile-effect', { source: profile.effectSource, files: profile.effectFiles, widget: !!profile.shell });
  const images: Record<string, Blob> = {};
  for (const file of profile.effectAssets ?? []) {
    const url = profile.artwork?.[file];
    if (!url) throw new Error('effects.tsx · ' + file);
    const { data, mimeType } = await request('asset', { url, widget: !!profile.shell });
    images[file] = new Blob([data], { type: mimeType });
  }
  return { ...result, images, version: await themeCodeVersion(profile), sessions: new WeakMap() };
}
export function NativeEffectLayer(props: Props) {
  const prefs = useSyncExternalStore(subscribeThemeEffects, readThemeEffectsPreferences);
  const detached = useChatWindow() !== window;
  const themeActions = useContext(NativeEffectActions);
  const actions = props.widget ? props.widget.actions ?? null : themeActions;
  const background = props.wallpaperScope || props.wallpaperPreview;
  if (!props.widget && !background && (!prefs.effectsEnabled || !prefs.intensity)) return null;
  const scope = props.wallpaperScope?.scope ?? (detached ? 'detached' : actions?.scope ?? 'preview');
  return <EffectHost key={scope} {...props}
    actions={detached || props.widget?.preview || background ? null : actions} detached={detached}
    intensity={props.widget || background ? 1 : prefs.intensity} />;
}

function EffectHost({ profile, widget, mode, overlay, chatId, intensity, detached, actions, display, wallpaperScope, wallpaperPreview }: Props & {
  display?: ScreenDisplay;
  intensity: number; detached: boolean; actions: React.ContextType<typeof NativeEffectActions>;
}) {
  const { t } = useTranslation();
  const desktop = useContext(DesktopContext);
  const [prepared, setPrepared] = useState<Prepared>();
  // Unmount the previous frames when a preset or a live draft changes.
  const program = prepared?.profile === profile ? prepared.program : undefined;
  const runtime = program && prepared?.runtime;
  const site = program ? effectSite(runtime || widget || program) : undefined;
  const src = useSyncExternalStore(site?.subscribe ?? idle, () => site?.snapshot());
  const key = wallpaperScope ?? actions;
  const access = key && program?.sessions.get(key);
  const owner = overlay === 'WindowOverlay' && !detached ? access : undefined;
  const dedicated = overlay === 'WindowOverlay' && !wallpaperPreview && !actions?.inspection &&
    (!!wallpaperScope || !!program?.wallpaper?.only);
  const wallpaperView = !!display && overlay === 'DesktopWallpaper';
  const selectedController = () => dedicated && desktop?.wallpaperSources().some(source => source.client === runtime && source.selected);
  const painting = useSyncExternalStore(dedicated && desktop ? desktop.subscribe : idle, () => {
    if (!dedicated) return true;
    if (!program?.wallpaper?.controller || !desktop) return false;
    // A running theme may still offer tools while another background is selected.
    return !wallpaperScope || !!selectedController() && desktop.wallpaperVisible();
  });
  // Mixed themes/widgets must keep their controller and all non-wallpaper layers running.
  const paused = useSyncExternalStore((wallpaperView || dedicated) && desktop ? desktop.subscribe : idle,
    () => !!desktop?.wallpaperPaused() && (wallpaperView || !!selectedController()));
  const permitted = useSyncExternalStore(owner ? subscribePermissions : idle, () => !wallpaperScope || !!owner?.allowed('desktop'));
  const running = painting && (!!display || permitted);
  const surface = useMemo(() => ++nextSurface, [chatId]);
  const permission = useSyncExternalStore(owner ? subscribePermissions : idle, () => owner?.prompt(surface));
  useLayoutEffect(() => owner?.mount(surface), [owner, surface]);
  const marker = useRef<HTMLDivElement>(null);
  const channels = useRef(new Map<HTMLIFrameElement, Channel>());
  const [playback, setPlayback] = useState<{ frame: HTMLIFrameElement; port: MessagePort; ready: number }>();
  useLayoutEffect(() => {
    if (!paused || !running || !playback) return;
    const { frame, port, ready } = playback;
    if (channels.current.get(frame)?.port !== port) return;
    let release: (() => void) | undefined;
    function held({ data }: MessageEvent) {
      if (data?.wallpaperHeld && wallpaperView && !release) release = holdWallpaperFrame(frame);
    }
    port.addEventListener('message', held);
    // On cold start the component mounts before its first draw or worker reply.
    const delay = ready + 250 - performance.now();
    const pause = () => {
      runtime?.setWallpaperPaused(port, true);
      port.postMessage({ wallpaperPaused: true });
    };
    const timer = delay > 0 ? window.setTimeout(pause, delay) : undefined;
    if (!timer) pause();
    return () => {
      window.clearTimeout(timer);
      port.removeEventListener('message', held);
      release?.();
      runtime?.setWallpaperPaused(port, false);
      port.postMessage({ wallpaperPaused: false });
    };
  }, [paused, running, playback, wallpaperView, runtime]);
  const retarget = useRef<((next: number, id?: number) => void) | undefined>(undefined);
  const scene = useRef<Scene>({ surface, origin: { x: 0, y: 0 }, scrollTop: 0, cursor: null, anchors: [], width: 0, height: 0, visible: false,
    intensity, mode, palette: profile[mode], reducedMotion: false });
  function update(patch: Partial<Scene>) {
    Object.assign(scene.current, patch);
    if (!display && (patch.anchors || patch.visible !== undefined)) runtime?.update(scene.current, overlay);
    for (const { port, interaction, sdk } of channels.current.values()) {
      if (patch.visible !== undefined || patch.widgetVisible !== undefined) sdk?.refresh();
      if (patch.visible === false) interaction?.reset();
      port.postMessage(patch);
    }
  }
  function disconnect({ port, interaction, tools, sdk, objects, stopTargets, stopMetrics, stopWatch, stopClock }: Channel) {
    stopClock?.();
    stopWatch?.();
    stopMetrics?.();
    objects?.dispose();
    stopTargets?.();
    port.onmessage = null;
    interaction?.dispose();
    sdk?.dispose();
    tools?.dispose();
    runtime?.disconnect(port);
    port.close();
  }
  const inspection = wallpaperPreview ? window.themeInspection : actions?.inspection;
  function fail(message: string) {
    setPrepared({ profile });
    if (widget?.onFailure) return widget.onFailure(message);
    if (!widget && !wallpaperScope && !wallpaperPreview) setAppearancePreviewError(message, 'runtime');
    inspection?.failed(message);
    toast.error(message, { id: 'effect-' + profile.id });
  }
  useEffect(() => {
    let live = true;
    const ready = preparations.get(profile) ?? prepare(profile, widget?.request ?? inspection?.effect);
    preparations.set(profile, ready);
    ready.then(program => {
      if (!live || !marker.current) return;
      if ((wallpaperScope || wallpaperPreview) && !program.layers.includes('DesktopWallpaper')) {
        fail(t('desktopWallpaper.missingExport'));
        return;
      }
      const content = !overlay && program.layers.includes('ContentOverlay')
        ? marker.current.parentElement?.querySelector('[data-effect-content]') : null;
      if (wallpaperScope && !program.sessions.has(wallpaperScope)) {
        program.sessions.set(wallpaperScope, new ThemeAccess(permissionIdentity(wallpaperScope.scope, wallpaperPermissionId(profile), program.version)));
      } else if (actions && !program.sessions.has(actions)) {
        const identity = actions.inspection || widget?.preview || (!widget && getAppearancePreview()) ? undefined
          : permissionIdentity(actions.scope, profile.id, program.version);
        program.sessions.set(actions, new ThemeAccess(identity));
      }
      setPrepared({ profile, program, content,
        runtime: program.runtime ? effectRuntime(program.shared ? document : marker.current.ownerDocument,
          wallpaperPreview ? marker.current : wallpaperScope ?? widget ?? program) : undefined });
    }, error => {
      preparations.delete(profile);
      if (live) fail(error.diagnostics?.length ? formatAppearanceDiagnostic(error.diagnostics[0]) : error.message);
    });
    return () => { live = false; };
  }, [profile, overlay, actions, widget?.instanceId, wallpaperScope]);
  const layers = program?.layers.filter(layer => wallpaperPreview ? layer === 'WindowOverlay' && program.wallpaper?.controller || layer === 'DesktopWallpaper' : overlay
    ? layer === overlay || (widget?.preview && overlay === 'WindowOverlay' && layer === 'DesktopOverlay') :
    layer === 'Background' || layer === 'Foreground' || layer === 'ContentOverlay') ?? [];
  const observing = !!runtime || layers.length > 0;
  // Reserve destinations before the frames load.
  const controller = !program?.shared || !detached;
  useLayoutEffect(() => {
    if (!runtime || !widget || !controller || overlay !== 'WindowOverlay') return;
    // A visible desktop card keeps its own SDK resources active in the tray.
    // The Chatter scene stays hidden, including navigation and pointer handling.
    const syncVisibility = () => {
      const widgetVisible = runtime.widgetVisible;
      if (!!scene.current.widgetVisible !== widgetVisible) update({ widgetVisible });
    };
    return subscribeWidgetViews(widget.scope, widget.instanceId, port => {
      const key = ++nextSurface;
      const release = runtime.mount(key, ['Widget'], undefined, '', false);
      runtime.connect(port, key, 'Widget');
      port.onmessage = ({ data }) => {
        if (data?.ready) runtime.ready(port);
        else if (typeof data?.widgetVisible === 'boolean') {
          runtime.setWidgetVisible(port, data.widgetVisible);
          syncVisibility();
        }
        else if (data?.listen) runtime.listen(port, data.listen, data.enabled);
        else if (data?.emit) {
          const { id, name, json } = data.emit;
          runtime.emit(port, { id, name, json });
        }
      };
      return () => { port.onmessage = null; release(); syncVisibility(); port.close(); };
    });
  }, [runtime, controller, overlay, widget?.scope, widget?.instanceId]);
  useLayoutEffect(() => {
    if (!desktop || !runtime || !controller || overlay !== 'WindowOverlay' || !widget || widget.preview) return;
    // Bind only the host's own instance. A visible card has a position even
    // without permission to observe other windows or draw outside Chatter.
    const sync = () => {
      const widgetViewport = desktop.cardBounds(widget.instanceId);
      if (scene.current.widgetViewport !== widgetViewport) update({ widgetViewport });
    };
    sync();
    return desktop.subscribePlacement(sync);
  }, [desktop, runtime, controller, overlay, widget?.instanceId, widget?.preview]);
  useLayoutEffect(() => {
    if (!painting) return;
    const binding = runtime?.mount(surface, layers, chatId,
      detached ? marker.current?.ownerDocument.defaultView?.name : '', controller);
    retarget.current = binding?.retarget;
    return binding;
  }, [runtime, program, overlay, controller, painting]);
  useLayoutEffect(() => {
    if (scene.current.surface === surface) return;
    retarget.current?.(surface, chatId);
    for (const channel of channels.current.values()) channel.interaction?.reset();
    update({ surface, anchors: [], cursor: null, scrollTop: 0 });
  }, [surface, chatId]);
  useEffect(() => { update({ mode, palette: profile[mode], intensity }); }, [profile, mode, intensity]);
  useLayoutEffect(() => {
    if (!display || !marker.current) return;
    const win = marker.current.ownerDocument.defaultView!;
    const motion = win.matchMedia('(prefers-reduced-motion: reduce)');
    const area = overlay === 'DesktopWallpaper' ? display.rect : display.workArea;
    const box = marker.current.parentElement!;
    const resize = () => {
      const rect = box.getBoundingClientRect();
      const viewport = overlay === 'DesktopWallpaper' ? {
        x: Math.round(-rect.left), y: Math.round(-rect.top), width: win.innerWidth, height: win.innerHeight,
      } : undefined;
      update({ visible: true, viewport, width: box.clientWidth, height: box.clientHeight,
        reducedMotion: motion.matches, view: { id: display.id, x: area.x, y: area.y,
          scale: area.width / Math.max(1, box.clientWidth) } });
    };
    resize();
    win.addEventListener('resize', resize);
    motion.addEventListener('change', resize);
    return () => { win.removeEventListener('resize', resize); motion.removeEventListener('change', resize); };
  }, [display, program, overlay]);
  useLayoutEffect(() => {
    if (paused || !program || !marker.current || !(wallpaperPreview || overlay === 'DesktopWallpaper')) return;
    // The preview also hosts a hidden controller. Only the drawing frame sees motion.
    const send = (data: unknown) => {
      for (const [frame, { port }] of channels.current) {
        if (frame.dataset.effectLayer === 'DesktopWallpaper') port.postMessage(data);
      }
    };
    return subscribeEffectScene(marker.current.parentElement!, patch => {
      scene.current.cursor = patch.cursor ?? null;
      send(patch);
    }, event => send({ event }), 'DesktopWallpaper');
  }, [program, overlay, wallpaperPreview, paused]);
  useLayoutEffect(() => {
    if (!observing || !marker.current || wallpaperScope || !painting) return;
    if (wallpaperPreview && runtime) {
      const box = marker.current.parentElement!;
      const resize = () => {
        const rect = { x: 0, y: 0, width: box.clientWidth, height: box.clientHeight };
        update({ ...rect, view: { id: 1, x: 0, y: 0, scale: 1 }, visible: true,
          reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches });
        runtime.setScreens({ desktop: true, token: '', tracking: false, windows: [], slots: {}, widgets: {},
          displays: [{ id: 1, rect, workArea: rect, scale: 1 }] }, false);
      };
      const observer = new ResizeObserver(resize);
      observer.observe(box);
      resize();
      return () => observer.disconnect();
    }
    const stop = display ? undefined : subscribeEffectScene(marker.current.parentElement!, update, event => {
      for (const { port } of channels.current.values()) port.postMessage({ event });
    }, overlay, runtime && !overlay ? messages => runtime.bindMessages(surface, messages) : undefined);
    return () => {
      stop?.();
      runtime?.remove(surface);
    };
  }, [program, overlay, observing, surface, wallpaperScope, painting]);
  useLayoutEffect(() => () => {
    if (wallpaperView || dedicated) setPlayback(undefined);
    channels.current.forEach(disconnect);
    channels.current.clear();
  }, [program, overlay, permitted, painting, src]);
  // A new process reconnects to the existing surface and needs its latest geometry.
  useLayoutEffect(() => () => {
    Object.assign(scene.current, { visible: false, anchors: [], cursor: null });
  }, [program, overlay, permitted, painting]);
  function connect(frame: HTMLIFrameElement, layer: string) {
    if (!program || !site || !src || src !== site.snapshot() || !frame.isConnected) return;
    frame.removeAttribute('data-visiting-settings');
    const previous = channels.current.get(frame);
    if (previous) disconnect(previous);
    const { port1, port2 } = new MessageChannel();
    const channel: Channel = { port: port1, stopMetrics: observeEffect(port1) };
    channels.current.set(frame, channel);
    channel.stopWatch = site.watch(port1, () => {
      const reason = t(widget ? 'widgets.stopped' : 'appearance.failure.reason.unresponsive');
      inspection?.failed(reason);
      toast.error(profile.name + ' · ' + reason, {
        duration: Infinity, action: { label: t('common.tryAgain'), onClick: site.retry },
      });
    });
    if (display && desktop && layer !== 'DesktopWallpaper') channel.interaction = effectInteraction(frame, scene.current, port1, desktop.input);
    const isController = !!runtime && layer === 'WindowOverlay';
    const tools = isController && !!actions;
    const sdkActions = isController && (widget?.preview ? widget.previewSdk : access && actions);
    let targets;
    if (tools) {
      if (desktop && program.shared && !actions.inspection && (widget || !getAppearancePreview()))
        channel.objects = desktop.objects.connect(port1, surface, widget?.projectId
          ? { projectId: widget.projectId, instanceId: widget.instanceId, name: profile.name } : undefined);
      let state = actions.current();
      targets = effectTargets(state);
      channel.stopTargets = actions.subscribe(() => {
        const next = actions.current();
        if (state.settings !== next.settings || state.tools !== next.tools || state.labels !== next.labels)
          port1.postMessage({ targets: effectTargets(next) });
        state = next;
      });
    }
    if (wallpaperView || dedicated) channel.stopClock = connectWallpaperClock(port1);
    port1.onmessage = ({ data }) => {
      if (data?.wallpaperRequest) return requestWallpaperFrame(port1);
      if (data?.alive !== undefined) return site.alive(port1, data.alive);
      if (data?.metrics) return recordEffect(port1, profile.name + ' · ' + layer + (display ? ' #' + display.id : ''), data.metrics);
      if (data?.sdk && sdkActions) {
        channel.sdk ??= connectEffectSdk(port1, sdkActions, widget ? 'widget:' + widget.instanceId : profile.id, scene.current, access, runtime);
        return channel.sdk.receive(data.sdk, data.value);
      }
      if (typeof data === 'string') fail('effects.tsx · ' + data.slice(0, 500));
      else if (data?.ready) {
        if (wallpaperView || dedicated) setPlayback({ frame, port: port1, ready: performance.now() });
        if (layer === 'SettingsOverlay') frame.dataset.ready = '';
        runtime?.ready(port1);
        inspection?.ready(layer);
        if (widget?.preview) widget.onReady?.(layer, program.layers);
      } else if (isController && typeof data?.visitingSettings === 'boolean') {
        frame.toggleAttribute('data-visiting-settings', data.visitingSettings);
      } else if (data?.worldObject) channel.objects?.update(data.worldObject);
      else if (isController && data?.externalControls !== undefined && !widget?.preview && !inspection && !wallpaperScope && !wallpaperPreview)
        runtime?.externalControls(port1, data.externalControls);
      else if (data?.attachWindow) runtime?.attachWindow(port1, data.attachWindow, data.enabled === true);
      else if (data?.listen) runtime?.listen(port1, data.listen, data.enabled);
      else if (data?.transform) runtime?.transform(port1, data.transform);
      else if (data?.emit) runtime?.emit(port1, data.emit);
      else if (data?.card !== undefined && widget) runtime?.updateCard(port1, data.card);
      else if (data?.snapshot !== undefined) runtime?.publish(port1, data.snapshot);
      else if (data?.zone && layer !== 'DesktopWallpaper' && !wallpaperScope && !wallpaperPreview) {
        channel.interaction ??= effectInteraction(frame, scene.current, port1, undefined, desktop?.input);
        channel.interaction.update(data.zone);
      } else if (data?.navigate && actions && channel.interaction?.consumeClick()) {
        const action = effectNavigation(data.navigate);
        if (action && actions.inspection) actions.handle(action);
        else if (action && access) void access.request('navigate').then(allowed => {
          if (allowed && channels.current.get(frame) === channel && scene.current.visible) actions.handle(action);
        });
      } else if (sdkActions && data?.channelMessage) {
        if (!tools || actions.inspection) {
          const { type, id } = data.channelMessage;
          if (type === 'list' || type === 'emit') port1.postMessage({ sdk: 'channel',
            value: { type: 'reply', id, result: [], error: type === 'emit' ? 'channel_unavailable' : undefined } });
          return;
        }
        channel.tools ??= connectEffectTools(port1, actions.scope, runtime.controllerToken, widget?.instanceId, channel.objects?.setPeer);
        channel.tools.channel(data.channelMessage);
      } else if (tools && data?.registration) {
        if (actions.inspection) return actions.inspection.register(data.registration);
        channel.tools ??= connectEffectTools(port1, actions.scope, runtime.controllerToken, widget?.instanceId, channel.objects?.setPeer);
        channel.tools.register(data.registration);
      } else if (data?.toolResult) channel.tools?.complete(data.toolResult);
    };
    const { code, css, libraries, images } = program;
    frame.contentWindow?.postMessage({ layer, controller, wallpaper: wallpaperView || dedicated,
      instanceId: isController ? widget?.instanceId : undefined,
      controllerCard: isController && !!widget && !!(profile as import('../../main/widget-effects').WidgetProfile).definedWidget?.isolated,
      controllerOnly: !!(wallpaperScope || wallpaperPreview) && isController,
      preview: widget?.preview, runtime: !!runtime, tools: !!sdkActions, targets, code, css, libraries, images, initial: scene.current }, '*', [port2]);
    runtime?.connect(port1, surface, layer);
  }
  const promptKey = permission && {
    desktop: 'effectDesktop', windows: 'effectWindows', navigate: 'effectNavigation', service: 'effectTools',
  }[permission.kind];
  return <>
    {desktop && runtime && program?.shared && owner && (wallpaperScope || actions && !actions.inspection) &&
      <EffectDisplays id={profile.id} name={profile.name} standalone={!!wallpaperScope} widget={!!widget}
        access={owner} runtime={runtime} desktop={!!program.desktop} layers={program.layers}>
        {(screen, layer) => <EffectHost profile={profile} widget={widget} wallpaperScope={wallpaperScope} mode={mode} intensity={intensity} actions={null}
          overlay={layer} detached display={screen} />}
      </EffectDisplays>}
    {owner && permission && createPortal(<ConfirmDialog key={permission.kind} open
      title={t(wallpaperScope ? 'desktopWallpaper.accessTitle' : 'appearance.' + promptKey + 'Title')}
      text={wallpaperScope ? t('desktopWallpaper.accessText', { name: profile.name }) : t('appearance.' + promptKey + 'Text', {
        name: t(widget ? 'themePermissions.widget' : 'themePermissions.theme', { name: profile.name }),
      })}
      confirmLabel={t('appearance.effectToolsAllow')} confirmTone="primary"
      confirmFirst={!!owner.identity}
      alternative={owner.identity ? {
        label: t('chat.confirm.alwaysAllow'), onClick: () => {
          if (!owner.identity || owner.prompt() !== permission) return;
          try { setPermission(owner.identity, permission.kind, true); }
          catch { toast.error(t('settings.toasts.saveSettingFailed')); }
        },
      } : undefined}
      onCancel={() => owner.decide(permission.kind, false)} onConfirm={() => owner.decide(permission.kind, true)}
    />, document.body)}
    <div ref={marker} hidden data-decoration-wallpaper={observing ? '' : undefined} />
    {running && src && layers.map(layer => {
      const element = (
        <iframe key={src + layer} className={s.layer} data-effect-layer={layer} data-widget-effect={widget?.instanceId} aria-hidden="true" inert tabIndex={-1}
          // A display:none iframe cannot drive SharedRuntime's requestAnimationFrame.
          style={(wallpaperScope || wallpaperPreview) && layer === 'WindowOverlay' ? { width: 1, height: 1, opacity: 0 } : display || wallpaperPreview ? { position: 'absolute', inset: 0, width: '100%', height: '100%', border: 0,
            background: 'transparent', pointerEvents: 'none' } : undefined}
          name={detached ? 'chatter-detached-effect' : undefined}
          sandbox="allow-scripts" referrerPolicy="no-referrer" src={src}
          onLoad={event => connect(event.currentTarget, layer)} />
      );
      if (layer !== 'ContentOverlay') return element;
      return prepared?.content ? createPortal(element, prepared.content, layer) : null;
    })}
  </>;
}
