import { type ReactNode, useContext } from 'react';
import type { Freight } from '../api';
import { Places, useCityName, useCityOfPlace, usePlaceName } from '../cities';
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

/** Tells about the empty drive to a load that waits at another place, or in another city. */
export function Approach({ legs, children }: { legs: Drive[]; children?: ReactNode }) {
  const placeName = usePlaceName();
  const cityName = useCityName();
  const cityOfPlace = useCityOfPlace();
  const approach = approachOf(legs);
  if (!approach) return null;
  const [from, to] = [cityOfPlace(approach.fromPlace), cityOfPlace(approach.toPlace)];
  return <p className="approach"><b>{approachText(approach, placeName, from && to && from !== to ? { from: cityName(from), to: cityName(to) } : undefined)}.</b> {children}</p>;
}
