import { useCallback, useEffect, useRef, useState } from 'react';
import { type Sample, advance, epoch, newSample, speed } from './sim';

const every = 500;
/** A hidden page runs its timers rarely. The sample then stands still instead of jumping. */
const longest = 1000;

/** Runs the example game. */
export function useSample() {
  const started = useRef({ game: epoch, at: Date.now() });
  const now = useCallback(() => started.current.game + Math.min(Date.now() - started.current.at, longest) * speed, []);
  const [sample, setSample] = useState<Sample>(() => newSample(epoch));
  const [tick, setTick] = useState(epoch);

  useEffect(() => {
    const timer = setInterval(() => {
      const t = now();
      started.current = { game: t, at: Date.now() };
      setTick(t);
      setSample((s) => advance(s, t));
    }, every);
    return () => clearInterval(timer);
  }, [now]);

  const change = useCallback((f: (s: Sample, now: number) => Sample) => setSample((s) => f(s, now())), [now]);
  return { sample, tick, now, change };
}
