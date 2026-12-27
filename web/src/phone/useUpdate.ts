import { useEffect, useState } from 'react';
import { filesOf, isOther } from './update';

/** This page, as it came from the server. Later, more styles can be added to it. */
const mine = typeof document === 'undefined' ? '' : filesOf(document.head.innerHTML);
const every = 30 * 60_000;

/** Whether the server has a new version of the game. It is asked after each lost connection, because an update restarts it, and now and then. */
export function useUpdate(isOnline: boolean): boolean {
  const [isNew, setIsNew] = useState(false);
  useEffect(() => {
    if (!isOnline || isNew || !mine) return;
    let current = true;
    let last = 0;
    const look = async () => {
      if (document.hidden || Date.now() - last < every) return;
      last = Date.now();
      try {
        const res = await fetch('/', { cache: 'no-cache' });
        if (!current || !res.ok || !isOther(mine, await res.text())) return;
        setIsNew(true);
        (await navigator.serviceWorker?.getRegistration())?.update(); // it can fetch the new files before the player reloads
      } catch { /* later again */ }
    };
    look();
    const timer = setInterval(look, 60_000);
    document.addEventListener('visibilitychange', look);
    return () => {
      current = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', look);
    };
  }, [isOnline, isNew]);
  return isNew;
}
