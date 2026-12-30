import type { Leg, Quote, Segment, TrailerKind } from '../api';
import { useCityName, useCityOfPlace, usePlaceName } from '../cities';
import { clock, kilometres } from '../format';
import { goodsText } from '../freight';
import { Icon } from '../Icon';
import { shortPlaceName } from '../places';
import './trailers.css';
import { calledIn, kindText, titleOf } from './words';

/** What the driver does one after the other. `at` is when that is done. */
export interface Step { kind: 'empty' | 'swap' | 'loaded'; leg: number; at: number }

/** The drives of a trip and the change of the trailer, if that is not simply the first thing at the start. Otherwise there is nothing to explain. */
export function stepsOf(legs: readonly Leg[], segments: readonly Segment[]): Step[] {
  const swap = segments.findIndex((s) => s.kind === 'swap');
  if (swap < 0 || !segments.slice(0, swap).some((s) => s.kind === 'drive')) return [];
  const steps = legs.map((l, leg): Step => ({ kind: l.loaded ? 'loaded' : 'empty', leg, at: segments.findLast((s) => s.leg === leg && s.kind !== 'swap')?.endsAt ?? 0 }));
  const { leg, endsAt } = segments[swap]!;
  // It happens where a drive ends, or before the next one begins.
  const isAfter = segments.slice(0, swap).some((s) => s.leg === leg && s.kind === 'drive');
  return steps.toSpliced(isAfter ? leg + 1 : leg, 0, { kind: 'swap', leg, at: endsAt });
}

interface Props {
  quote: Pick<Quote, 'legs' | 'segments' | 'trailer' | 'fetches'>;
  load: { cargo: string; tonnes: number } | null;
  /** A report knows only the kind. */
  kind?: TrailerKind;
}

/** The whole order in a few lines, when the truck fetches a trailer on the way. */
export function Steps({ quote: { legs, segments, trailer, fetches }, load, kind: fetched }: Props) {
  const [cityName, placeName, cityOfPlace] = [useCityName(), usePlaceName(), useCityOfPlace()];
  const steps = stepsOf(legs, segments);
  if (!steps.length) return null;
  const spot = (id: string | null) => { const city = cityOfPlace(id); const place = placeName(id); return { city: city ? cityName(city) : '', place: place ? shortPlaceName(place) : '' }; };
  return (
    <ol className="trip-steps" aria-label="One after the other">
      {steps.map(({ kind, leg, at }, i) => {
        const [from, to] = [spot(legs[leg]!.fromPlace), spot(legs[leg]!.toPlace)];
        const goal = from.city === to.city ? to.place : to.city;
        return (
          <li key={i} className={`is-${kind}`}>
            <Icon name={kind === 'swap' ? fetches?.kind ?? fetched ?? 'curtain' : kind === 'loaded' ? 'freight' : 'trucks'} />
            <span>
              <b>{kind === 'swap' ? `Changes to ${fetches ? calledIn(fetches) : fetched ? `a ${kindText(fetched)}` : 'the trailer'}` : kind === 'empty' ? `Drives empty to ${legs[leg + 1]?.loaded ? `the load${goal && ` in ${goal}`}` : goal}` : `Takes the load to ${goal}`}</b>
              <small>{kind === 'swap' ? (fetched ? null : !trailer ? 'The truck had none before' : `${trailer.id === fetches?.id ? 'The old one' : titleOf(trailer)} stays there, until a truck takes it again`) : `${kilometres(legs[leg]!.meters)}${kind === 'loaded' && load ? `, ${goodsText(load.cargo, load.tonnes)}` : ''}`}</small>
            </span>
            <time>{clock(at)}</time>
          </li>
        );
      })}
    </ol>
  );
}
