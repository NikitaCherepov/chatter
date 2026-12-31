import { useEffect } from 'react';

// Only the embedded panel has an outer Back button.
export function usePanelDirty(notify: ((dirty: boolean) => void) | undefined, dirty: boolean) {
  useEffect(() => { notify?.(dirty); }, [notify, dirty]);
  useEffect(() => () => notify?.(false), [notify]);
}
