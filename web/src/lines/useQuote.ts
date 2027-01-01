import { useEffect, useState } from 'react';
import { type LineQuote, quoteTrip, type TripWish } from './api';

/** Several quick clicks are one question. */
const waits = 150;

/** What the server says about a trip. The last answer stays until the next one is there. Without a wish, nobody asks. */
export function useQuote<T extends LineQuote = LineQuote>(carrier: number, wish: TripWish | null, trigger: unknown) {
  const [state, setState] = useState<{ quote: T | null; about: string; error: string | null }>({ quote: null, about: '', error: null });
  const about = JSON.stringify([carrier, wish]);
  useEffect(() => {
    if (!wish) return;
    let isOver = false;
    const timer = setTimeout(() => {
      quoteTrip(carrier, wish).then(
        (quote) => { if (!isOver) setState({ quote: quote as T, about, error: null }); },
        (e) => { if (!isOver) setState((old) => ({ ...old, about, error: e instanceof Error ? e.message : String(e) })); },
      );
    }, waits);
    return () => { isOver = true; clearTimeout(timer); };
  }, [about, trigger]);
  return { quote: state.quote, error: state.error, isBusy: state.about !== about };
}
