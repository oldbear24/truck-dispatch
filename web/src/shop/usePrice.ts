import { useEffect, useState } from 'react';
import { type Dress, getDressPrice } from '../api';

const wait = 250;

/** What the server wants for a new look. Null until it has answered for exactly this one. */
export function usePrice(vehicleId: number, dress: Dress | null) {
  const key = dress && JSON.stringify(dress);
  const [answer, setAnswer] = useState<{ key: string; price: number | null; error: Error | null } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!key) return;
    let isGone = false;
    // Not for each letter of a name, and not for each shade of a colour
    const timer = setTimeout(() => {
      getDressPrice(vehicleId, JSON.parse(key) as Dress).then(
        ({ price }) => { if (!isGone) setAnswer({ key, price, error: null }); },
        (e) => { if (!isGone) setAnswer({ key, price: null, error: e instanceof Error ? e : new Error(String(e)) }); },
      );
    }, wait);
    return () => {
      isGone = true;
      clearTimeout(timer);
    };
  }, [vehicleId, key, attempt]);
  const isCurrent = answer !== null && answer.key === key;
  return { price: isCurrent ? answer.price : null, error: isCurrent ? answer.error : null, retry: () => setAttempt((n) => n + 1) };
}
