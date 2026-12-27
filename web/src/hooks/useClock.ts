import { useCallback, useEffect, useRef, useState } from 'react';

/** The server's time, because the clock of the browser can be wrong. The tick is the same, once a second. */
export function useClock(start: number) {
  const offset = useRef(start - Date.now());
  const now = useCallback(() => Date.now() + offset.current, []);
  const set = useCallback((t: number) => { offset.current = t - Date.now(); }, []);
  const [tick, setTick] = useState(now);
  useEffect(() => {
    const timer = setInterval(() => setTick(now()), 1000);
    return () => clearInterval(timer);
  }, [now]);
  return { now, tick, set };
}
