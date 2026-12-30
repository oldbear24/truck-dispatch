import type { Freight, NoTrailer, Quote, Trailer, TrailerKind, Truck, TripTrailer } from '../api';
import { useCityName } from '../cities';
import { money } from '../format';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { heardAgo } from '../road/radio';
import './trailers.css';
import { kindsToTake, useTrailers } from './trailers';
import { calledIn, heavyText, kindText, oddsText, swapText, titleOf, trailerName } from './words';

/** Tells that the driver changes the trailer first. Without a change there is nothing to tell. */
export function Swap({ trailer, city }: { trailer: TripTrailer | null | undefined; city: string | null }) {
  const cityName = useCityName();
  const text = swapText(trailer, useTrailers(), city && cityName(city));
  return trailer && text && <p className="swap"><Icon name={trailer.kind} /><span>{text}</span></p>;
}

/** The same in one line, right above the button. */
export const HeavyLine = ({ quote: { tooHeavy, check } }: { quote: Pick<Quote, 'tooHeavy' | 'check'> }) =>
  (tooHeavy ? <p className="heavy-line"><Icon name="scale" /><span><b>{heavyText(tooHeavy)}.</b> {check && `${check.chance} % chance of a fine of ${money(check.fine)}, and then of more costs.`}{check?.heard && ' The radio has warned of a check on this road.'}</span></p> : null);

/** Everything that somebody has to know before a truck leaves too heavy. */
export function HeavyNote({ quote: { tooHeavy, check } }: { quote: Pick<Quote, 'tooHeavy' | 'check'> }) {
  if (!tooHeavy) return null;
  return (
    <div className="heavy-note">
      <h3><Icon name="scale" />This is {heavyText(tooHeavy)}</h3>
      {check?.heard && <p className="heavy-heard"><Icon name="radio" /><span>Drivers have warned of a weight check near {check.heard.near} on this road, {heardAgo(check.heard.heardAt, Date.now())}. It may be gone when your truck gets there.</span></p>}
      {check && (
        <dl className="load">
          <dt>Chance of a check</dt><dd>{check.chance} %, {oddsText(check.chance)}</dd>
          <dt>Then the fine is</dt><dd>{money(check.fine)}</dd>
        </dl>
      )}
      <p>{check?.help ? `Then another truck takes the rest, for ${money(check.help.cheap)} or ${money(check.help.quick)}, and you wait for it.` : 'After a check, another truck also has to take the rest, and that costs money and time.'} The numbers of this plan do not count any of it. Without a check, nothing happens.</p>
    </div>
  );
}

/** No trailer for this load stands where the truck begins: where the nearest one is, and how to get one. */
export function NoTrailerPart({ lacks: { kind, city, message, id }, truck, onFetch }: { lacks: Pick<NoTrailer, 'kind' | 'city' | 'message' | 'id'>; truck: Pick<Truck, 'name' | 'trip' | 'cityId'>; onFetch?: (trailer: Trailer) => void }) {
  const cityName = useCityName();
  const isThere = city !== null && city === truck.cityId;
  const trailers = useTrailers();
  const hasAny = trailers?.some((t) => t.kind === kind) ?? false;
  const free = trailers?.find((t) => t.id === id);
  return (
    <div className="no-trailer">
      <p role="alert"><Icon name={kind} />{message}</p>
      {city !== null && !isThere && (truck.trip
        ? <p className="hint">{truck.name} is on the road. When it has nothing to do, it can fetch the {kindText(kind)} there.</p>
        : onFetch && free && <><p>{truck.name} can fetch {calledIn(free)} in {cityName(city)} first, and then take this load.</p><button type="button" className="action" onClick={() => onFetch(free)}>Show me that plan</button></>)}
      {city === null && <p className="hint">{hasAny ? `Your ${kindText(kind)} has other work now.` : `Nobody needs a ${kindText(kind)} to do well here. But if you like such loads, the dealer has one.`}</p>}
      <Link to={{ panel: 'trucks', isDealer: true, model: kind }} className="plain">Look at the {kindText(kind)} at the dealer</Link>
    </div>
  );
}

/** For an empty trip: which trailer the truck pulls. It is only there if there is a choice. */
export function TakeAlong({ truck, chosen, isBusy, onChoose }: { truck: Truck; chosen: TrailerKind | null; isBusy: boolean; onChoose: (kind: TrailerKind | null) => void }) {
  const trailers = useTrailers();
  const kinds = kindsToTake(trailers, truck);
  if (!kinds.length) return null;
  const own = trailers?.find((t) => t.truckId === truck.id);
  const line = (kind: TrailerKind | null, text: string, icon: TrailerKind | undefined) => (
    <label key={text}>
      <input type="radio" name="take" className="sr-only" checked={chosen === kind} disabled={isBusy} onChange={() => onChoose(kind)} />
      {icon ? <Icon name={icon} /> : <i />}
      <span>{text}</span>
    </label>
  );
  return (
    <fieldset className="choose-truck take-along">
      <legend>Trailer</legend>
      {line(null, own ? `Keep ${titleOf(own).toLowerCase()}` : 'Drive without a trailer', own?.kind)}
      {kinds.map((kind) => line(kind, `Take a ${kindText(kind)} along`, kind))}
    </fieldset>
  );
}

/** For an empty trip to a city where free trailers stand: the truck can change to one of them at the end. */
export function TakeThere({ list, chosen, city, isBusy, onChoose }: { list: readonly Trailer[]; chosen: Trailer | null; city: string; isBusy: boolean; onChoose: (trailer: Trailer | null) => void }) {
  return (
    <fieldset className="choose-truck take-along">
      <legend>When it is in {city}</legend>
      {[null, ...list].map((t) => (
        <label key={t?.id ?? 0}>
          <input type="radio" name="take-there" className="sr-only" checked={(chosen?.id ?? null) === (t?.id ?? null)} disabled={isBusy} onChange={() => onChoose(t)} />
          {t ? <Icon name={t.kind} /> : <i />}
          <span>{t ? `Change to ${calledIn(t)}` : 'Keep its trailer'}</span>
        </label>
      ))}
    </fieldset>
  );
}

/** One line for the facts of a trip. A normal trailer is nothing special, so it is left out. */
export function TrailerFact({ trailer }: { trailer: TripTrailer | null | undefined }) {
  if (!trailer || trailer.kind === 'curtain') return null;
  return <><dt>Trailer</dt><dd>{titleOf(trailer)}</dd></>;
}

/** The same for loads that are too heavy. */
export const HeavyFact = ({ tonnes }: { tonnes: number | null | undefined }) => (tonnes ? <><dt>Weight</dt><dd className="is-bad">{heavyText(tonnes)}</dd></> : null);

export const nameOfKind = (kind: Trailer['kind']) => trailerName[kind];
/** The words on the button. Whoever sends a truck too heavy reads it there, too. */
export const riskText = (load: Pick<Freight, 'tooHeavy'> | null, quote: Pick<Quote, 'tooHeavy'> | null) => {
  const tonnes = quote?.tooHeavy ?? load?.tooHeavy ?? 0;
  return tonnes > 0 ? `, ${heavyText(tonnes)}` : '';
};
