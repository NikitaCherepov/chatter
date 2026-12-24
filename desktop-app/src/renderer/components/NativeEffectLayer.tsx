import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import type { AppearanceProfile } from '../lib/appearance-schema';
import { localAppearance } from '../lib/appearance-service';
import { readThemeEffectsPreferences, subscribeThemeEffects } from '../lib/theme-effects-preferences';
import { observeEffectScene, type Scene, type EffectOverlay } from '../lib/native-effect-scene';
import { setAppearancePreviewError } from '../lib/appearance-runtime';
import { formatAppearanceDiagnostic } from '../lib/appearance-validation';
import s from './VideoWallpaper.module.scss';

type Props = { profile: AppearanceProfile; mode: 'light' | 'dark'; overlay?: EffectOverlay };
type Program = { code: string; libraries: string[]; layers: string[]; images: Record<string, Blob> };
// Share the compilation and blobs, never the running code or chat geometry.
const preparations = new WeakMap<AppearanceProfile, Promise<Program>>();
async function prepare(profile: AppearanceProfile): Promise<Program> {
  const result = await localAppearance('compile-effect', { source: profile.effectSource });
  const images: Record<string, Blob> = {};
  for (const file of profile.effectAssets ?? []) {
    const url = profile.artwork?.[file];
    if (!url) throw new Error('effects.tsx · ' + file);
    const { data, mimeType } = await localAppearance('asset', { url });
    images[file] = new Blob([data], { type: mimeType });
  }
  return { ...result, images };
}
export function NativeEffectLayer(props: Props) {
  const prefs = useSyncExternalStore(subscribeThemeEffects, readThemeEffectsPreferences);
  if (!prefs.effectsEnabled || !prefs.intensity) return null;
  return <EffectHost {...props} intensity={prefs.intensity} />;
}

function EffectHost({ profile, mode, overlay, intensity }: Props & { intensity: number }) {
  const [prepared, setPrepared] = useState<{ profile: AppearanceProfile; program?: Program }>();
  // Unmount the previous frames when a preset or a live draft changes.
  const program = prepared?.profile === profile ? prepared.program : undefined;
  const marker = useRef<HTMLDivElement>(null);
  const channels = useRef(new Map<HTMLIFrameElement, MessagePort>());
  const scene = useRef<Scene>({ cursor: null, anchors: [], width: 0, height: 0, visible: false,
    intensity, mode, palette: profile[mode], reducedMotion: false });
  function update(patch: Partial<Scene>) {
    Object.assign(scene.current, patch);
    for (const port of channels.current.values()) port.postMessage(patch);
  }
  function fail(message: string) {
    setPrepared({ profile });
    setAppearancePreviewError(message, 'runtime');
    toast.error(message, { id: 'effect-' + profile.id });
  }
  useEffect(() => {
    let live = true;
    const ready = preparations.get(profile) ?? prepare(profile);
    preparations.set(profile, ready);
    ready.then(program => { if (live) setPrepared({ profile, program }); }, error => {
      preparations.delete(profile);
      if (live) fail(error.diagnostics?.length ? formatAppearanceDiagnostic(error.diagnostics[0]) : error.message);
    });
    return () => { live = false; };
  }, [profile]);
  useEffect(() => { update({ mode, palette: profile[mode], intensity }); }, [profile, mode, intensity]);
  useEffect(() => {
    if (!program || !marker.current) return;
    const stop = observeEffectScene(marker.current.parentElement!, update, event => {
      for (const port of channels.current.values()) port.postMessage({ event });
    }, overlay);
    return () => {
      stop();
      channels.current.forEach(port => port.close());
      channels.current.clear();
    };
  }, [program, overlay]);
  if (!program) return null;
  const layers = program.layers.filter(layer => overlay ? layer === overlay : layer === 'Background' || layer === 'Foreground');
  if (!layers.length) return null;
  return <>
    <div ref={marker} hidden data-decoration-wallpaper />
    {layers.map(layer => (
      <iframe key={layer} className={s.layer} data-effect-layer={layer} aria-hidden="true" inert tabIndex={-1}
        sandbox="allow-scripts" referrerPolicy="no-referrer" src="chatter-effect://layer/"
        onLoad={({ currentTarget: frame }) => {
          channels.current.get(frame)?.close();
          const { port1, port2 } = new MessageChannel();
          channels.current.set(frame, port1);
          port1.onmessage = ({ data }) => {
            if (typeof data === 'string') fail('effects.tsx · ' + data.slice(0, 500));
            else if (data?.ready && layer === 'SettingsOverlay') frame.dataset.ready = '';
          };
          frame.contentWindow?.postMessage({ layer, code: program.code, libraries: program.libraries, images: program.images, initial: scene.current }, '*', [port2]);
        }} />
    ))}
  </>;
}
