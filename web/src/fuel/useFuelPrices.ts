import { useEffect, useState } from 'react';
import { type FuelPrices, getFuelPrices } from '../api';

const tryAgain = 60_000;
/** An admin can change the prices on any day, and nobody tells the page. */
const lookAgain = 10 * 60_000;

/**
 * The prices of today. They are loaded again after midnight of the game, and only rarely in between, because there are thousands.
 * @param isKnown False with a server from before fuel. Then nobody asks it.
 */
export function useFuelPrices(isKnown: boolean, now: number): FuelPrices | null {
  const [prices, setPrices] = useState<FuelPrices | null>(null);
  const isDue = isKnown && (prices === null || now > prices.until + 1000);
  useEffect(() => {
    if (!isKnown) return;
    let isGone = false;
    // Old prices stay until there are new ones. The page does without them, so a failure is nothing to talk about.
    const load = () => getFuelPrices().then((p) => { if (!isGone) setPrices(p); }, () => {});
    if (isDue) load();
    const timer = setInterval(() => { if (!document.hidden) load(); }, isDue ? tryAgain : lookAgain);
    return () => {
      isGone = true;
      clearInterval(timer);
    };
  }, [isKnown, isDue]);
  return prices;
}
