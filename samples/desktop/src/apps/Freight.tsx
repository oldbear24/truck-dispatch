import { type FocusEvent, type PointerEvent, useRef, useState } from 'react';
import { Icon } from '../desk/Icon';
import { clock, duration, exactMoney, kilometres, money, plural } from '../game/format';
import { type Sorting, cargoName, payPerKm, sortFreight } from '../game/freight';
import type { Page } from '../game/notebook';
import { quoteFor, visibleCities } from '../game/sim';
import { pageText } from '../game/text';
import type { Freight as Offer, Truck } from '../game/types';
import { cityName } from '../game/world';
import { TruckSign } from '../TruckSign';

/** All cities that the player can see, or one city. */
export type Place = 'all' | (string & {});

interface Props {
  /** Only from cities that the player can see. */
  offers: Offer[];
  trucks: Truck[];
  pages: Page[];
  now: number;
  place: Place;
  onPlace: (p: Place) => void;
  /** The offer whose plan is open. */
  planned: number | null;
  /** The offer that the player looks at. */
  onLight: (f: Offer | null) => void;
  onOpen: (f: Offer) => void;
  onCarry: (f: Offer, e: PointerEvent) => void;
  onDriveEmpty: (truck: Truck, city: string) => void;
}

/** The motorway distance boards of the cities where the player has a truck, or soon will. */
export function Freight({ offers, trucks, pages, now, place, onPlace, planned, onLight, onOpen, onCarry, onDriveEmpty }: Props) {
  const [sorting, setSorting] = useState<Sorting>('perKm');
  // The lists stand still while the player points at them, so that nothing slips away.
  const [isHeld, setIsHeld] = useState(false);
  const held = useRef(offers);
  if (!isHeld) held.current = offers;

  const soonest = trucks.toSorted((a, b) => (a.trip?.arrivesAt ?? 0) - (b.trip?.arrivesAt ?? 0));
  const visible = [...visibleCities(soonest)];
  const shown = place === 'all' ? visible : visible.filter((c) => c === place);
  const from = (city: string) => held.current.filter((f) => f.from === city);
  return (
    <>
      <div className="filters">
        <label>
          From{' '}
          <select value={place} onChange={(e) => onPlace(e.target.value)}>
            <option value="all">all my cities</option>
            {visible.map((c) => <option key={c} value={c}>{cityName(c)}</option>)}
            {place !== 'all' && shown.length === 0 && <option value={place}>{cityName(place)}</option>}
          </select>
        </label>
        <label>
          Sort by{' '}
          <select value={sorting} onChange={(e) => setSorting(e.target.value as Sorting)}>
            <option value="perKm">pay per km</option>
            <option value="pay">pay</option>
            <option value="distance">distance</option>
            <option value="destination">destination</option>
          </select>
        </label>
      </div>
      {shown.length === 0 ? <Unseen city={place} trucks={trucks} page={pages.find((p) => p.city === place)} now={now} onDriveEmpty={onDriveEmpty} /> : (
        <div onPointerEnter={() => setIsHeld(true)} onPointerLeave={() => setIsHeld(false)} onFocus={(e) => setIsHeld(byKeyboard(e))} onBlur={() => setIsHeld(false)}>
          <p className="hint">Choose a load to plan the trip, or drag it onto a truck.</p>
          {shown.map((city) => (
            <section key={city} className="market" aria-labelledby={`market-${city}`}>
              <header>
                <h3 id={`market-${city}`}>{cityName(city)}</h3>
                {trucks.filter((t) => (t.cityId ?? t.trip!.to) === city).map((t) => (
                  <p key={t.id}><TruckSign number={t.number} /><span className="sr-only">Truck {t.number} </span>{t.trip ? `arrives ${clock(t.trip.arrivesAt)}` : 'is here'}</p>
                ))}
              </header>
              {from(city).length === 0 && <p className="hint">No loads right now. New offers come all the time.</p>}
              {from(city).length > 0 && (
                <ul className="board" aria-label={plural(from(city).length, 'load')}>
                  {sortFreight(from(city), sorting, cityName).map((f) => {
                    const isGone = !offers.some((o) => o.id === f.id);
                    return (
                      <li key={f.id} className={`${f.id === planned ? 'is-planned' : ''}${isGone ? ' is-gone' : ''}`} onPointerEnter={() => onLight(f)} onPointerLeave={() => onLight(null)}
                        onPointerDown={(e) => { if (!isGone && (e.pointerType === 'mouse' || isGrip(e))) onCarry(f, e); }}>
                        <span className="handle" aria-hidden="true"><Icon name="grip" /></span>
                        <button type="button" data-offer={f.id} disabled={isGone} onClick={() => onOpen(f)} onFocus={(e) => { if (byKeyboard(e)) onLight(f); }} onBlur={() => onLight(null)}>
                          <span className="place">{cityName(f.to)}</span>
                          <span className="far">{kilometres(f.meters)}</span>
                          <span className="pay">{money(f.reward)}</span>
                          <span className="cargo">{isGone ? 'No longer available' : `${cargoName(f.cargo)}, ${f.tonnes} t`}</span>
                          <span className="rate">{exactMoney(payPerKm(f))}/km</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          ))}
        </div>
      )}
    </>
  );
}

/** A city without a truck of the player keeps its freight to itself. */
function Unseen({ city, trucks, page, now, onDriveEmpty }: { city: string; trucks: Truck[]; page?: Page; now: number; onDriveEmpty: Props['onDriveEmpty'] }) {
  const parked = trucks.filter((t) => t.cityId);
  return (
    <section className="market" aria-labelledby="unseen">
      <header><h3 id="unseen">{cityName(city)}</h3></header>
      <p>Send a truck here to see its freight.</p>
      {page && <p className="hint">In your notebook: {pageText(page)}.</p>}
      {parked.map((t) => {
        const trip = quoteFor(t.cityId!, city, now, null);
        return (
          <div key={t.id} className="empty-trip">
            <TruckSign number={t.number} />
            <p>From {cityName(t.cityId!)} without a load: {kilometres(trip.meters)}, {duration(trip.arrivesAt - now)}, costs {money(-trip.profit)}</p>
            <button type="button" className="plain" onClick={() => onDriveEmpty(t, city)}>Drive truck {t.number} here empty</button>
          </div>
        );
      })}
      {parked.length === 0 && <p className="hint">All your trucks are on the road. The next one that arrives can come here.</p>}
    </section>
  );
}

/** With a finger the row scrolls the list, and only its handle drags the load. */
const isGrip = (e: PointerEvent) => (e.target as Element).closest('.handle') !== null;

/** A click also moves the focus, but then the pointer decides what is lit. */
const byKeyboard = (e: FocusEvent) => e.target.matches(':focus-visible');
