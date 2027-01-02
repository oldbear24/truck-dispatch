import type { Freight, TrailerKind } from '../api';
import { ferryOf } from '../ferry/ferries';
import { Icon } from '../Icon';
import './trailers.css';
import { useTrailers } from './trailers';
import { heavyText, kindText, trailerName } from './words';

/** What a load needs beyond a normal trailer, and that it is too heavy. Most loads have neither. */
export function LoadTags({ load: { trailer, tooHeavy = 0, isOwn, ferry } }: { load: Pick<Freight, 'trailer' | 'tooHeavy' | 'isOwn' | 'ferry'> }) {
  return (
    <>
      {isOwn && <span className="needs is-own"><Icon name="warehouse" />Only yours</span>}
      {ferry && <span className="needs"><Icon name="ferry" />Ferry{ferryOf(ferry) && <span className="sr-only"> {ferryOf(ferry)!.name}</span>}</span>}
      {trailer && trailer !== 'curtain' && <span className="needs"><span className="sr-only">Needs a </span><Icon name={trailer} />{trailerName[trailer] ?? 'Special trailer'}</span>}
      {tooHeavy > 0 && <span className="needs is-heavy"><Icon name="scale" />{heavyText(tooHeavy)}</span>}
    </>
  );
}

/** What is behind a truck, as a symbol with words for those who do not see it. */
export function PullsMark({ kind, then }: { kind: TrailerKind | null; /** What it has after its loads, if that is something else. */ then?: TrailerKind | null }) {
  const name = (k: TrailerKind | null) => (k === null ? 'no trailer' : `a ${kindText(k)}`);
  const text = `Has ${name(kind)}${then === undefined ? '' : `, and ${name(then)} after its loads`}`;
  return (
    <span className="pulls" title={text}>
      <span className="sr-only">{text}</span>
      {kind ? <Icon name={kind} /> : <i aria-hidden="true">–</i>}
      {then !== undefined && <><i aria-hidden="true">→</i>{then ? <Icon name={then} /> : <i aria-hidden="true">–</i>}</>}
    </span>
  );
}

/** Loads for trailers that the company does not have. They wait in a corner, so that nobody takes them for a mistake. */
export function OtherLoads({ kinds, count, isOpen, children }: { kinds: TrailerKind[]; count: number; isOpen: boolean; children: React.ReactNode }) {
  const hasTrailers = useTrailers() !== null;
  if (!count || !hasTrailers) return null;
  return (
    <details className="other-loads" open={isOpen || undefined}>
      <summary>{count === 1 ? `1 load needs a ${kindText(kinds[0]!)}` : `${count} loads need other trailers`}</summary>
      {children}
    </details>
  );
}
