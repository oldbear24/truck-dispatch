import { type ReactNode, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Freight, Order, TrailerKind, Truck } from '../api';
import { useCityName, useNames } from '../cities';
import { type Fit, bestTruck, canTake, emptyFrom, fitOf, waitsForStep } from '../fleet';
import { clock, duration, money, perKm, roadText } from '../format';
import { FuelPart } from '../fuel/FuelPart';
import { goodsText, payPerKm, warnings } from '../freight';
import { useOrder } from '../hooks/useOrder';
import { type Drive, driveOf, mainMeters } from '../legs';
import { Link } from '../Link';
import { RoadMap } from '../map/RoadMap';
import { isLocal, listText, loadEnds, standsAt } from '../names';
import type { Notes } from '../notebook';
import { OnTheWay } from '../road/OnTheWay';
import { stopText, stopsOf } from '../road/stops';
import { endsAt, fitText } from '../text';
import { HeavyLine, HeavyNote, NoTrailerPart, riskText, Swap, TakeAlong, TakeThere, TrailerFact } from '../trailers/PlanParts';
import { marketText } from '../stop/later';
import { cityBeside } from '../cards/special';
import { WearLine } from '../care/CarePart';
import { Steps } from '../trailers/Steps';
import { LoadTags } from '../trailers/Tags';
import { isFree, useTrailers } from '../trailers/trailers';
import { calledIn } from '../trailers/words';
import { TruckSign, VehicleName } from '../TruckSign';
import { typeName } from '../vehicles';
import { ServiceChoice } from '../yards/ServicePart';
import { Far } from '../ferry/Far';
import { Breakdown, Due, isAnytime, resultName } from './Money';
import { Seen } from './Notebook';
import { Approach, Ends } from './Places';
import { Tachograph } from './Tachograph';

interface Props {
  order: Order;
  /** The truck that the player has chosen, if any. */
  truckId?: number;
  fleet: Truck[];
  /** Null until they are loaded. */
  notes: Notes | null;
  /** False when the offer is no longer on the market. */
  isOpen: boolean;
  /** Offers to the same place, for a truck that would drive empty. */
  paid: Freight[];
  speed: number;
  /** Changes what is planned, or which truck does it. */
  onPlan: (order: Order, truckId: number) => void;
  /** The server has accepted the order, for now or as a next load. */
  onDone: (order: Order, truck: Truck, isNext: boolean) => void;
  onRefused: () => void;
}

/** Everything about one trip before the truck leaves. */
export function Plan(props: Props) {
  const { order: wanted, truckId, fleet, notes, onPlan } = props;
  const cityName = useCityName();
  const names = useNames();
  const trailers = useTrailers();
  /** On an empty trip, the truck can take another trailer from where it stands. */
  const [take, setTake] = useState<{ truck: number; kind: TrailerKind } | null>(null);
  const freight = 'freight' in wanted ? wanted.freight : null;
  const [isSending, setIsSending] = useState(false);
  // Another truck may become a better choice, but the plan must not change under the player's hand.
  const [first] = useState(() => bestTruck(fleet, wanted, trailers)!.id);
  const truck = fleet.find((t) => t.id === truckId) ?? fleet.find((t) => t.id === first) ?? fleet[0]!;
  const kind = !freight && !wanted.fetch && take?.truck === truck.id ? take.kind : null;
  const order = useMemo((): Order => (kind && 'to' in wanted ? { to: wanted.to, trailer: kind } : wanted), [wanted, kind]);
  // The live connection can be faster than the answer to an order. Until then nothing here changes.
  const latest = useRef({ fits: new Map<number, Fit>(), isOpen: true });
  if (!isSending) latest.current = { fits: new Map(fleet.map((t) => [t.id, fitOf(t, order, trailers)])), isOpen: props.isOpen };
  const { fits, isOpen } = latest.current;
  const fit = fits.get(truck.id) ?? fitOf(truck, order, trailers);
  const from = freight?.from ?? truck.cityId;
  const stop = truck.at?.stop;
  const to = freight ? freight.to : (order as { to: string }).to;
  /** The city beside a special place, where the van just goes to see it. */
  const beside = freight ? null : cityBeside(to);
  const [foot, setFoot] = useState<HTMLElement | null>(null);
  const ends = freight && loadEnds(names, freight);
  // The others can never take this load, so nobody has to read about them.
  const choices = freight || order.fetch ? fleet.filter((t) => t.type === (freight?.vehicle ?? 'truck')) : beside !== null ? fleet.filter((t) => t.type === 'van') : fleet;
  const there = freight ? [] : trailers?.filter((t) => t.cityId === to && isFree(t)) ?? [];

  const sign = (
    <div className="sign">
      <h2>{ends?.to.name ?? cityName(to)}</h2>
      {freight && <Far meters={freight.meters} hasFerry={!!freight.ferry} />}
      <p className="detail">{[ends ? `from ${ends.from.name}` : stop ? `from ${stopText(stop)}` : from && `from ${standsAt(names, from, truck.placeId).name}`, freight ? `for a ${freight.vehicle}` : `in a ${truck.type}`, !freight && (order.fetch ? `to fetch ${calledIn(order.fetch)}` : 'without a load')].filter(Boolean).join(', ')}</p>
    </div>
  );
  if (!isOpen) return <div className="scroll">{sign}<Gone /></div>;
  return (
    <>
      <div className="scroll plan">
        <div className="plan-head">
          {sign}
          {notes && beside === null && !(freight && isLocal(freight)) && <Seen city={to} notes={notes} />}
          <fieldset className="choose-truck">
            <legend>{freight ? typeName[freight.vehicle] : 'Vehicle'}</legend>
            {choices.map((t) => (
              <label key={t.id}>
                <input type="radio" name="truck" className="sr-only" checked={t.id === truck.id} disabled={isSending} onChange={() => onPlan(order, t.id)} />
                <TruckSign number={t.number} type={t.type} />
                <span><b><VehicleName vehicle={t} /></b>: {fitText(fits.get(t.id) ?? fitOf(t, order, trailers), t, order, names)}</span>
              </label>
            ))}
          </fieldset>
          {!freight && !order.fetch && fit.kind === 'now' && <TakeAlong truck={truck} chosen={kind} isBusy={isSending} onChoose={(k) => setTake(k && { truck: truck.id, kind: k })} />}
          {truck.type === 'truck' && there.length > 0 && <TakeThere list={there} chosen={order.fetch ?? null} city={cityName(to)} isBusy={isSending} onChoose={(t) => onPlan({ to, ...(t && { fetch: t }) }, truck.id)} />}
        </div>
        {/* The server knows best whether there is a trailer, and where the nearest one stands. */}
        {canTake(fit) || fit.kind === 'noTrailer' ? <Trip key={`${truck.id}/${fit.kind}/${kind}`} {...props} order={order} truck={truck} freight={freight} fit={fit} foot={foot} isSending={isSending} onSending={setIsSending} /> : (
          <>
            <CannotTake isSight={beside !== null} fit={fit} truck={truck} freight={freight} hasOthers={choices.some((t) => t !== truck)} onPlan={onPlan} />
            {from && (freight || (from !== to && beside === null)) && <div className="plan-side"><RoadMap from={from} to={to} legs={freight ? [driveOf(freight)] : []} /></div>}
          </>
        )}
      </div>
      <div ref={setFoot} />
    </>
  );
}

/** The load that the player looks at has left the market. */
export function Gone() {
  return (
    <div className="empty">
      <p role="alert">This load is gone. Another company took it, or the offer ran out.</p>
      <Link to={{ panel: 'freight' }} className="action">Show other freight</Link>
    </div>
  );
}

interface TripProps extends Props {
  truck: Truck;
  freight: Freight | null;
  fit: Fit;
  /** Below the part that scrolls, so that the result stays in sight. */
  foot: HTMLElement | null;
  isSending: boolean;
  onSending: (on: boolean) => void;
}

/** The plan of the server for one truck, and the button that makes it happen. */
function Trip({ order, truck, freight, fit, paid, speed, foot, isSending, onSending, onPlan, onDone, onRefused }: TripProps) {
  const names = useNames();
  const goal = freight ? freight.to : (order as { to: string }).to;
  const beside = freight ? null : cityBeside(goal);
  const isNext = fit.kind === 'next' || (fit.kind === 'noTrailer' && fit.isNext);
  const isFar = emptyFrom(fit) !== null;
  const { quote, error, isRefused, lacks, reload, send, fuel, chooseFuel, isServiceIn, chooseService, isServiceChosen, isChanging, lostFuel } = useOrder({ order, truck, isNext, isSending, onSending, onDone, onRefused });
  const warned = quote && !isRefused ? warnings(quote, !freight) : [];
  // Until the server has answered, only the road of the load is known.
  const legs: Drive[] = quote?.legs ?? (freight ? [driveOf(freight)] : []);
  const stops = stopsOf(quote?.segments);
  const market = quote && marketText(quote, Date.now());
  const instead = freight ? [] : paid.filter((f) => f.from === truck.cityId && f.vehicle === truck.type);

  const actions: ReactNode = (
    <div className="actions">
      {lacks ? <NoTrailerPart lacks={lacks} truck={truck} onFetch={(t) => onPlan(freight ? { freight, fetch: t } : { to: t.cityId!, fetch: t }, truck.id)} /> : error && <p className="notice" role="alert">{error.message}</p>}
      {quote && !isRefused && <HeavyLine quote={quote} />}
      {warned.length > 0 && <div className="notice">{warned.map((w) => <p key={w}>{w}</p>)}</div>}
      {isRefused && !lacks && <Link to={{ panel: 'freight' }} className="action">Show other freight</Link>}
      {!isRefused && (!quote || isChanging) && error && <button type="button" className="action" onClick={reload}>Plan again</button>}
      {!isRefused && (quote || !error) && (
        <div className="result">
          {quote && <p className={quote.profit < 0 ? 'is-bad' : undefined}><span>{resultName(quote.profit)}</span>{money(quote.profit)}</p>}
          <button type="button" className="action" disabled={!quote} aria-disabled={isSending || isChanging} onClick={send}>
            {isNext ? `Book for ${truck.name}` : !freight && order.fetch ? `Fetch ${calledIn(order.fetch)}` : freight ? `Send ${truck.name}` : `Drive ${truck.name} empty`}{riskText(freight, quote)}
          </button>
        </div>
      )}
    </div>
  );

  return (
    <>
      <div className="plan-facts">
        {isNext && (
          <p className="by-itself">
            {truck.name} {truck.next ? 'already has a next load' : waitsForStep(truck) ? 'has a plan already' : 'is still on the road'}. This trip starts by itself {quote ? <>at <b>{clock(quote.departsAt)}</b></> : 'later'}, right after the {truck.type} arrives {endsAt(truck, names)}. You do not have to be here.
          </p>
        )}
        {fit.kind === 'now' && truck.driver && truck.driver.readyAt > Date.now() && <p className="by-itself">{truck.driver.name} can start at <b>{clock(truck.driver.readyAt)}</b>.</p>}
        {freight?.lineLoad !== undefined && <p className="by-itself">This load belongs to an order for your {freight.vehicle === 'van' ? 'plane' : 'train'}. It pays nothing itself, so this trip shows a loss. The order pays for all of it when its last load is delivered.</p>}
        {!isRefused && quote && <HeavyNote quote={quote} />}
        {quote?.fetches ? <Steps quote={quote} load={freight} /> : !isRefused && quote && <Swap trailer={quote.trailer} city={quote.from} />}
        {!quote?.fetches && <Approach legs={legs}>The load waits there. {isFar ? 'Nobody pays for this drive, but it costs as much as any other. The numbers below include it.' : 'Nobody pays for this short drive, so the trip costs a little more.'}</Approach>}
        {quote && <WearLine wear={quote.wear} truck={truck} speed={speed} />}
        {beside !== null ? <p className="hint">Without a special load, there is no postcard.</p> : market && <p className="hint">{market}</p>}
        {quote && <OnTheWay {...quote} speed={speed} />}
        <dl className="load">
          {freight && <><dt>Cargo</dt><dd>{goodsText(freight.cargo, freight.tonnes)}<LoadTags load={freight} /></dd></>}
          {quote && !quote.trailer?.takes && !freight && <TrailerFact trailer={quote.trailer} />}
          <Ends legs={legs} />
          {quote && (
            <>
              {!freight && <><dt>Distance</dt><dd>{roadText(mainMeters(quote.legs), !!quote.ferries?.length)}</dd></>}
              <dt>Takes</dt><dd>{duration(quote.arrivesAt - quote.departsAt)} with all stops</dd>
              {stops.length > 0 && <><dt>{stops.length === 1 ? 'Stop' : 'Stops'}</dt><dd>{listText(stops.map(stopText))}</dd></>}
              <dt>Arrives</dt><dd>{clock(quote.arrivesAt)}</dd>
            </>
          )}
          {freight && <><dt>Deliver by</dt><dd>{quote ? <Due dueAt={freight.dueAt} arrivesAt={quote.arrivesAt} /> : isAnytime(freight.dueAt, Date.now()) ? 'No hurry' : clock(freight.dueAt)}</dd></>}
        </dl>
        {!quote && !error && <p className="hint" role="status">Planning the road…</p>}
        {/* The very first trip is only around the corner, and there is enough to learn. */}
        {quote && !isRefused && !freight?.training && <FuelPart quote={quote} chosen={fuel} isBusy={isChanging || isSending} lost={lostFuel} onChoose={chooseFuel} />}
        {quote && !isRefused && <ServiceChoice quote={quote} truck={truck} speed={speed} isIn={isServiceIn} isChosen={isServiceChosen} isBusy={isChanging || isSending} onChoose={chooseService} />}
        {instead.length > 0 && (
          <div className="paid">
            <h3>Or get paid for the same trip</h3>
            {instead.map((f) => (
              <button key={f.id} type="button" className="plain" onClick={() => onPlan({ freight: f }, truck.id)}>
                {goodsText(f.cargo, f.tonnes)}: {money(f.reward)}, {perKm(payPerKm(f))}
              </button>
            ))}
          </div>
        )}
        {quote && <Breakdown caption={freight ? 'What this trip earns' : 'What this trip costs'} reward={freight?.reward ?? null} penalty={quote.penalty} costs={quote.costs} profit={quote.profit} />}
      </div>
      <div className="plan-side">
        <RoadMap from={freight?.from ?? truck.cityId ?? ''} fromStop={truck.at?.stop} to={beside ?? goal} legs={legs} plan={quote ?? undefined} />
        {quote && <Tachograph segments={quote.segments} legs={quote.legs} fuel={quote.fuel} speed={speed} />}
      </div>
      {foot && createPortal(actions, foot)}
    </>
  );
}

/** The truck cannot do this from where it is. */
function CannotTake({ isSight, fit, truck, freight, hasOthers, onPlan }: { fit: Fit; truck: Truck; freight: Freight | null; hasOthers: boolean; /** The van just goes to see a special place. */ isSight: boolean } & Pick<Props, 'onPlan'>) {
  const cityName = useCityName();
  const name = truck.name;
  if (fit.kind === 'away' && freight) {
    return (
      <div className="plan-facts empty">
        <p>{name} waits {truck.at ? `at ${stopText(truck.at.stop)}` : `in ${cityName(fit.city)}`}, but this load is in {cityName(freight.from)}. It has to drive there first, without pay.{hasOthers && ` Or choose another ${truck.type}.`}</p>
        <button type="button" className="action" onClick={() => onPlan({ to: freight.from }, truck.id)}>Plan the empty trip</button>
      </div>
    );
  }
  const reasons: Partial<Record<Fit['kind'], string>> = {
    loaded: `${name} waits at the road with a load. Let it drive on, or give the load up first.`,
    taken: `${name} already has two next loads. Wait until the ${truck.type} has started one of them, or cancel one.`,
    elsewhere: `${name} is on its way to another city, so it cannot pick up this load.`,
    onRoad: `${name} is on the road. Only paid loads can be booked ahead, not empty trips.`,
    there: `${name} is already ${isSight ? 'there' : 'in this city'}.`,
    away: `${name} is not in the city beside this place, and no van knows the way from further away.`,
    noDriver: `Nobody drives ${name}. Choose a driver first.`,
    wrongType: freight ? `${name} is a ${truck.type}, and this load is for a ${freight.vehicle}.` : '',
  };
  return (
    <div className="plan-facts empty">
      <p>{reasons[fit.kind]}{hasOthers ? ` ${fit.kind === 'noDriver' ? 'Or choose' : 'Choose'} ${fit.kind === 'wrongType' ? `a ${fit.needs}` : 'another vehicle'}.` : fit.kind === 'wrongType' && ` You do not have a ${fit.needs}.`}</p>
      {fit.kind === 'noDriver' && <Link to={{ panel: 'trucks', truck: truck.id }} className="action">Choose a driver</Link>}
      {(fit.kind === 'taken' || fit.kind === 'loaded') && <Link to={{ panel: 'trucks', truck: truck.id }} className="plain">Show {truck.name}</Link>}
    </div>
  );
}
