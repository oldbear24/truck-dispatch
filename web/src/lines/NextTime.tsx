import { clock } from '../format';
import type { LineQuote } from './api';

/** If there is no place among the others for this departure, the next one that has a place. */
export function NextTime({ quote, onChoose }: { quote: LineQuote | null; onChoose: (at: number) => void }) {
  const at = quote?.nextAt;
  if (!at) return null;
  return <button type="button" className="plain" onClick={() => onChoose(at)}>Leave at {clock(at)}</button>;
}
