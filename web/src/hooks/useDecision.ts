import { useCallback, useEffect, useRef, useState } from 'react';
import { type Failure, failureOf, Keys } from '../decision';

const keys = new Keys();
/** For the moment when the player signs out. */
export const forgetDecisions = () => keys.clear();

/**
 * Sends decisions that cost something or cannot be undone. While one is on its way, more clicks do nothing. A second try after
 * a failure has the same key, see Keys. The answer is undefined if it did not work.
 */
export function useDecision(about: string) {
  const isRunning = useRef(false);
  const [isBusy, setIsBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const run = useCallback(async <T,>(decision: unknown, action: (key: string) => Promise<T>): Promise<T | undefined> => {
    if (isRunning.current) return undefined;
    isRunning.current = true;
    setIsBusy(true);
    setFailure(null);
    try {
      const answer = await action(keys.keyFor(about, decision));
      keys.done(about);
      return answer;
    } catch (e) {
      setFailure(failureOf(e));
      return undefined;
    } finally {
      isRunning.current = false;
      setIsBusy(false);
    }
  }, [about]);
  const clear = useCallback(() => setFailure(null), []);
  useEffect(() => clear, [about, clear]);
  return { run, isBusy, failure, clear };
}
