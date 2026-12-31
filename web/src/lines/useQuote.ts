import { useEffect, useState } from 'react';
import { type LineQuote, quoteTrip } from './api';

/** Several quick clicks are one question. */
const waits = 150;

/** What the server says about a trip with these loads. The last answer stays until the next one is there. */
export function useQuote(carrier: number, loads: readonly number[], departsAt: number | undefined, trigger: unknown) {
  const [state, setState] = useState<{ quote: LineQuote | null; about: string; error: string | null }>({ quote: null, about: '', error: null });
  const about = JSON.stringify([carrier, loads, departsAt, trigger]);
  useEffect(() => {
    if (departsAt === undefined) return;
    let isOver = false;
    const timer = setTimeout(() => {
      quoteTrip(carrier, loads, departsAt).then(
        (quote) => { if (!isOver) setState({ quote, about, error: null }); },
        (e) => { if (!isOver) setState((old) => ({ ...old, about, error: e instanceof Error ? e.message : String(e) })); },
      );
    }, waits);
    return () => { isOver = true; clearTimeout(timer); };
  }, [about]);
  return { quote: state.quote, error: state.error, isBusy: state.about !== about };
}
