import { useCallback, useLayoutEffect, useState } from 'react';
import { useComputeWorker } from './compute-worker';

// Discrete jobs only. Streaming data goes through useComputeWorker without React updates.
export function useWorkerTask<I, O>(compute: (input: I) => O | Promise<O>) {
  const empty = { busy: false, value: null as O | null, error: null as string | null };
  const [state, set] = useState(empty);
  const submit = useComputeWorker<I, O>(compute,
    value => set({ busy: false, value, error: null }),
    error => set(prev => ({ ...prev, busy: false, error: error.message })));
  const source = Function.prototype.toString.call(compute);
  useLayoutEffect(() => { set(prev => prev.busy || prev.error || prev.value !== null ? empty : prev); }, [source]);
  const run = useCallback((input: I) => {
    if (!submit(input)) return false;
    set(prev => ({ ...prev, error: null, busy: true }));
    return true;
  }, [submit]);
  return { ...state, run };
}
