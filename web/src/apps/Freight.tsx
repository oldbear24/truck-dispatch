import { type PointerEvent, useEffect, useId, useRef, useState } from 'react';
import type { City, Freight as Offer, Truck } from '../api';
import { useCityName } from '../cities';
import { Icon } from '../desk/Icon';
import { placeOf } from '../fleet';
import { clock, kilometres, money, perKm, plural } from '../format';
import { type Sorting, cargoName, payPerKm, sortFreight } from '../freight';
import { type Look, byKeyboard, lights } from '../hooks/useLight';
import type { Market } from '../hooks/useMarket';
import { type Notes, shortNote } from '../notebook';
import { TruckSign } from '../TruckSign';
import { Seen } from './Notebook';
import { Trouble } from './Trouble';

/** All cities that the player can see, or one city. */
export type Place = 'all' | (string & {});

interface Props {
  market: Market;
  /** Null until they are loaded. */
  notes: Notes | null;
  cities: City[];
  fleet: Truck[];
  place: Place;
  onPlace: (p: Place) => void;
  /** The offer whose plan is open. */
  planned: number | null;
  /** The offer or the empty trip that the player looks at. */
  onLight: (l: Look | null) => void;
  onOpen: (f: Offer) => void;
  onCarry: (f: Offer, e: PointerEvent) => void;
  onDriveEmpty: (truck: Truck, city: string) => void;
}

/** The motorway distance boards of the cities where the player has a truck, or soon will. */
export function Freight({ market, notes, cities, fleet, place, onPlace, planned, onLight, onOpen, onCarry, onDriveEmpty }: Props) {
  const cityName = useCityName();
  const [sorting, setSorting] = useState<Sorting>('perKm');
  // The lists stand still while the player points at them, so that nothing slips away.
  const [isHeld, setIsHeld] = useState(false);
  const held = useRef(market.byCity);
  if (!isHeld) held.current = market.byCity;
  useEffect(() => () => onLight(null), [onLight]); // a window that closes gets no more pointer events

  const visible = [...market.visible];
  const shown = place === 'all' ? visible : visible.filter((c) => c === place);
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
      {market.error && <Trouble what="The freight" isOld={market.byCity.size > 0} error={market.error} onRetry={market.reload} />}
      {place !== 'all' && shown.length === 0 && fleet.length > 0 && <Unseen city={place} notes={notes} fleet={fleet} onDriveEmpty={onDriveEmpty} />}
      {shown.length > 0 && (
        <div onPointerEnter={() => setIsHeld(true)} onPointerLeave={() => setIsHeld(false)} onFocus={(e) => setIsHeld(byKeyboard(e))} onBlur={() => setIsHeld(false)}>
          <p className="hint">Choose a load to plan the trip, or drag it onto a truck.</p>
          {shown.map((city) => {
            const offers = held.current.get(city) ?? market.byCity.get(city);
            const parked = fleet.find((t) => t.cityId === city);
            return (
              <section key={city} className="market" aria-labelledby={`market-${city}`}>
                <header>
                  <h3 id={`market-${city}`}>{cityName(city)}</h3>
                  {fleet.filter((t) => placeOf(t) === city).map((t) => (
                    <p key={t.id}><TruckSign number={t.number} /><span className="sr-only">Truck {t.number} </span>{t.trip ? `arrives ${clock(t.trip.arrivesAt)}` : 'is here'}</p>
                  ))}
                </header>
                {!offers && !market.error && <p className="hint" role="status">Looking for freight…</p>}
                {offers?.length === 0 && <p className="hint">Nothing to see here at the moment. Look again a little later.</p>}
                {offers && offers.length > 0 && (
                  <ul className="board" aria-label={plural(offers.length, 'load')}>
                    {sortFreight(offers, sorting, cityName).map((f) => {
                      const isGone = market.byCity.get(city)?.every((o) => o.id !== f.id) ?? false;
                      return (
                        <li key={f.id} className={`${f.id === planned ? 'is-planned' : ''}${isGone ? ' is-gone' : ''}`} onPointerEnter={() => onLight(f)} onPointerLeave={() => onLight(null)}
                          onPointerDown={(e) => { if (!isGone && (e.pointerType === 'mouse' || isGrip(e))) onCarry(f, e); }}>
                          <span className="handle" aria-hidden="true"><Icon name="grip" /></span>
                          <button type="button" data-offer={f.id} disabled={isGone} onClick={() => onOpen(f)} onFocus={(e) => { if (byKeyboard(e)) onLight(f); }} onBlur={() => onLight(null)}>
                            <span className="place">{cityName(f.to)}</span>
                            <span className="far">{kilometres(f.meters)}</span>
                            <span className="pay">{money(f.reward)}</span>
                            <span className="cargo">{isGone ? 'No longer available' : `${cargoName(f.cargo)}, ${f.tonnes} t`}</span>
                            <span className="rate">{perKm(payPerKm(f))}</span>
                            <span className="known">{notes && `${shortNote(notes.get(f.to))}${notes.has(f.to) ? ' there' : ''}`}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {parked && <EmptyTrips truck={parked} from={city} notes={notes} cities={cities} onLight={onLight} onDriveEmpty={onDriveEmpty} />}
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}

/** The second choice: drive without pay to another city, and find freight there. */
function EmptyTrips({ truck, from, notes, cities, onLight, onDriveEmpty }: { truck: Truck; from: string } & Pick<Props, 'notes' | 'cities' | 'onLight' | 'onDriveEmpty'>) {
  const [isOpen, setIsOpen] = useState(false);
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { if (isOpen) list.current!.scrollIntoView({ block: 'nearest' }); }, [isOpen]); // it opens at the end of the window
  return (
    <div className="empty-trips">
      <button type="button" className="quiet" aria-expanded={isOpen} aria-controls={id} onClick={() => setIsOpen(!isOpen)}>Drive empty to another city</button>
      <div ref={list} id={id} hidden={!isOpen}>
        <p className="hint">You pay for this trip yourself, and you see the freight as soon as the truck is on its way. The notes are from earlier visits.</p>
        <ul className="places">
          {cities.filter((c) => c.id !== from).map((c) => (
            <li key={c.id}>
              <button type="button" data-empty={c.id} onClick={() => onDriveEmpty(truck, c.id)} {...lights({ from, to: c.id, routeId: null }, onLight)}>
                {c.name} <abbr title={c.country === 'CZ' ? 'Czechia' : 'Germany'}>{c.country === 'CZ' ? 'CZ' : 'D'}</abbr>
                {notes && <small>{shortNote(notes.get(c.id))}</small>}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** A city without a truck of the player keeps its freight to itself. */
function Unseen({ city, notes, fleet, onDriveEmpty }: { city: string } & Pick<Props, 'notes' | 'fleet' | 'onDriveEmpty'>) {
  const cityName = useCityName();
  const parked = fleet.filter((t) => t.cityId);
  const coming = fleet.filter((t) => t.next?.to === city);
  return (
    <section className="market" aria-labelledby="unseen">
      <header><h3 id="unseen">{cityName(city)}</h3></header>
      <p>Send a truck here to see its freight.</p>
      {notes?.has(city) && <Seen city={city} notes={notes} />}
      {coming.map((t) => <p key={t.id} className="hint">Truck {t.number} comes here with its next load.</p>)}
      {parked.map((t) => (
        <div key={t.id} className="empty-trip">
          <TruckSign number={t.number} />
          <p>Truck {t.number} waits in {cityName(t.cityId!)}.</p>
          <button type="button" className="plain" onClick={() => onDriveEmpty(t, city)}>Plan an empty trip here</button>
        </div>
      ))}
      {parked.length === 0 && coming.length === 0 && <p className="hint">All your trucks are on the road. The next one that arrives can come here.</p>}
    </section>
  );
}

/** With a finger the row scrolls the list, and only its handle drags the load. */
const isGrip = (e: PointerEvent) => (e.target as Element).closest('.handle') !== null;
