import type { Fetched, Leg, TrailerKind, TripTrailer } from '../api';
import { FerryPart } from '../ferry/FerryPart';
import type { FerryTrip } from '../ferry/ferries';
import { Icon } from '../Icon';
import { type Way, delayTexts, detourText } from './delays';
import './road.css';

interface Props extends Way {
  legs: Leg[];
  ferries?: FerryTrip[] | null;
  /** Null for an empty trip, in which nothing can be late. */
  income?: number | null;
  profit?: number;
  /** Game hours per real hour. */
  speed: number;
  /** A report only knows its kind. */
  trailer?: Pick<TripTrailer, 'kind'> | TrailerKind | null;
  /** It fetches another one first. */
  fetches?: Pick<Fetched, 'kind'> | null;
  /** Only a quote and a next step have this. One on the road has left already. */
  departsAt?: number;
  /** The trip has ended. */
  isOver?: boolean;
}

/** Tells why a trip takes longer than its road: a stop away from it, trouble on it, or a breakdown. Most trips have none of them. */
export function OnTheWay({ speed, isOver, departsAt, trailer, fetches, ferries, income = null, profit, ...way }: Props) {
  const detour = detourText(way, speed, isOver);
  const delays = delayTexts(way, isOver);
  return (
    <>
      <FerryPart ferries={ferries} income={income} profit={profit} hasLoad={way.legs.some((l) => l.loaded)} isPlan={departsAt !== undefined} trailer={fetches?.kind ?? (typeof trailer === 'string' ? trailer : trailer?.kind)} isOver={isOver} />
      {detour && <p className="on-the-way"><Icon name="detour" /><span>{detour}</span></p>}
      {delays.map((text, i) => <p key={i} className="on-the-way is-trouble"><Icon name="warning" /><span>{text}</span></p>)}
    </>
  );
}
