import { type MouseEvent, useState } from 'react';
import type { NextLoad, Trip, Truck } from '../api';
import { useCityName } from '../cities';
import { placeOf } from '../fleet';
import { clock, duration, exactMoney, kilometres, money, plural } from '../format';
import type { Market } from '../hooks/useMarket';
import { Link } from '../Link';
import { RoadMap } from '../map/RoadMap';
import { loadText, truckState } from '../text';
import { TruckSign } from '../TruckSign';
import { Due, resultName } from './Money';
import { Split } from './Split';
import { Tachograph } from './Tachograph';

export function Progress({ trip, now }: { trip: Trip; now: number }) {
  const done = Math.min(1, Math.max(0, (now - trip.departedAt) / (trip.arrivesAt - trip.departedAt)));
  return <span className="progress"><i style={{ transform: `scaleX(${done})` }} /></span>;
}

interface Props {
  fleet: Truck[];
  market: Market;
  /** The truck in the address. A large screen shows the first one until the player chooses. */
  chosen?: number;
  isPhone: boolean;
  speed: number;
  now: number;
  /** Tells whether it worked. */
  onCancelNext: (t: Truck) => Promise<boolean>;
}

/** The company's trucks, and what the chosen one is doing. */
export function Trucks({ fleet, market, chosen, isPhone, speed, now, onCancelNext }: Props) {
  const cityName = useCityName();
  const truck = fleet.find((t) => t.id === chosen) ?? (isPhone ? undefined : fleet[0]);
  const list = (
    <ul className="fleet">
      {fleet.map((t) => (
        <li key={t.id}>
          <Link to={{ panel: 'trucks', truck: t.id }} data-choice={`truck-${t.id}`} aria-current={t === truck || undefined}>
            <TruckSign number={t.number} />
            <span className="sr-only">Truck {t.number}, </span>
            <span className="state">{truckState(t, now, cityName)}</span>
            <span className="when">{t.trip ? clock(t.trip.arrivesAt) : 'Ready'}</span>
            <span className="cargo">{t.trip ? loadText(t.trip) : 'No load'}{t.next && `, then to ${cityName(t.next.to)}`}</span>
            {t.trip && <Progress trip={t.trip} now={now} />}
          </Link>
        </li>
      ))}
    </ul>
  );
  return (
    <Split id="trucks" list={list} about={truck ? `Truck ${truck.number}` : 'Truck'} isChosen={chosen !== undefined} back="All trucks">
      {truck ? <Details key={truck.id} truck={truck} offers={market.byCity.get(placeOf(truck)!)?.length ?? 0} speed={speed} now={now} onCancelNext={onCancelNext} />
        : fleet.length > 0 && <div className="scroll"><p className="hint">This truck does not belong to your company.</p></div>}
    </Split>
  );
}

function Details({ truck, offers, speed, now, onCancelNext }: { truck: Truck; offers: number } & Pick<Props, 'speed' | 'now' | 'onCancelNext'>) {
  const cityName = useCityName();
  const { trip, next, number } = truck;
  const place = placeOf(truck)!;
  const find = offers ? `Choose from ${plural(offers, 'offer')} in ${cityName(place)}` : `Find freight in ${cityName(place)}`;
  return (
    <div className="scroll plan">
      <div className="plan-head">
        <header className="truck-head">
          <TruckSign number={number} />
          <div>
            <h2>Truck {number}</h2>
            <p>{truckState(truck, now, cityName)}</p>
          </div>
          <Link to={{ panel: 'map', truck: truck.id }} className="plain">Show on map</Link>
        </header>
        {!trip && <Link to={{ panel: 'freight', from: place }} className="action">{find}</Link>}
      </div>
      <div className="plan-facts">
        {trip && <Running trip={trip} now={now} />}
        {next ? <Next key={next.freightId} load={next} onCancel={() => onCancelNext(truck)} /> : trip && (
          <section className="next">
            <h3>Next: nothing yet</h3>
            <p>The truck waits in {cityName(trip.to)} after this trip. With a next load it goes on by itself.</p>
            <Link to={{ panel: 'freight', from: place }} className="plain">{find}</Link>
          </section>
        )}
      </div>
      {trip && (
        <div className="plan-side">
          <RoadMap from={trip.from} to={trip.to} meters={trip.meters} routeId={trip.routeId} truck={{ number, trip, now }} />
          <Tachograph segments={trip.segments} speed={speed} now={now} />
        </div>
      )}
    </div>
  );
}

/** What the running trip pays, and whether it is in time. */
function Running({ trip, now }: { trip: Trip; now: number }) {
  const cityName = useCityName();
  const { reward, income, dueAt, arrivesAt } = trip;
  return (
    <section className="running">
      <div className="sign">
        <h3>{cityName(trip.to)}</h3>
        <p className="distance">{kilometres(trip.meters)}</p>
        <p className="detail">from {cityName(trip.from)}, {trip.cargo === null ? 'without a load' : loadText(trip)}</p>
      </div>
      <Progress trip={trip} now={now} />
      {dueAt !== null && dueAt < arrivesAt && reward !== null && income !== null && (
        <p className="is-bad">Will be late, so the customer pays {money(reward - income)} less.</p>
      )}
      <dl className="load">
        <dt>Arrives</dt><dd>{clock(arrivesAt)}{now < arrivesAt && `, in ${duration(arrivesAt - now)}`}</dd>
        {income !== null && dueAt !== null && (
          <>
            <dt>Deliver by</dt><dd><Due dueAt={dueAt} arrivesAt={arrivesAt} /></dd>
            <dt>Customer pays</dt><dd>{exactMoney(income)}</dd>
          </>
        )}
      </dl>
      {income === null && <p className="hint">Nobody pays for a trip without a load.</p>}
    </section>
  );
}

function Next({ load, onCancel }: { load: NextLoad; onCancel: () => Promise<boolean> }) {
  const cityName = useCityName();
  const [isCancelling, setIsCancelling] = useState(false);
  const cancel = async (e: MouseEvent) => {
    // The button goes away with the load, so the keyboard stays with the truck.
    e.currentTarget.closest<HTMLElement>('.details')!.focus();
    setIsCancelling(true);
    if (!(await onCancel())) setIsCancelling(false);
  };
  return (
    <section className="next" aria-label={`Next load to ${cityName(load.to)}`}>
      <h3>Next: {cityName(load.from)} to {cityName(load.to)}</h3>
      <p>{loadText(load)}, {kilometres(load.meters)}</p>
      <dl className="load">
        <dt>Leaves by itself</dt><dd>{clock(load.departsAt)}</dd>
        <dt>Arrives</dt><dd>{clock(load.arrivesAt)}</dd>
        <dt>Deliver by</dt><dd><Due dueAt={load.dueAt} arrivesAt={load.arrivesAt} /></dd>
        <dt>Expected {resultName(load.profit).toLowerCase()}</dt><dd className={load.profit < 0 ? 'is-bad' : undefined}>{money(load.profit)}</dd>
      </dl>
      <button type="button" className="plain" disabled={isCancelling} onClick={cancel}>Cancel this load</button>
    </section>
  );
}
