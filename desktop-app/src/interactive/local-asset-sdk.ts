import { useEffect, useRef, useState } from 'react';

export type LocalAsset = { name: string; size: number; url: string };
export type LocalAssetKind = 'glb' | 'image' | 'hdr';

export function useLocalAsset(key: string) {
  const [files, setFiles] = useState<Record<string, LocalAsset> | null>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(false);
  useEffect(() => {
    const bridge = (window as any).chatter;
    if (!bridge?.subscribeLocalAssets) { setFiles(null); return; }
    return bridge.subscribeLocalAssets(setFiles);
  }, []);
  const change = async (operation: LocalAssetKind | 'remove') => {
    if (!files || pending.current) return false;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      return await (window as any).chatter.changeLocalAsset(key, operation) as boolean;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'asset_failed');
      return false;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  return {
    file: files && Object.hasOwn(files, key) ? files[key] : null,
    ready: files !== undefined, available: !!files, busy, error,
    choose: (kind: LocalAssetKind) => change(kind),
    remove: () => change('remove'),
  };
}
