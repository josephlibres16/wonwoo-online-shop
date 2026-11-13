import { useEffect, useState } from 'react';

export interface AsyncState<T> {
  data: T | undefined;
  error: Error | undefined;
  /** True while the request for the current `key` has not finished (also when the key just changed). */
  loading: boolean;
  reload: () => void;
}

/**
 * Runs `load` whenever `key` changes (put every input of the request into the key) and returns the
 * latest result. A response for an older key is ignored, so fast typing or clicking never shows stale data.
 */
export function useAsync<T>(load: () => Promise<T>, key: string): AsyncState<T> {
  const [result, setResult] = useState<{ key: string; data?: T; error?: Error }>({ key: '' });
  const [tick, setTick] = useState(0);
  const requestKey = `${key}#${tick}`;

  useEffect(() => {
    let cancelled = false;
    load().then(
      (data) => {
        if (!cancelled) setResult({ key: requestKey, data });
      },
      (error: unknown) => {
        if (!cancelled)
          setResult({
            key: requestKey,
            error: error instanceof Error ? error : new Error(String(error)),
          });
      },
    );
    return () => {
      cancelled = true;
    };
    // `load` is a closure over the same inputs that make up `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey]);

  const current = result.key === requestKey ? result : undefined;
  return {
    data: current?.data,
    error: current?.error,
    loading: current === undefined,
    reload: () => setTick((t) => t + 1),
  };
}
