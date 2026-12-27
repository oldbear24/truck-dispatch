import { type ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { type Freight, type Order, Refused, type Truck, bookNext, getQuote, newKey, sendTruck } from '../api';
import { useCityName } from '../cities';
import { type Fit, bestTruck, canTake, fitOf } from '../fleet';
import { clock, duration, kilometres, money, perKm } from '../format';
import { cargoName, payPerKm, warnings } from '../freight';
import { useLoaded } from '../hooks/useLoaded';
import { type Drive, driveOf, mainMeters } from '../legs';
import { Link } from '../Link';
import { RoadMap } from '../map/RoadMap';
import type { Notes } from '../notebook';
import { fitText } from '../text';
import { TruckSign } from '../TruckSign';
import { Breakdown, Due, resultName } from './Money';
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
  /** The server has accepted the order, for now or as the next load. */
  onDone: (order: Order, truck: Truck, isNext: boolean) => void;
  onRefused: () => void;
}

/** Everything about one trip before the truck leaves. */
export function Plan(props: Props) {
  const { order, truckId, fleet, notes, onPlan } = props;
  const cityName = useCityName();
  const freight = 'freight' in order ? order.freight : null;
  const [isSending, setIsSending] = useState(false);
  // Another truck may become a better choice, but the plan must not change under the player's hand.
  const [first] = useState(() => bestTruck(fleet, order)!.id);
  // The live connection can be faster than the answer to an order. Until then nothing here changes.
  const latest = useRef({ fits: new Map<number, Fit>(), isOpen: true });
  if (!isSending) latest.current = { fits: new Map(fleet.map((t) => [t.id, fitOf(t, order)])), isOpen: props.isOpen };
  const { fits, isOpen } = latest.current;
  const truck = fleet.find((t) => t.id === truckId) ?? fleet.find((t) => t.id === first) ?? fleet[0]!;
  const fit = fits.get(truck.id) ?? fitOf(truck, order);
  const from = freight?.from ?? truck.cityId;
  const to = freight ? freight.to : (order as { to: string }).to;
  const [foot, setFoot] = useState<HTMLElement | null>(null);

  const sign = (
    <div className="sign">
      <h2>{cityName(to)}</h2>
      {freight && <p className="distance">{kilometres(freight.meters)}</p>}
      <p className="detail">{[from && `from ${cityName(from)}`, !freight && 'without a load'].filter(Boolean).join(', ')}</p>
    </div>
  );
  if (!isOpen) return <div className="scroll">{sign}<Gone /></div>;
  return (
    <>
      <div className="scroll plan">
        <div className="plan-head">
          {sign}
          {notes && <Seen city={to} notes={notes} />}
          <fieldset className="choose-truck">
            <legend>Truck</legend>
            {fleet.map((t) => (
              <label key={t.id}>
                <input type="radio" name="truck" className="sr-only" checked={t.id === truck.id} disabled={isSending} onChange={() => onPlan(order, t.id)} />
                <TruckSign number={t.number} />
                <span className="sr-only">Truck {t.number}, </span>
                <span>{fitText(fits.get(t.id) ?? fitOf(t, order), t, order, cityName)}</span>
              </label>
            ))}
          </fieldset>
        </div>
        {canTake(fit) ? <Trip key={`${truck.id}/${fit.kind}`} {...props} truck={truck} freight={freight} fit={fit} foot={foot} isSending={isSending} onSending={setIsSending} /> : (
          <>
            <CannotTake fit={fit} truck={truck} freight={freight} hasOthers={fleet.length > 1} onPlan={onPlan} />
            {from && from !== to && <div className="plan-side"><RoadMap from={from} to={to} legs={freight ? [driveOf(freight)] : []} /></div>}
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
  const cityName = useCityName();
  const isNext = fit.kind === 'next';
  // Refreshed every minute, because a player who waits delivers later.
  const { data: quote, error: noQuote, reload } = useLoaded(() => getQuote(truck.id, order, isNext));
  // One key per plan: sending it twice still starts only one trip.
  const [key] = useState(newKey);
  const [notSent, setNotSent] = useState<Error | null>(null);
  const error = notSent ?? noQuote;
  const isRefused = error instanceof Refused;
  const warned = quote && !isRefused ? warnings(quote, !freight) : [];
  // Until the server has answered, only the road of the load is known.
  const legs: Drive[] = quote?.legs ?? (freight ? [driveOf(freight)] : []);
  const instead = freight ? [] : paid.filter((f) => f.from === truck.cityId);
  useEffect(() => { if (isRefused) onRefused(); }, [isRefused, onRefused]);

  const send = async () => {
    if (isSending) return;
    onSending(true);
    setNotSent(null);
    try {
      if (freight && isNext) await bookNext(truck.id, freight.id, key);
      else await sendTruck(truck.id, order, key);
      onDone(order, truck, isNext);
    } catch (e) {
      setNotSent(e instanceof Error ? e : new Error(String(e)));
      onSending(false);
    }
  };

  const actions: ReactNode = (
    <div className="actions">
      {error && <p className="notice" role="alert">{error.message}</p>}
      {warned.length > 0 && <div className="notice">{warned.map((w) => <p key={w}>{w}</p>)}</div>}
      {isRefused && <Link to={{ panel: 'freight' }} className="action">Show other freight</Link>}
      {!isRefused && !quote && error && <button type="button" className="action" onClick={reload}>Plan again</button>}
      {!isRefused && (quote || !error) && (
        <div className="result">
          {quote && <p className={quote.profit < 0 ? 'is-bad' : undefined}><span>{resultName(quote.profit)}</span>{money(quote.profit)}</p>}
          <button type="button" className="action" disabled={!quote} aria-disabled={isSending} onClick={send}>
            {isNext ? `Book for truck ${truck.number}` : freight ? `Send truck ${truck.number}` : `Drive truck ${truck.number} empty`}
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
            Truck {truck.number} is still on the road. This trip starts by itself {quote ? <>at <b>{clock(quote.departsAt)}</b></> : 'later'}, right after the truck arrives in {cityName(freight!.from)}. You do not have to be here.
          </p>
        )}
        <Approach legs={legs}>The load waits there. Nobody pays for this short drive, so the trip costs a little more.</Approach>
        <dl className="load">
          {freight && <><dt>Cargo</dt><dd>{cargoName(freight.cargo)}, {freight.tonnes} t</dd></>}
          <Ends legs={legs} />
          {quote && (
            <>
              {!freight && <><dt>Distance</dt><dd>{kilometres(mainMeters(quote.legs))}</dd></>}
              <dt>Takes</dt><dd>{duration(quote.arrivesAt - quote.departsAt)} with all stops</dd>
              <dt>Arrives</dt><dd>{clock(quote.arrivesAt)}</dd>
            </>
          )}
          {freight && <><dt>Deliver by</dt><dd>{quote ? <Due dueAt={freight.dueAt} arrivesAt={quote.arrivesAt} /> : clock(freight.dueAt)}</dd></>}
        </dl>
        {!quote && !error && <p className="hint" role="status">Planning the road…</p>}
        {instead.length > 0 && (
          <div className="paid">
            <h3>Or get paid for the same trip</h3>
            {instead.map((f) => (
              <button key={f.id} type="button" className="plain" onClick={() => onPlan({ freight: f }, truck.id)}>
                {cargoName(f.cargo)}, {f.tonnes} t: {money(f.reward)}, {perKm(payPerKm(f))}
              </button>
            ))}
          </div>
        )}
        {quote && <Breakdown caption={freight ? 'What this trip earns' : 'What this trip costs'} reward={freight?.reward ?? null} penalty={quote.penalty} costs={quote.costs} profit={quote.profit} />}
      </div>
      <div className="plan-side">
        <RoadMap from={freight?.from ?? truck.cityId!} to={freight ? freight.to : (order as { to: string }).to} legs={legs} />
        {quote && <Tachograph segments={quote.segments} legs={quote.legs} speed={speed} />}
      </div>
      {foot && createPortal(actions, foot)}
    </>
  );
}

/** The truck cannot do this from where it is. */
function CannotTake({ fit, truck, freight, hasOthers, onPlan }: { fit: Fit; truck: Truck; freight: Freight | null; hasOthers: boolean } & Pick<Props, 'onPlan'>) {
  const cityName = useCityName();
  const name = `Truck ${truck.number}`;
  if (fit.kind === 'away' && freight) {
    return (
      <div className="plan-facts empty">
        <p>{name} waits in {cityName(fit.city)}, but this load is in {cityName(freight.from)}. It has to drive there first, without pay.{hasOthers && ' Or choose another truck.'}</p>
        <button type="button" className="action" onClick={() => onPlan({ to: freight.from }, truck.id)}>Plan the empty trip</button>
      </div>
    );
  }
  const reasons: Partial<Record<Fit['kind'], string>> = {
    taken: `${name} already has a next load. Cancel that one first, or wait until the truck has started it.`,
    elsewhere: `${name} is on its way to another city, so it cannot pick up this load.`,
    onRoad: `${name} is on the road. Only paid loads can be booked ahead, not empty trips.`,
    there: `${name} is already in this city.`,
  };
  return (
    <div className="plan-facts empty">
      <p>{reasons[fit.kind]}{hasOthers && ' Choose another truck.'}</p>
      {fit.kind === 'taken' && <Link to={{ panel: 'trucks', truck: truck.id }} className="plain">Show truck {truck.number}</Link>}
    </div>
  );
}
