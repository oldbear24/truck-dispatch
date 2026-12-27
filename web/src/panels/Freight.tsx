import { type FocusEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import type { City, Freight as Offer, Order, Truck } from '../api';
import type { Address } from '../address';
import { useCityName, usePlaceName } from '../cities';
import { cityOf, placeOf } from '../fleet';
import { clock, kilometres, money, perKm, plural } from '../format';
import { type Sorting, cargoName, payPerKm, sortFreight } from '../freight';
import type { Market } from '../hooks/useMarket';
import { Link } from '../Link';
import { type Look, byKeyboard, lights } from '../map/look';
import { LoadsMap } from '../map/RoadMap';
import { go } from '../navigation';
import { type Notes, shortNote } from '../notebook';
import { shortPlaceName } from '../places';
import { whereNext } from '../text';
import { TruckSign } from '../TruckSign';
import { Lane } from './Places';
import { Gone, Plan } from './Plan';
import { Split } from './Split';
import { Trouble } from './Trouble';

interface Props {
  address: Address;
  market: Market;
  /** Null until they are loaded. */
  notes: Notes | null;
  cities: City[];
  fleet: Truck[];
  /** Game hours per real hour. */
  speed: number;
  /** The server has accepted the order, for now or as the next load. */
  onDone: (order: Order, truck: Truck, isNext: boolean) => void;
}

/** The loads in the cities where the player has a truck, or soon will, and the plan for one of them. */
export function Freight({ address, market, notes, cities, fleet, speed, onDone }: Props) {
  const cityName = useCityName();
  const [sorting, setSorting] = useState<Sorting>('perKm');
  const [held, hold] = useHeld(market.byCity);
  const [pointed, setPointed] = useState<Look | null>(null);
  useEffect(() => () => setPointed(null), []); // like in useHeld
  const offer = useOffer(address.offer, market);
  const visible = [...market.visible];
  // A city that the last truck has left has nothing to show any more.
  const from = visible.find((c) => c === address.from);

  const order: Order | null = offer ? { freight: offer } : address.city !== undefined ? { to: address.city } : null;
  const isLoading = fleet.length === 0 || (!market.error && visible.some((c) => !market.byCity.has(c)));
  const list = (
    <>
      <div className="filters">
        <label>
          From{' '}
          <select value={from ?? ''} onChange={(e) => go({ ...address, from: e.target.value || undefined })}>
            <option value="">all my cities</option>
            {visible.map((c) => <option key={c} value={c}>{cityName(c)}</option>)}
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
      <div {...hold}>
        {(from ? [from] : visible).map((city) => (
          <CityLoads key={city} city={city} market={market} held={held} sorting={sorting} notes={notes} fleet={fleet} chosen={address.offer} from={from} onLight={setPointed}>
            {fleet.some((t) => t.cityId === city) && <Link to={{ panel: 'freight', isEmpty: true, from }} className="quiet" data-choice="empty">Drive empty to another city</Link>}
          </CityLoads>
        ))}
      </div>
    </>
  );
  return (
    <Split id="freight" list={list} about={order ? 'Trip plan' : 'Your trucks'} isChosen={address.offer !== undefined || address.isEmpty === true} hasOwnStart
      back={address.city !== undefined ? 'All cities' : 'All loads'}>
      {order && fleet.length > 0 ? (
        <Plan key={'to' in order ? order.to : order.freight.id} order={order} truckId={address.truck} fleet={fleet} notes={notes} speed={speed}
          isOpen={!offer || (market.byCity.get(offer.from)?.some((f) => f.id === offer.id) ?? true)}
          paid={'to' in order ? [...market.byCity.values()].flat().filter((f) => f.to === order.to) : []}
          onPlan={(o, truck) => go({ panel: 'freight', from, ...('to' in o ? { isEmpty: true, city: o.to } : { offer: o.freight.id }), truck })}
          onDone={onDone} onRefused={market.reload} />
      ) : address.offer !== undefined ? (
        <div className="scroll">{isLoading ? <p className="hint" role="status">Looking for this load…</p> : <Gone />}</div>
      ) : (
        <Start fleet={fleet} cities={cities} notes={notes} from={from} loads={(from ? [from] : visible).flatMap((c) => market.byCity.get(c) ?? [])} pointed={pointed} />
      )}
    </Split>
  );
}

/** The chosen load. It stays known after it has left the market, so that the plan can say so. */
function useOffer(id: number | undefined, market: Market): Offer | null {
  const last = useRef<Offer | null>(null);
  const found = id !== undefined && [...market.byCity.values()].flat().find((f) => f.id === id);
  if (found) last.current = found;
  return id !== undefined && last.current?.id === id ? last.current : null;
}

/** The lists stand still while the player points at them, so that nothing slips away. */
export function useHeld(byCity: Market['byCity']) {
  const [isHeld, setIsHeld] = useState(false);
  const held = useRef(byCity);
  if (!isHeld) held.current = byCity;
  useEffect(() => () => setIsHeld(false), []); // a panel that is hidden gets no more pointer events
  return [held.current, {
    onPointerEnter: () => setIsHeld(true), onPointerLeave: () => setIsHeld(false),
    onFocus: (e: FocusEvent) => setIsHeld(byKeyboard(e)), onBlur: () => setIsHeld(false),
  }] as const;
}

interface LoadsProps extends Pick<Props, 'market' | 'notes' | 'fleet'> {
  city: string;
  /** The lists as they are shown, see useHeld. */
  held: Market['byCity'];
  sorting: Sorting;
  /** The load whose plan is open. */
  chosen?: number;
  /** Stays in the address of each load. */
  from?: string;
  /** The load that the player points at. */
  onLight?: (l: Look | null) => void;
  children?: ReactNode;
}

/** The motorway distance board of a city. */
export function CityLoads({ city, market, held, sorting, notes, fleet, chosen, from, onLight, children }: LoadsProps) {
  const cityName = useCityName();
  const placeName = usePlaceName();
  const id = useId();
  const offers = held.get(city) ?? market.byCity.get(city);
  return (
    <section className="market" aria-labelledby={id}>
      <header>
        <h3 id={id}>{cityName(city)}</h3>
        {fleet.filter((t) => cityOf(t) === city).map((t) => {
          const place = placeName(placeOf(t));
          return (
            <p key={t.id}>
              <TruckSign number={t.number} /><span className="sr-only">Truck {t.number} </span>
              {t.trip ? `arrives ${clock(t.trip.arrivesAt)}` : 'is here'}{place !== null && `, ${shortPlaceName(place)}`}
            </p>
          );
        })}
      </header>
      {!offers && !market.error && <p className="hint" role="status">Looking for freight…</p>}
      {offers?.length === 0 && <p className="hint">Nothing to see here at the moment. Look again a little later.</p>}
      {offers && offers.length > 0 && (
        <ul className="board" aria-label={plural(offers.length, 'load')}>
          {sortFreight(offers, sorting, cityName).map((f) => {
            const isGone = market.byCity.get(city)?.every((o) => o.id !== f.id) ?? false;
            const content = (
              <>
                <span className="place">{cityName(f.to)}</span>
                <span className="far">{kilometres(f.meters)}</span>
                <span className="pay">{money(f.reward)}</span>
                <span className="cargo">{isGone ? 'No longer available' : `${cargoName(f.cargo)}, ${f.tonnes} t`}</span>
                <span className="rate">{perKm(payPerKm(f))}</span>
                <Lane load={f} />
                <span className="known">{notes && `${shortNote(notes.get(f.to))}${notes.has(f.to) ? ' there' : ''}`}</span>
              </>
            );
            return (
              <li key={f.id}>
                {isGone ? <span className="is-gone">{content}</span> : (
                  <Link to={{ panel: 'freight', offer: f.id, from }} data-choice={`offer-${f.id}`} aria-current={f.id === chosen || undefined} {...(onLight && lights(f, onLight))}>{content}</Link>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {children}
    </section>
  );
}

/** Beside the list, before the player has chosen a load: where the trucks are, and the trips without a load. */
function Start({ fleet, cities, notes, from, loads, pointed }: Pick<Props, 'fleet' | 'cities' | 'notes'> & { from?: string; loads: Offer[]; pointed: Look | null }) {
  const cityName = useCityName();
  const placeName = usePlaceName();
  const parked = fleet.filter((t) => t.cityId);
  const goals = cities.filter((c) => parked.some((t) => t.cityId !== c.id));
  return (
    <div className="scroll plan">
      <section className="plan-head for-loads">
        <h2>Choose a load to plan the trip</h2>
        <p className="hint">The plan shows the road, the costs and what is left for you. A truck on the road can already have its next load, and goes on by itself.</p>
        <ul className="where">
          {fleet.map((t) => <li key={t.id}><TruckSign number={t.number} /><span><span className="sr-only">Truck {t.number}: </span>{whereNext(t, cityName, placeName)}</span></li>)}
        </ul>
      </section>
      {goals.length > 0 ? (
        <section className="plan-facts to-cities">
          <h2>Drive empty to another city</h2>
          <p className="hint">You pay for this trip yourself, and you see the freight as soon as the truck is on its way. The notes are from earlier visits.</p>
          <ul className="places">
            {goals.map((c) => (
              <li key={c.id}>
                <Link to={{ panel: 'freight', isEmpty: true, city: c.id, from }} data-choice={`city-${c.id}`}>
                  {c.name} <abbr title={c.country === 'CZ' ? 'Czechia' : 'Germany'}>{c.country === 'CZ' ? 'CZ' : 'D'}</abbr>
                  {notes && <small>{shortNote(notes.get(c.id))}</small>}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : <p className="plan-facts hint">Empty trips start from a city, so they have to wait until a truck arrives.</p>}
      {loads.length > 0 && <div className="plan-side for-loads"><LoadsMap from={loads[0]!.from} loads={loads.filter((f) => f.from === (pointed?.from ?? loads[0]!.from))} pointed={pointed} /></div>}
    </div>
  );
}

/** The trucks that could go to a city now, for a player who looks at one without freight in sight. */
export function SendTruck({ city, fleet }: { city: string; fleet: Truck[] }) {
  const cityName = useCityName();
  const parked = fleet.filter((t) => t.cityId);
  const coming = fleet.filter((t) => t.next?.to === city);
  return (
    <>
      <p>Send a truck here to see its freight.</p>
      {coming.map((t) => <p key={t.id} className="hint">Truck {t.number} comes here with its next load.</p>)}
      {parked.map((t) => (
        <div key={t.id} className="empty-trip">
          <TruckSign number={t.number} />
          <p>Truck {t.number} waits in {cityName(t.cityId!)}.</p>
          <Link to={{ panel: 'freight', isEmpty: true, city, truck: t.id }} className="plain">Plan an empty trip here</Link>
        </div>
      ))}
      {fleet.length > 0 && parked.length === 0 && coming.length === 0 && <p className="hint">All your trucks are on the road. The next one that arrives can come here.</p>}
    </>
  );
}
