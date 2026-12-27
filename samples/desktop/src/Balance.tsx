import { useEffect, useRef, useState } from 'react';
import { isCalm } from './desk/motion';
import { money } from './game/format';

const takes = 900;

/** The balance. It counts to a new value, so that the change is seen. */
export function Balance({ cents }: { cents: number }) {
  const [shown, setShown] = useState(cents);
  const from = useRef(cents);
  useEffect(() => {
    const start = from.current;
    if (start === cents) return;
    if (isCalm() || document.hidden) {
      from.current = cents;
      setShown(cents);
      return;
    }
    const began = performance.now();
    let frame = requestAnimationFrame(function count(time) {
      const t = Math.min(1, Math.max(0, (time - began) / takes));
      from.current = start + (cents - start) * (1 - (1 - t) ** 3);
      setShown(from.current);
      if (t < 1) frame = requestAnimationFrame(count);
    });
    return () => cancelAnimationFrame(frame);
  }, [cents]);
  return <p className={`balance${cents < 0 ? ' is-bad' : ''}${shown !== cents ? ' is-counting' : ''}`}><span className="sr-only">Balance </span>{money(shown)}</p>;
}
