import { useCallback, useEffect, useRef, useState } from 'react';
import { type Cb, getCb, type SayId, sayOnCb } from './api';
import { answerFor, pauseUntil } from './lines';

interface Options {
  vehicle: number;
  /** Somebody listens. Otherwise nobody asks. */
  isOn: boolean;
  /** The number of the live connection. It changes when another player has said something near by. */
  news: number;
  now: () => number;
}

/** After a failure, in milliseconds. */
const again = 30_000;

/** What is said near a vehicle. It asks when the server has told it to, at once after something new, and not while the page is hidden. */
export function useCb({ vehicle, isOn, news, now }: Options) {
  const [state, setState] = useState<{ vehicle: number; cb: Cb } | null>(null);
  const asked = useRef(0);
  const shown = useRef(0);
  /** An answer can come later than the one to a newer question. Then it is old. */
  const take = useCallback((mine: number, of: number, cb: Cb) => {
    if (mine < shown.current) return;
    shown.current = mine;
    setState({ vehicle: of, cb });
  }, []);

  useEffect(() => {
    if (!isOn) return;
    let isOver = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      if (document.hidden) { document.addEventListener('visibilitychange', ask, { once: true }); return; }
      const mine = ++asked.current;
      let pause: number | null = again;
      try {
        const cb = await getCb(vehicle);
        if (isOver) return;
        take(mine, vehicle, cb);
        pause = pauseUntil(cb.nextAt, now());
      } catch { /* nobody needs to know that a radio is silent. It tries again */ }
      if (!isOver && pause !== null) timer = setTimeout(ask, pause);
    };
    void ask();
    return () => { isOver = true; clearTimeout(timer); document.removeEventListener('visibilitychange', ask); };
  }, [vehicle, isOn, news, now, take]);

  const say = useCallback(async (id: SayId, key: string) => {
    const mine = ++asked.current;
    const cb = await sayOnCb(vehicle, id, key);
    take(mine, vehicle, cb);
    return cb;
  }, [vehicle, take]);
  return { cb: isOn ? answerFor(state, vehicle) : null, say };
}
