import { type MouseEvent, useState } from 'react';
import type { NextLoad, Trip, Truck } from '../api';
import { useCityName } from '../cities';
import { placeOf } from '../fleet';
import { clock, exactMoney, kilometres, money, plural } from '../format';
import type { Market } from '../hooks/useMarket';
import type { Note } from '../map/Traffic';
import { loadText, truckState } from '../text';
import { TruckSign } from '../TruckSign';
import { Due, resultName } from './Money';
import { Tachograph } from './Tachograph';

export function Progress({ trip, now }: { trip: Trip; now: number }) {
  const done = Math.min(1, Math.max(0, (now - trip.departedAt) / (trip.arrivesAt - trip.departedAt)));
  return <span className="progress"><i style={{ transform: `scaleX(${done})` }} /></span>;
}

interface Props {
  fleet: Truck[];
  market: Market;
  selected: number | null;
  speed: number;
  now: number;
  /** Set while a load is dragged. */
  notes: ReadonlyMap<number, Note> | null;
  over: number | null;
  onSelect: (id: number) => void;
  onFindFreight: (city: string) => void;
  /** Tells whether it worked. */
  onCancelNext: (t: Truck) => Promise<boolean>;
}

export function Trucks({ fleet, market, selected, speed, now, notes, over, onSelect, onFindFreight, onCancelNext }: Props) {
  const cityName = useCityName();
  return (
    <ul className="fleet">
      {fleet.map((t) => {
        const note = notes?.get(t.id);
        const place = placeOf(t)!;
        const offers = market.byCity.get(place)?.length;
        return (
          <li key={t.id} data-truck={t.id} className={`${note ? (note.canTake ? 'can-take' : 'cannot-take') : ''}${over === t.id ? ' is-over' : ''}`}>
            <button type="button" className="truck" aria-pressed={t.id === selected} aria-label={`Truck ${t.number}, show on the map`} aria-describedby={`truck-${t.id}`} onClick={() => onSelect(t.id)}>
              <TruckSign number={t.number} />
              <span className="state" id={`truck-${t.id}`}>{truckState(t, now, cityName)}</span>
              <span className="when">{t.trip ? clock(t.trip.arrivesAt) : 'Ready'}</span>
              {note ? <span className="fit">{note.text}</span> : <span className="cargo">{t.trip ? loadText(t.trip) : 'No load'}</span>}
              {t.trip && <Progress trip={t.trip} now={now} />}
            </button>
            {t.trip && <Running trip={t.trip} speed={speed} now={now} />}
            {t.next ? <Next key={t.next.freightId} load={t.next} onCancel={() => onCancelNext(t)} /> : (
              <button type="button" className="quiet" onClick={() => onFindFreight(place)}>
                {offers === undefined ? `Find freight in ${cityName(place)}` : offers ? `${plural(offers, 'offer')} in ${cityName(place)}` : `No offers in ${cityName(place)}`}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** What the running trip pays, and whether it is in time. */
function Running({ trip, speed, now }: { trip: Trip; speed: number; now: number }) {
  const { reward, income, dueAt, arrivesAt } = trip;
  return (
    <div className="running">
      {dueAt !== null && dueAt < arrivesAt && reward !== null && income !== null && (
        <p className="is-bad">Will be late, so the customer pays {money(reward - income)} less.</p>
      )}
      <details>
        <summary>Trip details</summary>
        {income !== null && dueAt !== null ? (
          <dl className="load">
            <dt>Distance</dt><dd>{kilometres(trip.meters)}</dd>
            <dt>Customer pays</dt><dd>{exactMoney(income)}</dd>
            <dt>Deliver by</dt><dd><Due dueAt={dueAt} arrivesAt={arrivesAt} /></dd>
          </dl>
        ) : <p className="hint">The truck drives empty for {kilometres(trip.meters)}. Nobody pays for this trip.</p>}
        <Tachograph segments={trip.segments} speed={speed} now={now} />
      </details>
    </div>
  );
}

function Next({ load, onCancel }: { load: NextLoad; onCancel: () => Promise<boolean> }) {
  const cityName = useCityName();
  const [isCancelling, setIsCancelling] = useState(false);
  const cancel = async (e: MouseEvent) => {
    // The button goes away with the load, so the keyboard moves on to the truck.
    e.currentTarget.closest('li')!.querySelector<HTMLElement>('.truck')!.focus();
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
