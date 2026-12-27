import { type ReactNode, useContext } from 'react';
import type { Freight } from '../api';
import { Places, usePlaceName } from '../cities';
import { Icon } from '../Icon';
import { type Drive, approachOf, endsOf } from '../legs';
import { shortPlaceName } from '../places';
import { approachText } from '../text';

/** The places of a load in one line, with a symbol for each kind. The city is written above it. */
export function Lane({ load: { fromPlace, toPlace } }: { load: Freight }) {
  const places = useContext(Places);
  const [from, to] = [places.get(fromPlace), places.get(toPlace)];
  if (!from || !to) return null;
  return (
    <span className="ends">
      <span className="sr-only">From {from.name} to {to.name}</span>
      {[from, to].map((p, i) => <span key={i} aria-hidden="true"><Icon name={p.kind} />{shortPlaceName(p.name)}</span>)}
    </span>
  );
}

/** Two lines of a list of facts: from which place to which place the truck drives. Trips from before cities had places have none. */
export function Ends({ legs }: { legs: Drive[] }) {
  const placeName = usePlaceName();
  const ends = endsOf(legs);
  const [from, to] = [placeName(ends.from), placeName(ends.to)];
  return (
    <>
      {from !== null && <><dt>From</dt><dd>{from}</dd></>}
      {to !== null && <><dt>To</dt><dd>{to}</dd></>}
    </>
  );
}

/** Tells about the empty drive to a load that waits at another place of the same city. */
export function Approach({ legs, children }: { legs: Drive[]; children?: ReactNode }) {
  const placeName = usePlaceName();
  const approach = approachOf(legs);
  return approach && <p className="approach"><b>{approachText(approach, placeName)}.</b> {children}</p>;
}
