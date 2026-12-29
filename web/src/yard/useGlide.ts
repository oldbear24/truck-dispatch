import { useLayoutEffect, useRef, useState } from 'react';
import { isCalm } from '../motion';
import { between, type Frame } from './framing';

const seconds = 0.7;
const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);

/** Moves the camera to a new frame when `place` changes. Every other change, such as another size of the window, is there at once. */
export function useGlide(goal: Frame | null, place: unknown, mayMove: boolean): Frame | null {
  const [way, setWay] = useState<{ from: Frame; share: number } | null>(null);
  const frame = goal && way ? between(way.from, goal, ease(way.share)) : goal;
  const last = useRef({ frame, place });
  useLayoutEffect(() => {
    const { frame: from, place: before } = last.current;
    if (before === place || !from || !mayMove || isCalm()) return setWay(null);
    let start = 0;
    let pending = requestAnimationFrame(function step(now) {
      start ||= now;
      const share = (now - start) / 1000 / seconds;
      setWay(share < 1 ? { from, share } : null);
      if (share < 1) pending = requestAnimationFrame(step);
    });
    setWay({ from, share: 0 });
    return () => cancelAnimationFrame(pending);
  }, [place]);
  useLayoutEffect(() => { last.current = { frame, place }; });
  return frame;
}
