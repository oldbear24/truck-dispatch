import { useEffect, useState } from 'react';
import { type LineQuote, type LineWork, quoteTrip, quoteWork, type TripWish } from './api';

/** Several quick clicks are one question. */
const waits = 150;

/** What the server says about a wish. The last answer stays until the next one is there. Without a wish, nobody asks. Another number of tries asks again. */
function useAnswer<W, Q>(ask: (carrier: number, wish: W) => Promise<Q>, carrier: number, wish: W | null, trigger: unknown, tries: number) {
  const [state, setState] = useState<{ quote: Q | null; about: string; error: string | null }>({ quote: null, about: '', error: null });
  const about = JSON.stringify([carrier, wish]);
  useEffect(() => {
    if (!wish) return;
    let isOver = false;
    const timer = setTimeout(() => {
      ask(carrier, wish).then(
        (quote) => { if (!isOver) setState({ quote, about, error: null }); },
        (e) => { if (!isOver) setState((old) => ({ ...old, about, error: e instanceof Error ? e.message : String(e) })); },
      );
    }, waits);
    return () => { isOver = true; clearTimeout(timer); };
  }, [about, trigger, tries]);
  return { quote: state.quote, error: state.error, isBusy: state.about !== about };
}

export const useQuote = <T extends LineQuote = LineQuote>(carrier: number, wish: TripWish | null, trigger: unknown, tries = 0) => useAnswer(quoteTrip as (carrier: number, wish: TripWish) => Promise<T>, carrier, wish, trigger, tries);
/** The same for work on a carrier. */
export const useWorkQuote = (carrier: number, work: LineWork | null, trigger: unknown) => useAnswer(quoteWork, carrier, work, trigger, 0);
