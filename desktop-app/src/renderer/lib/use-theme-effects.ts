import { useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { ThemeAudioController } from './theme-audio';
import {
  readThemeEffectsPreferences,
  subscribeThemeEffects,
  setThemeEffectsPreferences,
} from './theme-effects-preferences';
import type { AppearanceShellAction } from '../../main/appearance-shell-types';
const EMPTY: Record<string, string> = {};

async function loadThemeAudioAsset(url: string) {
  const result = await window.electronAPI.localAppearance({ action: 'asset', url });
  return result.data;
}

async function loadWidgetAudioAsset(url: string) {
  const response = await fetch(url, { credentials: 'omit', redirect: 'error' });
  if (!response.ok) throw new Error('theme_audio_asset_unavailable');
  return response.arrayBuffer();
}

export function useThemeEffectsBridge(
  owner: string | undefined,
  assets: Record<string, string> | undefined,
  speech: boolean,
  loadAsset: (url: string) => Promise<ArrayBuffer> = loadThemeAudioAsset,
) {
  const preferences = useSyncExternalStore(subscribeThemeEffects, readThemeEffectsPreferences),
    [visible, setVisible] = useState(false);
  const controller = useMemo(() => new ThemeAudioController(loadAsset), [loadAsset]);
  const audio = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  useLayoutEffect(() => {
    controller.configure(owner ?? '', assets ?? EMPTY);
  }, [controller, owner, assets]);
  useEffect(() => {
    controller.setVisible(visible);
  }, [controller, visible]);
  useEffect(() => {
    controller.refresh();
  }, [controller, preferences]);
  useEffect(() => {
    controller.setSpeech(speech);
  }, [controller, speech]);
  useEffect(() => () => controller.dispose(), [controller]);
  return {
    preferences,
    audio,
    setVisible,
    handle: (action: AppearanceShellAction) => {
      if (action.type === 'themeAudio') {
        controller.handle(action);
        return true;
      }
      if (action.type === 'themePreferences') {
        setThemeEffectsPreferences(action.patch);
        return true;
      }
      return false;
    },
  };
}

export function useWidgetEffectsBridge(
  owner: string | undefined,
  assetBase: string | undefined,
  assets: Record<string, string> | undefined,
  speech: boolean,
) {
  const assetUrls = useMemo(() => assetBase && assets && Object.fromEntries(
    Object.keys(assets).map(name => [name, new URL('/_asset/' + name, assetBase).href]),
  ), [assetBase, assets]);
  return useThemeEffectsBridge(owner, assetUrls || undefined, speech, loadWidgetAudioAsset);
}
