import { useCallback, useEffect, useState } from 'react';
import { type CarQuote, quoteCar } from './api';
import { fromAddress } from './words';

/** The way to a place in the address, asked once. The server answers only some questions in a minute, so nothing is asked again by itself. */
export function useCarWay(to: string | undefined, from: string) {
  const [attempt, setAttempt] = useState(0);
  const [found, setFound] = useState<{ key: string; quote: CarQuote | null; error: Error | null } | null>(null);
  const key = to === undefined ? null : `${to} ${from} ${attempt}`;
  useEffect(() => {
    const goal = fromAddress(to);
    if (key === null || !goal) return;
    let isCurrent = true;
    quoteCar(goal[0], goal[1]).then((quote) => { if (isCurrent) setFound({ key, quote, error: null }); }, (e: unknown) => { if (isCurrent) setFound({ key, quote: null, error: e instanceof Error ? e : new Error(String(e)) }); });
    return () => { isCurrent = false; };
  }, [key]);
  const askAgain = useCallback(() => setAttempt((n) => n + 1), []);
  // An answer for another place says nothing.
  const now = found?.key === key ? found : null;
  return { quote: now?.quote ?? null, error: now?.error ?? null, askAgain };
}
