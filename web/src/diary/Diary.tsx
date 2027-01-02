import { Fragment, useEffect, useState } from 'react';
import { getLife, type GreatRoad, type Life, setFlags, type Truck } from '../api';
import { useCityName } from '../cities';
import { RoadBadge } from '../collections/RoadBadge';
import { countryOf } from '../country';
import { Failed } from '../Failed';
import { ferryOf } from '../ferry/ferries';
import { kilometres, money, past, plural } from '../format';
import { cargoName } from '../freight';
import { useDecision } from '../hooks/useDecision';
import { useLoaded } from '../hooks/useLoaded';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { SmallPlate } from '../numbers/SmallPlate';
import { Trouble } from '../panels/Trouble';
import { Showcase } from '../shop/Showcase';
import { vehicleOf } from '../shop/vehicle';
import { typeName } from '../vehicles';
import { Badge } from './Badge';
import './diary.css';
import { Flag } from './Flag';
import { bestText, farText, kmText, said, troubleText } from './words';

/** Everything that a vehicle has seen, also of one that is not here any more. */
export function Diary({ id, truck, greatRoads = [] }: { id: number; /** Undefined after it was sold. */ truck: Truck | undefined; greatRoads?: readonly GreatRoad[] }) {
  // Each arrival can change it.
  const { data, error, reload } = useLoaded(() => getLife(id), `${id} ${truck?.trip?.id} ${truck?.own?.showsFlags}`);
  return (
    <div className="scroll plan diary">
      {error && <Trouble what="The diary" isOld={data !== null} error={error} onRetry={reload} />}
      {!data && !error && <p className="hint" role="status">Looking for the diary in the glove box…</p>}
      {data && <Pages life={data} isHere={truck !== undefined} greatRoads={greatRoads} />}
    </div>
  );
}

export function Pages({ life, isHere, greatRoads = [] }: { life: Life; isHere: boolean; greatRoads?: readonly GreatRoad[] }) {
  const own = greatRoads.flatMap((road) => { const won = life.greatRoads?.find(({ id }) => id === road.id); return won ? [{ road, at: won.at }] : []; });
  const cityName = useCityName();
  const { id, name, type, number, plate, since, goneAt, soldFor, meters, isInherited, trips, income, profit, before, first, longest, bestMonth, countries, cities, badges, nextBadge } = life;
  const far = farText(meters);
  const lane = ({ id, from, to, cargo, meters, arrivedAt }: NonNullable<Life['first']>) => (
    <><Link to={{ panel: 'trips', trip: id }}>{cityName(from)} to {cityName(to)}</Link><small>{kilometres(meters)}, {cargo === null ? 'empty' : cargoName(cargo).toLowerCase()}, {past(arrivedAt)}</small></>
  );
  return (
    <>
      <div className="plan-head">
        {isHere && <Link to={{ panel: 'trucks', truck: id }} className="quiet diary-back"><Icon name="back" />{name}</Link>}
        <h2>The diary of {name} <small>{typeName[type]} {number}</small></h2>
        <p>{isInherited ? 'From your grandfather. With you from the first day' : `With you since ${said(since)}`}{goneAt !== null && `, until ${said(goneAt)}. ${soldFor === null ? 'It went back to the dealer' : `Sold for ${money(soldFor)}`}`}.</p>
        <SmallPlate plate={plate} />
      </div>
      <div className="plan-side"><Showcase vehicle={vehicleOf({ ...life, flags: life.showsFlags ? countries.map((c) => c.where) : [] })} /></div>
      <div className="plan-facts">
        <p className="diary-km"><b>{kilometres(meters)}</b>{far && <small>{far}</small>}</p>
        {before && <p>Before you, it had {kilometres(before.meters)} in {plural(before.years, 'year')}. Together, that is {kilometres(before.meters + meters)}.</p>}
        {(badges.length > 0 || (nextBadge && isHere)) && (
          <section aria-label="Badges">
            <ul className="badges">
              {badges.map((b) => <li key={b.km}><Badge km={b.km} /><small>{past(b.at)}</small></li>)}
              {nextBadge && isHere && <li className="is-next"><Badge km={nextBadge.km} isOpen /><small>{kmText(nextBadge.kmLeft)} left</small></li>}
            </ul>
          </section>
        )}
        {own.length > 0 && (
          <section>
            <h3>Great roads that it was the first to drive</h3>
            <ul className="road-badges">{own.map(({ road, at }) => <li key={road.id}><RoadBadge road={road} /><span>{road.name}</span><small>{past(at)}</small></li>)}</ul>
          </section>
        )}
        {trips === 0 ? <p className="hint">The pages are still empty. The first trip is the first line.</p> : (
          <dl className="load">
            <dt>Trips</dt><dd>{trips}</dd>
            <dt>Freight has paid</dt><dd>{money(income)}</dd>
            <dt>Left after all costs</dt><dd className={profit < 0 ? 'is-bad' : undefined}>{money(profit)}</dd>
            {bestMonth && <><dt>Best time</dt><dd>{bestText(bestMonth)}</dd></>}
            {first && <><dt>First trip</dt><dd className="diary-trip">{lane(first)}</dd></>}
            {longest && <><dt>Longest trip</dt><dd className="diary-trip">{lane(longest)}</dd></>}
            {life.ferries?.map((f) => <Fragment key={f.ferry}><dt>At sea</dt><dd className="diary-trip">{plural(f.trips, 'crossing')}{ferryOf(f.ferry) && `, ${ferryOf(f.ferry)!.name}`}<small>The first one {past(f.firstAt)}</small></dd></Fragment>)}
          </dl>
        )}
        {trips > 0 && <p className="hint">{troubleText(life)}</p>}
        {countries.length > 0 && (
          <section>
            <h3>Been in {plural(countries.length, 'country', 'countries')} and {plural(cities.length, 'city', 'cities')}</h3>
            <ul className="been">{countries.map((c) => <li key={c.where}><Flag country={c.where} /><span><b>{countryOf(c.where).name}</b><small>{plural(c.trips, 'trip')} since {said(c.firstAt)}</small></span></li>)}</ul>
            <p className="hint">{cities.map((c) => cityName(c.where)).join(', ')}</p>
          </section>
        )}
        {isHere && <FlagSwitch id={id} name={name} isOn={life.showsFlags} />}
      </div>
    </>
  );
}

/** Small flags of all these countries in the window, for free. Everybody sees them. */
function FlagSwitch({ id, name, isOn: known }: { id: number; name: string; isOn: boolean }) {
  const [wish, setWish] = useState<boolean | null>(null);
  const { run, isBusy, failure } = useDecision(`flags-${id}`);
  useEffect(() => setWish(null), [known]);
  const isOn = wish ?? known;
  const turn = async () => {
    if (isBusy) return;
    setWish(!isOn);
    if (await run(!isOn, () => setFlags(id, !isOn)) === undefined) setWish(null);
  };
  return (
    <section>
      <button type="button" role="switch" aria-checked={isOn} className="plan-switch service-switch" onClick={turn}><b>Small flags in the window</b><span>{isOn ? 'Everybody sees where it has been.' : `One for each country where ${name} has been. They are free.`}</span><i className="lever" aria-hidden="true" /></button>
      <Failed failure={failure} />
    </section>
  );
}
