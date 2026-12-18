import { useCallback, useEffect, useRef, useState } from 'react';
import type { GenerationOptions } from './utility-ai';

export const isGenerationCanceled = (error: unknown) =>
  error instanceof Error && (error.name === 'AbortError' || error.message === 'survey_aborted');

/** A single owned request; closing/changing editors cancels it and rejects stale results. */
export function useUtilityGeneration(scope: string) {
  const active = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState({
    text: '',
    reasoning: '',
    status: '',
    running: false,
    stopped: false,
  });
  useEffect(() => {
    setProgress({ text: '', reasoning: '', status: '', running: false, stopped: false });
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [scope]);
  const stop = useCallback(() => active.current?.abort(), []);
  const run = useCallback(
    async <T>(fn: (options: GenerationOptions) => Promise<T>): Promise<T> => {
      active.current?.abort();
      const controller = new AbortController();
      active.current = controller;
      setProgress({ text: '', reasoning: '', status: '', running: true, stopped: false });
      try {
        const result = await fn({
          signal: controller.signal,
          onProgress: (event) => {
            if (active.current !== controller || controller.signal.aborted) return;
            setProgress((previous) => ({
              ...previous,
              [event.type]:
                event.type === 'status' ? event.text : previous[event.type] + event.text,
            }));
          },
        });
        controller.signal.throwIfAborted();
        return result;
      } finally {
        if (active.current === controller) {
          active.current = null;
          setProgress((previous) => ({
            ...previous,
            running: false,
            stopped: controller.signal.aborted,
          }));
        }
      }
    },
    [scope],
  );
  return { run, stop, ...progress };
}
