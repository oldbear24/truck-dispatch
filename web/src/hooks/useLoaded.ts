import { useCallback, useEffect, useRef, useState } from 'react';
import { Refused } from '../api';

const refreshEvery = 60_000;

/**
 * Loads something now, once a minute while the page is visible, and whenever
 * the trigger changes. After a failure the last answer stays, next to the error.
 * An answer that is final is not loaded again.
 */
export function useLoaded<T>(load: () => Promise<T>, trigger?: unknown, isFinal = false) {
  const [state, setState] = useState<{ data: T | null; error: Error | null }>({ data: null, error: null });
  const [attempt, setAttempt] = useState(0);
  const latest = useRef(load);
  latest.current = load;

  useEffect(() => {
    let current = true;
    let timer: number | undefined;
    const run = async () => {
      try {
        const data = await latest.current();
        if (current) setState({ data, error: null });
        if (isFinal) return;
      } catch (e) {
        if (!current) return;
        const error = e instanceof Error ? e : new Error(String(e));
        setState((old) => ({ data: old.data, error }));
        if (error instanceof Refused) return; // stays refused
      }
      if (current) timer = window.setTimeout(again, refreshEvery);
    };
    const again = () => {
      if (document.hidden) document.addEventListener('visibilitychange', run, { once: true });
      else run();
    };
    run();
    return () => {
      current = false;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', run);
    };
  }, [trigger, attempt, isFinal]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...state, reload };
}
