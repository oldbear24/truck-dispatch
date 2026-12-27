import { useCallback, useEffect, useState } from 'react';
import { type Away, here, putAway } from './away';

const every = 60_000;

/** Tells the server that the player is here, while the game is in front of them, and returns the summary of the last longer absence. */
export function useAway() {
  const [away, setAway] = useState<Away | null>(null);
  useEffect(() => {
    let current = true;
    const look = () => {
      // The moment of leaving counts too, or the last minute would be told as news.
      if (document.hidden) navigator.sendBeacon?.('/api/here');
      else here().then((a) => { if (current) setAway(a); }, () => {}); // the game says itself that the connection is lost
    };
    if (!document.hidden) look();
    const timer = setInterval(() => { if (!document.hidden) look(); }, every);
    document.addEventListener('visibilitychange', look);
    return () => {
      current = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', look);
    };
  }, []);
  const onDone = useCallback((a: Away) => {
    setAway(null);
    putAway(a.until).catch(() => {}); // then it comes back in a minute
  }, []);
  return { away, onDone };
}

export type Absence = ReturnType<typeof useAway>;
