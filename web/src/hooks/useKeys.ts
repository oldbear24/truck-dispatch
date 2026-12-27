import { useEffect, useRef } from 'react';

/** Listens to keys on the whole page, after everything else had its turn. */
export function useKeys(onKey: (e: KeyboardEvent) => void): void {
  const latest = useRef(onKey);
  latest.current = onKey;
  useEffect(() => {
    const listen = (e: KeyboardEvent) => { if (!e.defaultPrevented) latest.current(e); };
    addEventListener('keydown', listen);
    return () => removeEventListener('keydown', listen);
  }, []);
}
