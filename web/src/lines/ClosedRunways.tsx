import { useNames } from '../cities';
import type { ClosedRunway, Line } from './api';
import { closedText } from './flightWords';

/** On the page of the planes and in a flight plan: which runways nobody uses, why, and until when. Nothing on most days. */
export function ClosedRunways({ line, list, now }: { line: Pick<Line, 'stops' | 'alternate'>; list: readonly ClosedRunway[] | undefined; now: number }) {
  const names = useNames();
  const shown = list?.filter((c) => c.endsAt > now) ?? [];
  if (!shown.length) return null;
  return (
    <div className="closed-runways">
      <ul className="stays" aria-label="Closed runways">
        {shown.map((c) => {
          const stop = [...line.stops, line.alternate].find((s) => s?.id === c.stop);
          return stop && <li key={`${c.runway} ${c.startsAt}`}>{closedText(c, names.city(stop.city), stop.id !== line.alternate?.id, now)}</li>;
        })}
      </ul>
      <p className="hint">Flights that are planned already keep their time.</p>
    </div>
  );
}
