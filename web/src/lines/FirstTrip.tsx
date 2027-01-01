import type { Line } from './api';
import { isStranded } from './store';
import { kindOf } from './words';

/** What the player has to do for the first money. */
const stepsOf = (low: string) => [`Buy a ${low}`, 'Take an order', 'Bring the loads', `Load the ${low}`, 'Wait for it', 'Deliver the loads'];

/** The next step until the first order has paid, counted from 0. Null when the player knows how it works. */
export function firstStep({ carriers, orders }: Pick<Line, 'carriers' | 'orders'>): number | null {
  if (orders.some((o) => o.state === 'done')) return null;
  if (!carriers.length) return 0;
  const states = new Set(orders.flatMap((o) => o.items.map((l) => (isStranded(l) ? 'inFarStore' : l.state))));
  if (states.has('inFarStore') || states.has('toCustomer') || states.has('delivered')) return 5;
  if (carriers.some((c) => c.trip)) return 4;
  if (states.has('inStore') || states.has('toStop')) return 3;
  return states.has('atCustomer') ? 2 : 1;
}

export function FirstTrip({ line }: { line: Line }) {
  const now = firstStep(line);
  if (now === null) return null;
  return (
    <ol className="first-trip" aria-label="The way to your first money">
      {stepsOf(kindOf[line.kind].low).map((text, i) => <li key={text} className={i < now ? 'is-done' : undefined} aria-current={i === now ? 'step' : undefined}><b>{i + 1}</b>{text}</li>)}
    </ol>
  );
}
