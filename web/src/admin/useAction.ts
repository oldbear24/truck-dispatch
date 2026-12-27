import { useCallback, useRef, useState } from 'react';
import { newKey } from '../api';
import { type Failure, failureOf } from './failure';

/**
 * Sends a form. While it is on its way, more clicks do nothing. The key stays
 * until the form has worked, so the server recognises a request whose answer
 * got lost, and does not do the same again.
 */
export function useAction() {
  const key = useRef<string>(undefined);
  const isRunning = useRef(false);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<Failure | null>(null);
  const run = useCallback(async (action: (key: string) => Promise<void>): Promise<boolean> => {
    if (isRunning.current) return false;
    isRunning.current = true;
    setIsBusy(true);
    setError(null);
    try {
      await action((key.current ??= newKey()));
      key.current = undefined;
      return true;
    } catch (e) {
      setError(failureOf(e instanceof Error ? e.message : String(e)));
      return false;
    } finally {
      isRunning.current = false;
      setIsBusy(false);
    }
  }, []);
  return { run, isBusy, error };
}
