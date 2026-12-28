import { useCallback, useLayoutEffect, useRef } from 'react';
import { workerDone } from './effect-metrics';
import { deliverComputeResult } from './wallpaper-clock';

// The effect compiler has already stripped TypeScript. Only the function body
// travels to the worker, never the component's scope or its host connections.
function startWorker(source: string) {
  const url = URL.createObjectURL(new Blob([`
    'use strict';
    const compute = (${source});
    self.onmessageerror = () => self.postMessage({ error: 'Invalid worker input' });
    self.onmessage = async ({ data }) => {
      try {
        const start = performance.now();
        const value = await compute(data);
        const buffer = ArrayBuffer.isView(value) ? value.buffer : value;
        const transfer = buffer instanceof ArrayBuffer || buffer instanceof ImageBitmap ? [buffer] : [];
        self.postMessage({ value, duration: performance.now() - start }, transfer);
      } catch (error) {
        self.postMessage({ error: error instanceof Error ? error.message : String(error) });
      }
    };
  `], { type: 'text/javascript' }));
  try {
    return new Worker(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function useComputeWorker<Input, Output>(
  compute: (input: Input) => Output | Promise<Output>,
  onResult: (value: Output) => void,
  onError?: (error: Error) => void,
) {
  const callbacks = useRef({ onResult, onError });
  callbacks.current = { onResult, onError };
  const submit = useRef<((input: Input, transfer?: Transferable[]) => boolean) | null>(null);
  // Inline functions change identity on each render. Restart only for different code.
  const source = Function.prototype.toString.call(compute);
  useLayoutEffect(() => {
    let worker: Worker | undefined;
    let busy = false;
    function stop() {
      submit.current = null;
      worker?.terminate();
      worker = undefined;
    }
    function fail(error: Error) {
      stop();
      if (callbacks.current.onError) callbacks.current.onError(error);
      else reportError(error);
    }
    submit.current = (input, transfer = []) => {
      if (busy) return false;
      try {
        if (!worker) {
          worker = startWorker(source);
          worker.onerror = event => {
            event.preventDefault();
            if (worker) fail(new Error(event.message || 'Worker failed'));
          };
          worker.onmessageerror = () => { if (worker) fail(new Error('Invalid worker result')); };
          worker.onmessage = ({ data }) => deliverComputeResult(() => {
            if (!worker) return;
            if (typeof data.duration === 'number') workerDone(data.duration);
            busy = false;
            if ('error' in data) fail(new Error(data.error));
            else callbacks.current.onResult(data.value);
          });
        }
        busy = true;
        worker.postMessage(input, transfer);
        return true;
      } catch (error) {
        fail(error instanceof Error ? error : new Error(String(error)));
        return false;
      }
    };
    return stop;
  }, [source]);
  return useCallback((input: Input, transfer?: Transferable[]) => submit.current?.(input, transfer) ?? false, []);
}
