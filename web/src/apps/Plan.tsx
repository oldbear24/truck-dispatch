import { useEffect, useRef, useState } from 'react';
import { type Freight, type Order, Refused, type Truck, bookNext, getQuote, newKey, sendTruck } from '../api';
import { useCityName } from '../cities';
import { type Fit, canTake, fitOf } from '../fleet';
import { clock, duration, kilometres, money, perKm } from '../format';
import { cargoName, payPerKm, warnings } from '../freight';
import { useLoaded } from '../hooks/useLoaded';
import type { Notes } from '../notebook';
import { fitText } from '../text';
import { TruckSign } from '../TruckSign';
import { Breakdown, Due, resultName } from './Money';
import { Seen } from './Notebook';
import { Tachograph } from './Tachograph';

export interface Planned { order: Order; truckId: number }
/** The road that the server has chosen. */
export interface PlannedRoad { routeId: number; meters: number }

interface Props {
  order: Order;
  truck: Truck;
  fleet: Truck[];
  /** Null until they are loaded. */
  notes: Notes | null;
  /** False when the offer is no longer on the market. */
  isOpen: boolean;
  /** Offers from the same city to the same place, for a truck that would drive empty. */
  paid: Freight[];
  speed: number;
  /** Changes what is planned, or which truck does it. */
  onPlan: (p: Planned) => void;
  /** For the map. */
  onRoad: (r: PlannedRoad | null) => void;
  /** The server has accepted the order, for now or as the next load. */
  onDone: (order: Order, truck: Truck, isNext: boolean) => void;
  onRefused: () => void;
  onOtherFreight: () => void;
  onShowTrucks: () => void;
}

/** Everything about one trip before the truck leaves. */
export function Plan(props: Props) {
  const { order, truck, fleet, notes, onPlan, onOtherFreight, onShowTrucks } = props;
  const cityName = useCityName();
  const freight = 'freight' in order ? order.freight : null;
  const [isSending, setIsSending] = useState(false);
  // The live connection can be faster than the answer to an order. Until then nothing here changes.
  const latest = useRef({ fits: new Map<number, Fit>(), isOpen: true });
  if (!isSending) latest.current = { fits: new Map(fleet.map((t) => [t.id, fitOf(t, order)])), isOpen: props.isOpen };
  const { fits, isOpen } = latest.current;
  const fit = fits.get(truck.id) ?? fitOf(truck, order);
  const from = freight?.from ?? truck.cityId;
  const to = 'freight' in order ? order.freight.to : order.to;

  return (
    <>
      <div className="sign">
        <h3>{cityName(to)}</h3>
        {freight && <p className="distance">{kilometres(freight.meters)}</p>}
        <p className="detail">{[from && `from ${cityName(from)}`, !freight && 'without a load'].filter(Boolean).join(', ')}</p>
      </div>
      {!isOpen ? (
        <div className="empty">
          <p role="alert">This load is gone. Another company took it, or the offer ran out.</p>
          <button type="button" className="action" onClick={onOtherFreight}>Show other freight</button>
        </div>
      ) : (
        <>
          {notes && <Seen city={to} notes={notes} />}
          <fieldset className="choose-truck">
            <legend>Truck</legend>
            {fleet.map((t) => (
              <label key={t.id} data-truck={t.id}>
                <input type="radio" name="truck" className="sr-only" checked={t.id === truck.id} disabled={isSending} onChange={() => onPlan({ order, truckId: t.id })} />
                <TruckSign number={t.number} />
                <span className="sr-only">Truck {t.number}, </span>
                <span>{fitText(fits.get(t.id) ?? fitOf(t, order), t, cityName)}</span>
              </label>
            ))}
          </fieldset>
          {canTake(fit)
            ? <Trip key={`${truck.id}/${fit.kind}`} {...props} freight={freight} fit={fit} isSending={isSending} onSending={setIsSending} />
            : <CannotTake fit={fit} truck={truck} freight={freight} hasOthers={fleet.length > 1} onPlan={onPlan} onShowTrucks={onShowTrucks} />}
        </>
      )}
    </>
  );
}

interface TripProps extends Props {
  freight: Freight | null;
  fit: Fit;
  isSending: boolean;
  onSending: (on: boolean) => void;
}

/** The plan of the server for one truck, and the button that makes it happen. */
function Trip({ order, truck, freight, fit, paid, speed, isSending, onSending, onPlan, onRoad, onDone, onRefused, onOtherFreight }: TripProps) {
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

  const { routeId, meters } = quote ?? {};
  useEffect(() => {
    if (routeId !== undefined && meters !== undefined) onRoad({ routeId, meters });
    return () => onRoad(null);
  }, [routeId, meters, onRoad]);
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

  return (
    <>
      {isNext && (
        <p className="by-itself">
          Truck {truck.number} is still on the road. This trip starts by itself {quote ? <>at <b>{clock(quote.departsAt)}</b></> : 'later'}, right after the truck arrives in {cityName(freight!.from)}. You do not have to be here.
        </p>
      )}
      <dl className="load">
        {freight && <><dt>Cargo</dt><dd>{cargoName(freight.cargo)}, {freight.tonnes} t</dd></>}
        {quote && (
          <>
            {!freight && <><dt>Distance</dt><dd>{kilometres(quote.meters)}</dd></>}
            <dt>Takes</dt><dd>{duration(quote.arrivesAt - quote.departsAt)} with all stops</dd>
            <dt>Arrives</dt><dd>{clock(quote.arrivesAt)}</dd>
          </>
        )}
        {freight && <><dt>Deliver by</dt><dd>{quote ? <Due dueAt={freight.dueAt} arrivesAt={quote.arrivesAt} /> : clock(freight.dueAt)}</dd></>}
      </dl>
      {!quote && !error && <p className="hint" role="status">Planning the road…</p>}
      {!freight && paid.length > 0 && (
        <div className="paid">
          <h3>Or get paid for the same trip</h3>
          {paid.map((f) => (
            <button key={f.id} type="button" className="plain" onClick={() => onPlan({ order: { freight: f }, truckId: truck.id })}>
              {cargoName(f.cargo)}, {f.tonnes} t: {money(f.reward)}, {perKm(payPerKm(f))}
            </button>
          ))}
        </div>
      )}
      {quote && <Breakdown caption={freight ? 'What this trip earns' : 'What this trip costs'} reward={freight?.reward ?? null} penalty={quote.penalty} costs={quote.costs} profit={quote.profit} />}
      {quote && <Tachograph segments={quote.segments} speed={speed} />}
      <div className="actions">
        {error && <p className="notice" role="alert">{error.message}</p>}
        {warned.length > 0 && <div className="notice">{warned.map((w) => <p key={w}>{w}</p>)}</div>}
        {isRefused && <button type="button" className="action" onClick={onOtherFreight}>Show other freight</button>}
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
    </>
  );
}

/** The truck cannot do this from where it is. */
function CannotTake({ fit, truck, freight, hasOthers, onPlan, onShowTrucks }: { fit: Fit; freight: Freight | null; hasOthers: boolean } & Pick<Props, 'truck' | 'onPlan' | 'onShowTrucks'>) {
  const cityName = useCityName();
  const name = `Truck ${truck.number}`;
  if (fit.kind === 'away' && freight) {
    return (
      <div className="empty">
        <p>{name} waits in {cityName(fit.city)}, but this load is in {cityName(freight.from)}. It has to drive there first, without pay.{hasOthers && ' Or choose another truck.'}</p>
        <button type="button" className="action" onClick={() => onPlan({ order: { to: freight.from }, truckId: truck.id })}>Plan the empty trip</button>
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
    <div className="empty">
      <p>{reasons[fit.kind]}{hasOthers && ' Choose another truck.'}</p>
      {fit.kind === 'taken' && <button type="button" className="plain" onClick={onShowTrucks}>Show trucks</button>}
    </div>
  );
}
