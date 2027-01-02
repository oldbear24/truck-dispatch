import { useContext } from 'react';
import type { TrailerKind } from '../api';
import { Cities } from '../cities';
import { Icon } from '../Icon';
import { endsOf, type FerryTrip, goesHome } from './ferries';
import { handText, missedText, phaseOf, plannedText, riskOf, timesText, trailerWarning } from './words';
import './ferry.css';

interface Props {
  ferries?: FerryTrip[] | null;
  income: number | null;
  profit?: number;
  /** An empty trip cannot be late. */
  hasLoad: boolean;
  /** Nobody has left yet: a quote, or a next step. */
  isPlan?: boolean;
  /** What the truck pulls when it gets there. */
  trailer?: TrailerKind | null;
  /** The trip has ended. */
  isOver?: boolean;
  now?: number;
}

/** Which ferry a trip takes, how much time it has in hand, and what happens if it misses it. Most trips take none. */
export function FerryPart({ ferries, income, profit = 0, hasLoad, isPlan = false, trailer = null, isOver = false, now = Date.now() }: Props) {
  const cities = useContext(Cities);
  return ferries?.map((f) => {
    const ends = endsOf(f);
    const isBefore = !isOver && phaseOf(f, now) === 'before';
    const special = isPlan && !goesHome(f, (id) => cities.get(id)?.country) ? trailerWarning(trailer) : null;
    const risk = isBefore && (isPlan || now < f.inPortAt) ? riskOf(f, income ?? 0, profit) : 'none';
    const [planned, hand, missed] = [plannedText(f, isOver || phaseOf(f, now) !== 'before'), isBefore && handText(f, now, isPlan), isBefore && missedText(f, income ?? 0, profit, hasLoad)];
    return (
      <div key={`${f.leg} ${f.leavesAt}`} className={`ferry-part is-${risk}`}>
        <Icon name="ferry" />
        <p><b>{ends ? `Ferry from ${ends.from} to ${ends.to}` : 'By ferry'}</b> {timesText(f, now, isOver)}</p>
        {planned && <p className="is-bad">{planned}</p>}
        {hand && <p className={risk === 'high' ? 'is-bad' : undefined}>{hand}</p>}
        {missed && <p>{missed}</p>}
        {special && <p>{special}</p>}
      </div>
    );
  }) ?? null;
}
