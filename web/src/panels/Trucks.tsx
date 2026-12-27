import { type MouseEvent, useState } from 'react';
import type { NextLoad, Trip, Truck } from '../api';
import { useCityName, useNames, usePlaceName } from '../cities';
import { cityOf, placeOf } from '../fleet';
import { clock, duration, exactMoney, kilometres, money } from '../format';
import type { Market } from '../hooks/useMarket';
import { Link } from '../Link';
import { RoadMap } from '../map/RoadMap';
import { isFetching, mainMeters } from '../legs';
import { tripEnds } from '../names';
import { findText, loadText, standsText, truckState } from '../text';
import { TruckSign, VehicleName } from '../TruckSign';
import { typeName } from '../vehicles';
import { Due, resultName } from './Money';
import { Approach, Ends } from './Places';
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

/** The company's trucks and vans, and what the chosen one is doing. */
export function Trucks({ fleet, market, chosen, isPhone, speed, now, onCancelNext }: Props) {
  const names = useNames();
  const placeName = usePlaceName();
  const truck = fleet.find((t) => t.id === chosen) ?? (isPhone ? undefined : fleet[0]);
  const list = (
    <ul className="fleet">
      {fleet.map((t) => (
        <li key={t.id}>
          <Link to={{ panel: 'trucks', truck: t.id }} data-choice={`truck-${t.id}`} aria-current={t === truck || undefined}>
            <TruckSign number={t.number} type={t.type} />
            <span className="called"><VehicleName vehicle={t} /></span>
            <span className="when">{t.trip ? clock(t.trip.arrivesAt) : 'Ready'}</span>
            <span className="state">{truckState(t, now, names)}</span>
            <span className="cargo">{t.trip ? loadText(t.trip) : standsText(t, placeName)}{t.next && `, then to ${tripEnds(names, t.next).to.name}`}</span>
            {t.trip && <Progress trip={t.trip} now={now} />}
          </Link>
        </li>
      ))}
    </ul>
  );
  return (
    <Split id="trucks" list={list} about={truck ? truck.name : 'Vehicle'} isChosen={chosen !== undefined} back="All vehicles">
      {truck ? <Details key={truck.id} truck={truck} offers={market.usable.get(cityOf(truck)!)?.filter((f) => f.vehicle === truck.type).length ?? 0} speed={speed} now={now} onCancelNext={onCancelNext} />
        : fleet.length > 0 && <div className="scroll"><p className="hint">This vehicle does not belong to your company.</p></div>}
    </Split>
  );
}

function Details({ truck, offers, speed, now, onCancelNext }: { truck: Truck; offers: number } & Pick<Props, 'speed' | 'now' | 'onCancelNext'>) {
  const cityName = useCityName();
  const names = useNames();
  const { trip, next, number, type } = truck;
  const placeName = usePlaceName();
  const city = cityOf(truck)!;
  const find = findText(offers, type, cityName(city));
  const goal = placeName(placeOf(truck));
  return (
    <div className="scroll plan">
      <div className="plan-head">
        <header className="truck-head">
          <TruckSign number={number} type={type} />
          <div>
            <h2>{truck.name} <small>{typeName[type]} {number}</small></h2>
            <p>{truckState(truck, now, names)}{!trip && goal !== null && `, at ${goal}`}</p>
          </div>
          <Link to={{ panel: 'map', truck: truck.id }} className="plain">Show on map</Link>
        </header>
        {!trip && <Link to={{ panel: 'freight', from: city, vehicle: type }} className="action">{find}</Link>}
      </div>
      <div className="plan-facts">
        {trip && <Running trip={trip} now={now} />}
        {next ? <Next key={next.freightId} load={next} onCancel={() => onCancelNext(truck)} /> : trip && (
          <section className="next">
            <h3>Next: nothing yet</h3>
            <p>{truck.name} waits {tripEnds(names, trip).to.at} after this trip. With a next load it goes on by itself.</p>
            <Link to={{ panel: 'freight', from: city, vehicle: type }} className="plain">{find}</Link>
          </section>
        )}
      </div>
      {trip && (
        <div className="plan-side">
          <RoadMap from={trip.from} to={trip.to} legs={trip.legs} truck={{ number, type, trip, now }} />
          <Tachograph segments={trip.segments} legs={trip.legs} speed={speed} now={now} />
        </div>
      )}
    </div>
  );
}

/** What the running trip pays, and whether it is in time. */
function Running({ trip, now }: { trip: Trip; now: number }) {
  const ends = tripEnds(useNames(), trip);
  const { reward, income, dueAt, arrivesAt } = trip;
  return (
    <section className="running">
      <div className="sign">
        <h3>{ends.to.name}</h3>
        <p className="distance">{kilometres(mainMeters(trip.legs))}</p>
        <p className="detail">from {ends.from.name}, {trip.cargo === null ? 'without a load' : loadText(trip)}</p>
      </div>
      <Progress trip={trip} now={now} />
      {isFetching(trip, now) && <Approach legs={trip.legs}>The load waits there.</Approach>}
      {dueAt !== null && dueAt < arrivesAt && reward !== null && income !== null && (
        <p className="is-bad">Will be late, so the customer pays {money(reward - income)} less.</p>
      )}
      <dl className="load">
        <Ends legs={trip.legs} />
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
  const { from, to } = tripEnds(useNames(), load);
  const [isCancelling, setIsCancelling] = useState(false);
  const cancel = async (e: MouseEvent) => {
    // The button goes away with the load, so the keyboard stays with the truck.
    e.currentTarget.closest<HTMLElement>('.details')!.focus();
    setIsCancelling(true);
    if (!(await onCancel())) setIsCancelling(false);
  };
  return (
    <section className="next" aria-label={`Next load to ${to.name}`}>
      <h3>Next: {from.name} to {to.name}</h3>
      <p>{loadText(load)}, {kilometres(mainMeters(load.legs))}</p>
      <Approach legs={load.legs} />
      <dl className="load">
        <Ends legs={load.legs} />
        <dt>Leaves by itself</dt><dd>{clock(load.departsAt)}</dd>
        <dt>Arrives</dt><dd>{clock(load.arrivesAt)}</dd>
        <dt>Deliver by</dt><dd><Due dueAt={load.dueAt} arrivesAt={load.arrivesAt} /></dd>
        <dt>Expected {resultName(load.profit).toLowerCase()}</dt><dd className={load.profit < 0 ? 'is-bad' : undefined}>{money(load.profit)}</dd>
      </dl>
      <button type="button" className="plain" disabled={isCancelling} onClick={cancel}>Cancel this load</button>
    </section>
  );
}
