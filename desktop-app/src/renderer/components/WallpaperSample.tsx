import type { AppearanceProfile } from '../lib/appearance-schema';
import { useLayoutEffect, useRef } from 'react';
import { getResolvedTheme } from '../lib/theme';
import { NativeEffectLayer } from './NativeEffectLayer';
import s from './WallpaperPanel.module.scss';

export function WallpaperSample({ profile, inspection }: { profile: AppearanceProfile; inspection?: boolean }) {
  const { type, image, position } = profile.background;
  const sample = useRef<HTMLDivElement>(null);
  const ready = () => { if (inspection) window.themeInspection.ready(); };
  const failed = () => { if (inspection) window.themeInspection.failed('appearance_asset_unavailable'); };
  useLayoutEffect(() => {
    if (profile.effectSource) ready();
    const node = sample.current;
    if (node?.closest('[data-wallpaper-panel]')) node.parentElement?.scrollIntoView({ block: 'nearest' });
  }, [profile]);
  return <div ref={sample} className={s.sample} style={inspection ? { width: '100vw', height: '100vh', margin: 0, borderRadius: 0 } : undefined}>
    {profile.effectSource
      ? <NativeEffectLayer wallpaperPreview profile={profile} mode={getResolvedTheme()} overlay="WindowOverlay" />
      : type === 'video' ? <video onLoadedData={ready} onError={failed} src={image} style={{ objectPosition: position }} autoPlay playsInline loop muted disablePictureInPicture />
      : <img onLoad={ready} onError={failed} alt="" src={image} style={{ objectPosition: position }} />}
  </div>;
}
