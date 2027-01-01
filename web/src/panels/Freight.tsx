import { type FocusEvent, type ReactNode, useContext, useEffect, useId, useRef, useState } from 'react';
import type { City, Freight as Offer, Order, Truck, VehicleType } from '../api';
import type { Address } from '../address';
import { EventTag } from '../almanac/EventTag';
import { useClosedText } from '../border/borders';
import { Cities, isNotOpen, useCityName, useNames, usePlaceName } from '../cities';
import { countryOf } from '../country';
import { usePostcards } from '../cards/postcards';
import { isSpecial } from '../cards/special';
import { fitOf, emptyGoals, endOf, stepsOf, waitsForStep } from '../fleet';
import { clock, kilometres, money, perKm, plural } from '../format';
import { type Sorting, goodsText, payPerKm, sortFreight } from '../freight';
import type { Market } from '../hooks/useMarket';
import type { Line, Lines } from '../lines/api';
import { LineFreight, tabsOf, toOrders } from '../lines/LineFreight';
import { kindOf, laneOf } from '../lines/words';
import { Link } from '../Link';
import { Icon } from '../Icon';
import { type Look, byKeyboard, lights } from '../map/look';
import { LoadsMap } from '../map/RoadMap';
import { isLocal, listText, loadEnds } from '../names';
import { go } from '../navigation';
import { type Notes, shortNote } from '../notebook';
import { shortPlaceName } from '../places';
import { vansText } from '../stop/Stopped';
import { endsAt, whereNext } from '../text';
import { LoadTags, OtherLoads } from '../trailers/Tags';
import { isForOthers, isFree, useTrailers } from '../trailers/trailers';
import { TruckSign, VehicleName } from '../TruckSign';
import { firstType, typeName, typesOf } from '../vehicles';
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
  /** The server has accepted the order, for now or as a next load. */
  onDone: (order: Order, truck: Truck, isNext: boolean) => void;
  /** Own trains, planes and boats. Null where the server has none. */
  lines?: Lines | null;
  now: number;
}

/** The loads in the cities where the player has a truck, or soon will, and the plan for one of them. */
export function Freight(props: Props) {
  const { address, market, fleet, lines = null, now } = props;
  const vehicle = useVehicleType(address.line ? undefined : address.vehicle, fleet);
  const line = address.line && lines?.lines.find((l) => l.id === address.line);
  const tabs = (chosen: VehicleType | Line['id']) => <TypeSwitch market={market} fleet={fleet} chosen={chosen} lines={lines} onChoose={(v) => go({ panel: 'freight', from: address.from, vehicle: v })} />;
  if (lines && line) return <LineFreight lines={lines} line={line} chosen={address.order} fleet={fleet} now={now} tabs={tabs(line.id)} />;
  return <RoadFreight {...props} tabs={tabs(vehicle)} />;
}

function RoadFreight({ address, market, notes, cities, fleet, speed, onDone, tabs }: Props & { tabs: ReactNode }) {
  const cityName = useCityName();
  const [sorting, setSorting] = useState<Sorting>('perKm');
  const [held, hold] = useHeld(market.byCity);
  const [pointed, setPointed] = useState<Look | null>(null);
  useEffect(() => () => setPointed(null), []); // like in useHeld
  const offer = useOffer(address.offer, market);
  const vehicle = useVehicleType(offer?.vehicle ?? address.vehicle, fleet);
  const own = fleet.filter((t) => t.type === vehicle);
  const visible = [...market.visible];
  // A city that the last truck has left has nothing to show any more.
  const from = visible.find((c) => c === address.from);

  const wanted = useTrailers()?.find((t) => t.id === address.fetch && isFree(t));
  const fetch = wanted && (offer || wanted.cityId === address.city) ? { fetch: wanted } : {};
  const order: Order | null = offer ? { freight: offer, ...fetch } : address.city !== undefined ? { to: address.city, ...fetch } : null;
  /** Where a vehicle can load without driving there empty first. */
  const has = (city: string) => own.some((t) => endOf(t).city === city);
  /** What only others can take, or only after an empty drive. */
  const others = from ? [] : visible.filter((c) => !has(c) && market.byCity.get(c)?.some((f) => f.vehicle === vehicle));
  const cityLoads = (city: string) => (
    <CityLoads key={city} city={city} vehicle={vehicle} market={market} held={held} sorting={sorting} notes={notes} fleet={fleet} chosen={address.offer} from={from} onLight={setPointed}>
      {own.filter((t) => t.cityId === city && !waitsForStep(t)).slice(0, 1).map((t) => (
        <Link key={t.id} to={{ panel: 'freight', isEmpty: true, from, vehicle }} className="quiet" data-choice="empty">Drive empty to another city</Link>
      ))}
    </CityLoads>
  );
  const isLoading = fleet.length === 0 || (!market.error && visible.some((c) => !market.byCity.has(c)));
  const list = (
    <>
      {tabs}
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
        {(from ? [from] : visible.filter(has)).map(cityLoads)}
        {others.length > 0 && (
          <details className="out-of-reach">
            <summary>{vehicle === 'truck' && own.length > 0 ? 'After an empty drive' : `Where no ${vehicle} of yours can load`} ({plural(others.length, 'city', 'cities')})</summary>
            {vehicle === 'van' && <p className="hint">{vansText}</p>}
            {others.map(cityLoads)}
          </details>
        )}
      </div>
    </>
  );
  return (
    <Split id="freight" list={list} about={order ? 'Trip plan' : 'Your vehicles'} isChosen={address.offer !== undefined || address.isEmpty === true} hasOwnStart
      back={address.city !== undefined ? 'All cities' : 'All loads'}>
      {order && fleet.length > 0 ? (
        <Plan key={`${'to' in order ? order.to : order.freight.id} ${order.fetch?.id}`} order={order} truckId={address.truck} fleet={fleet} notes={notes} speed={speed}
          isOpen={!offer || (market.byCity.get(offer.from)?.some((f) => f.id === offer.id) ?? true)}
          paid={'to' in order ? [...market.byCity.values()].flat().filter((f) => (isSpecial(order.to) ? f.toPlace : f.to) === order.to) : []}
          onPlan={(o, truck) => go({ panel: 'freight', from, vehicle: fleet.find((t) => t.id === truck)?.type, ...('to' in o ? { isEmpty: true, city: o.to } : { offer: o.freight.id }), truck, fetch: o.fetch?.id })}
          onDone={onDone} onRefused={market.reload} />
      ) : address.offer !== undefined ? (
        <div className="scroll">{isLoading ? <p className="hint" role="status">Looking for this load…</p> : <Gone />}</div>
      ) : (
        <Start fleet={own} vehicle={vehicle} cities={cities} notes={notes} from={from} pointed={pointed}
          loads={(from ? [from] : visible.filter(has)).flatMap((c) => market.byCity.get(c)?.filter((f) => f.vehicle === vehicle) ?? [])} />
      )}
    </Split>
  );
}

/** Truck loads or van loads, with the number that the player can take. */
export function TypeSwitch({ market, fleet, chosen, lines = null, onChoose }: { market: Market; fleet: Truck[]; chosen: VehicleType | Line['id']; /** Only where orders of trains, planes and boats can be shown. */ lines?: Lines | null; onChoose: (v: VehicleType) => void }) {
  const name = useId(); // it is in two panels, and the hidden one must not lose its choice
  const own = tabsOf(lines);
  const kinds = (['train', 'plane', 'boat'] as const).flatMap((kind) => { const all = own.filter((l) => l.kind === kind); return all.length ? [{ kind, all }] : []; });
  const names = useNames();
  const here = kinds.find((k) => k.all.some((l) => l.id === chosen));
  if (typesOf(fleet).length < 2 && !own.length) return lines ? <FirstLine /> : null;
  return (
    <>
    <fieldset className={own.length ? 'type-switch has-lines' : 'type-switch'}>
      <legend className="sr-only">Loads for</legend>
      {typesOf(fleet).map((v) => {
        const count = [...market.usable.values()].flat().filter((f) => f.vehicle === v).length;
        return (
          <label key={v}>
            <input type="radio" name={name} className="sr-only" checked={v === chosen} onChange={() => onChoose(v)} />
            <Icon name={v === 'van' ? 'van' : 'trucks'} />
            <span>{typeName[v]} loads</span>
            <b aria-label={plural(count, 'load')}>{count}</b>
          </label>
        );
      })}
      {kinds.map(({ kind, all }) => {
        const count = all.reduce((sum, l) => sum + l.offers.length, 0);
        return (
          <label key={kind} className="is-line">
            <input type="radio" name={name} className="sr-only" checked={here?.kind === kind} onChange={() => go(toOrders(all[0]!.id))} />
            <Icon name={kindOf[kind].icon} />
            <span>{kindOf[kind].name}</span>
            <b aria-label={plural(count, 'order')}>{count}</b>
          </label>
        );
      })}
    </fieldset>
    {here && here.all.length > 1 && (
      <fieldset className="type-switch of-lines">
        <legend className="sr-only">Lines for your {kindOf[here.kind].low}s</legend>
        {here.all.map((l) => (
          <label key={l.id}>
            <input type="radio" name={`${name}-line`} className="sr-only" checked={l.id === chosen} onChange={() => go(toOrders(l.id))} />
            <span>{laneOf(l, names)}</span>
            <b aria-label={plural(l.offers.length, 'order')}>{l.offers.length}</b>
          </label>
        ))}
      </fieldset>
    )}
    {lines && !own.length && <FirstLine />}
    </>
  );
}

/** For somebody who has no train, plane or boat yet: where to get one. */
function FirstLine() {
  return <Link to={{ panel: 'trucks', isDealer: true }} className="quiet with-icon first-line"><Icon name="rail" />Trains, planes and boats carry freight, too</Link>;
}

/** The chosen load. It stays known after it has left the market, so that the plan can say so. */
export function useOffer(id: number | undefined, market: Market): Offer | null {
  const last = useRef<Offer | null>(null);
  const found = id !== undefined && [...market.byCity.values()].flat().find((f) => f.id === id);
  if (found) last.current = found;
  return id !== undefined && last.current?.id === id ? last.current : null;
}

/** Loads for trucks and for vans are never in one list. The switch stays where it was until the player or the address changes it. */
export function useVehicleType(wanted: VehicleType | undefined, fleet: Truck[]): VehicleType {
  const [last, setLast] = useState<VehicleType | null>(null);
  const vehicle = wanted ?? last ?? firstType(fleet);
  if (fleet.length > 0 && vehicle !== last) setLast(vehicle);
  return vehicle;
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
  /** Only loads for this type. */
  vehicle: VehicleType;
  /** Instead of the name of the city. */
  title?: string;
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
export function CityLoads({ city, vehicle, title, market, held, sorting, notes, fleet, chosen, from, onLight, children }: LoadsProps) {
  const cityName = useCityName();
  const placeName = usePlaceName();
  const names = useNames();
  const id = useId();
  const offers = (held.get(city) ?? market.byCity.get(city))?.filter((f) => f.vehicle === vehicle);
  const trailers = useTrailers();
  const here = fleet.filter((t) => t.type === vehicle && endOf(t).city === city);
  const lineOf = (f: Offer) => {
    const isGone = market.byCity.get(city)?.every((o) => o.id !== f.id) ?? false;
    // In one city, there is nothing in the notebook, but it matters where the vehicle stands.
    const near = isLocal(f) ? here.find((t) => endOf(t).place === f.fromPlace) : undefined;
    const known = f.training ? 'Your grandfather promised them' : isLocal(f) ? near && `${near.name} ${near.trip ? 'arrives' : 'stands'} at this load`
      : notes && `${shortNote(notes.get(f.to))}${notes.has(f.to) ? ' there' : ''}`;
    const content = (
      <>
        <span className="place">{loadEnds(names, f).to.name}</span>
        <span className="far">{kilometres(f.meters)}</span>
        <span className="pay">{money(f.reward)}</span>
        <span className="cargo">{isGone ? 'No longer available' : goodsText(f.cargo, f.tonnes)}{f.event && <EventTag event={f.event} />}{!isGone && <LoadTags load={f} />}</span>
        <span className="rate">{f.lineLoad !== undefined ? (f.vehicle === 'van' ? 'Your plane' : 'Your train') : !f.training && perKm(payPerKm(f))}</span>
        <Lane load={f} />
        {(known || !isLocal(f)) && <span className={near ? 'known is-near' : 'known'}>{known}</span>}
      </>
    );
    return (
      <li key={f.id}>
        {isGone ? <span className="is-gone">{content}</span> : (
          <Link to={{ panel: 'freight', offer: f.id, from, vehicle }} data-choice={`offer-${f.id}`} aria-current={f.id === chosen || undefined} {...(onLight && lights(f, onLight))}>{content}</Link>
        )}
      </li>
    );
  };
  const sorted = offers && sortFreight(offers, sorting, (f) => loadEnds(names, f).to.name);
  // What an own train or plane has brought or needs earns nothing by itself. It gets a list of its own, or it would hide the loads that pay.
  const ofLines = sorted?.filter((f) => f.lineLoad !== undefined) ?? [];
  const [own, others] = [false, true].map((is) => sorted?.filter((f) => f.lineLoad === undefined && isForOthers(f, trailers) === is) ?? []) as [Offer[], Offer[]];
  return (
    <section className="market" aria-labelledby={id}>
      <header>
        <h3 id={id}>{title ?? cityName(city)}</h3>
        {here.map((t) => {
          const { place: id, at } = endOf(t);
          const place = placeName(id);
          return (
            <p key={t.id}>
              <TruckSign number={t.number} type={t.type} />
              <span><VehicleName vehicle={t} /> {t.trip || waitsForStep(t) ? `arrives ${clock(at)}` : 'is here'}{place !== null && `, ${shortPlaceName(place)}`}</span>
            </p>
          );
        })}
      </header>
      {!offers && !market.error && <p className="hint" role="status">Looking for freight…</p>}
      {offers?.length === 0 && <p className="hint">Nothing to see here at the moment. Look again a little later.</p>}
      {offers && offers.length > ofLines.length && own.length === 0 && <p className="hint">Nothing for your trailers at the moment.</p>}
      {own.length > 0 && <ul className="board" aria-label={plural(own.length, `${vehicle} load`)}>{own.map(lineOf)}</ul>}
      {ofLines.length > 0 && (
        <details className="of-lines" open={ofLines.some((f) => f.id === chosen) || undefined}>
          <summary>{plural(ofLines.length, 'load')} of your own {vehicle === 'van' ? 'planes' : 'trains and boats'}</summary>
          <p className="hint">The order pays for them at the end, and not the trip. A hired {vehicle} can take them, too.</p>
          <ul className="board">{ofLines.map(lineOf)}</ul>
        </details>
      )}
      <OtherLoads kinds={others.map((f) => f.trailer!)} count={others.length} isOpen={others.some((f) => f.id === chosen)}><ul className="board">{others.map(lineOf)}</ul></OtherLoads>
      {children}
    </section>
  );
}

/** So many cities are shown at once. An empty trip costs money, so nobody wants to go far. */
const nearest = 8;

/** Beside the list, before the player has chosen a load: where the vehicles of one type are, and the trips without a load. */
function Start({ fleet, vehicle, cities, notes, from, loads, pointed }: Pick<Props, 'fleet' | 'cities' | 'notes'> & { vehicle: VehicleType; from?: string; loads: Offer[]; pointed: Look | null }) {
  const names = useNames();
  const parked = fleet.filter((t) => (t.cityId && !waitsForStep(t)) || (t.at && !t.at.load));
  const late = parked.filter((t) => (t.own?.looksLaterUntil ?? 0) > Date.now());
  const goals = emptyGoals(cities.filter((c) => !isNotOpen(c)), parked);
  const { places, data } = usePostcards();
  const sights = places.flatMap((p) => { const van = parked.find((t) => fitOf(t, { to: p.id }).kind === 'now'); return van ? [{ ...p, van }] : []; });
  const closed = cities.filter(isNotOpen);
  const closedText = useClosedText();
  const goal = ({ city: c, truck }: (typeof goals)[number]) => (
    <li key={c.id}>
      <Link to={{ panel: 'freight', isEmpty: true, city: c.id, from, vehicle, truck: truck.id }} data-choice={`city-${c.id}`}>
        {c.name} <abbr title={countryOf(c.country).name}>{countryOf(c.country).sign}</abbr>
        {notes && <small>{shortNote(notes.get(c.id))}</small>}
      </Link>
    </li>
  );
  return (
    <div className="scroll plan">
      <section className="plan-head for-loads">
        <h2>Choose a load to plan the trip</h2>
        <p className="hint">The plan shows the road, the costs and what is left for you. A {vehicle} on the road can already have {fleet.some((t) => t.steps) ? 'three' : 'two'} next loads, and goes on by itself.{vehicle === 'truck' && ' A truck can also fetch a load from another city that you see, but nobody pays for the way there.'}</p>
        <ul className="where">
          {fleet.map((t) => <li key={t.id}><TruckSign number={t.number} type={t.type} /><span><b><VehicleName vehicle={t} /></b>: {whereNext(t, names)}</span></li>)}
        </ul>
      </section>
      {goals.length > 0 ? (
        <section className="plan-facts to-cities">
          {sights.length > 0 && (
            <>
              <h2>Special places</h2>
              <ul className="places">
                {sights.map((p) => (
                  <li key={p.id}>
                    <Link to={{ panel: 'freight', isEmpty: true, city: p.id, from, vehicle, truck: p.van.id }} data-choice={`city-${p.id}`}>
                      {p.name} <abbr title={countryOf(p.country).name}>{countryOf(p.country).sign}</abbr>
                      <small>{data?.closed.some((c) => c.place === p.id) ? 'Closed in winter' : data?.cards.some((c) => c.place === p.id) ? 'You have its postcard' : 'Only for vans'}</small>
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
          <h2>Drive empty to another city</h2>
          <p className="hint">You pay for this trip yourself, and you see the freight as soon as the {vehicle} is on its way{late.length > 0 && `, but a little later with ${listText(late.map((t) => t.name))}`}. The nearest cities come first, and the notes are from earlier visits.</p>
          <ul className="places">
            {goals.slice(0, nearest).map(goal)}
          </ul>
          {goals.length > nearest && (
            <details>
              <summary>{plural(goals.length - nearest, 'city', 'cities')} further away</summary>
              <ul className="places">{goals.slice(nearest).map(goal)}</ul>
            </details>
          )}
          {closed.length > 0 && <p className="hint">{closedText(closed)}</p>}
        </section>
      ) : <p className="plan-facts hint">Empty trips start from a city, so they have to wait until a {vehicle} arrives.</p>}
      {loads.length > 0 && <div className="plan-side for-loads"><LoadsMap from={loads[0]!.from} loads={loads.filter((f) => f.from === (pointed?.from ?? loads[0]!.from))} pointed={pointed} /></div>}
    </div>
  );
}

/** The vehicles that could go to a city now, for a player who looks at one without freight in sight. */
export function SendTruck({ city, fleet }: { city: string; fleet: Truck[] }) {
  const names = useNames();
  const parked = fleet.filter((t) => (t.cityId && !waitsForStep(t)) || (t.at && !t.at.load));
  const coming = fleet.filter((t) => stepsOf(t).some((l) => l.to === city));
  const there = useContext(Cities).get(city);
  const closedText = useClosedText();
  if (isNotOpen(there)) return <p>{closedText([there!])} You can send vehicles here when it is open.</p>;
  return (
    <>
      <p>Send a truck or a van here to see the freight.</p>
      {coming.map((t) => <p key={t.id} className="hint"><VehicleName vehicle={t} /> comes here {stepsOf(t).some((s) => s.to === city && s.kind === 'load') ? 'with its next load' : 'by its plan'}.</p>)}
      {parked.map((t) => (
        <div key={t.id} className="empty-trip">
          <TruckSign number={t.number} type={t.type} />
          <p><VehicleName vehicle={t} /> waits {endsAt(t, names)}.</p>
          <Link to={{ panel: 'freight', isEmpty: true, city, truck: t.id }} className="plain">Plan an empty trip here</Link>
        </div>
      ))}
      {fleet.length > 0 && parked.length === 0 && coming.length === 0 && <p className="hint">All your vehicles are on the road. The next one that arrives can come here.</p>}
    </>
  );
}
