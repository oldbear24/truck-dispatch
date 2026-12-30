import { useEffect, useRef } from 'react';
import type { Failure } from '../decision';

/** Somebody was quicker, or the price is another one by now. The new list shows it. */
export function useRefused(failure: Failure | null, onRefused: () => void): void {
  const isRefused = failure !== null && !failure.isUnclear;
  const latest = useRef(onRefused);
  latest.current = onRefused;
  useEffect(() => { if (isRefused) latest.current(); }, [isRefused]);
}
