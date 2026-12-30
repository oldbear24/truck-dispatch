import { useEffect, useRef, useState } from 'react';
import { bookNext, type FuelChoice, getQuote, NoTrailer, type Order, Outdated, Refused, sendTruck, type Truck, type Wishes } from '../api';
import { ChoiceKeys } from '../decision';
import { whereabouts } from '../fleet';
import { useStations } from '../fuel/fuel';
import { useTrailers } from '../trailers/trailers';
import { useLoaded } from './useLoaded';

interface Options {
  order: Order;
  truck: Truck;
  /** The truck has something to do already, and takes this afterwards. */
  isNext: boolean;
  /** Kept outside, because everything around the plan stands still while the order is on its way. */
  isSending: boolean;
  onSending: (on: boolean) => void;
  /** The server has accepted the order, for now or as a next load. */
  onDone: (order: Order, truck: Truck, isNext: boolean) => void;
  onRefused: () => void;
}

/** The plan of the server for one truck and one order, and the way to make it happen. */
export function useOrder({ order, truck, isNext, isSending, onSending, onDone, onRefused }: Options) {
  // The live connection can be faster than the answer to an order, and then this plan is done, not wrong.
  const plan = useRef('');
  const trailers = useTrailers();
  // A trailer that comes or goes can make another plan, and a load possible that was not.
  if (!isSending) plan.current = `${whereabouts([truck])} ${trailers?.map((t) => [t.id, t.cityId, t.truckId, t.reservedBy].join(':')).join() ?? ''}`;
  /** Where the player wants to fill up. Null while the plan decides. */
  const [fuel, setFuel] = useState<FuelChoice | null>(null);
  /** Why the last wish was not possible any more. */
  const [lostFuel, setLostFuel] = useState<string | null>(null);
  /** Whether the truck gets the service that is due. Null while the plan decides. */
  const [service, setService] = useState<boolean | null>(null);
  const wish = JSON.stringify([fuel, service, order.fetch?.id]);
  const wishes: Wishes = { ...(fuel && { fuel }), ...(service !== null && { service }) };
  const wanted: Order = { ...order, ...wishes };
  const stations = useStations();
  // Refreshed every minute, because a player who waits delivers later.
  const { data, error: noQuote, reload } = useLoaded(async () => ({ quote: await getQuote(truck.id, wanted, isNext), wish }), `${plan.current} ${wish} ${stations}`);
  const quote = data?.quote ?? null;
  /** The numbers are still those of the choice before. Nobody should send something else than what they say. */
  const isChanging = data !== null && data.wish !== wish;
  /** What the plan does about the service by itself. */
  const byItself = useRef<boolean | null>(null);
  if (quote && !isChanging && service === null) byItself.current = quote.service?.isIn ?? null;
  const chooseService = (isIn: boolean) => {
    if (isSending) return;
    setNotSent(null);
    // The wish of the plan is no wish of the player, because the plan can still think again.
    setService(isIn === byItself.current ? null : isIn);
  };
  // The station has closed, or the truck comes by another road now. Then the plan decides again.
  const cannotFill = fuel !== null && noQuote instanceof Outdated ? noQuote.message : null;
  useEffect(() => {
    if (cannotFill === null) return;
    setFuel(null);
    setLostFuel(cannotFill);
  }, [cannotFill]);
  const chooseFuel = (choice: FuelChoice | null) => {
    if (isSending) return;
    setLostFuel(null);
    setNotSent(null);
    setFuel(choice);
  };
  // One key per choice: sending the same twice still starts only one trip. With another choice, the server must not take it for the first one.
  const [keys] = useState(() => new ChoiceKeys());
  const [notSent, setNotSent] = useState<Error | null>(null);
  const error = notSent ?? noQuote;
  /** The load needs another trailer. It is still on the market, so nothing has to be loaded again. */
  const lacks = error instanceof NoTrailer ? error : null;
  const isRefused = error instanceof Refused && !(error instanceof Outdated);
  const isGone = isRefused && !lacks;
  useEffect(() => { if (isGone) onRefused(); }, [isGone, onRefused]);

  const send = async () => {
    if (isSending || isChanging) return;
    onSending(true);
    setNotSent(null);
    const key = keys.keyFor({ ...wishes, fetch: order.fetch?.id });
    try {
      if ('freight' in order && isNext) await bookNext(truck.id, order.freight.id, quote?.legs[0]?.fromPlace ?? null, key, quote?.trailer?.id, { ...wishes, fetch: order.fetch });
      else await sendTruck(truck.id, wanted, key, quote?.trailer?.id);
      onDone(order, truck, isNext);
    } catch (e) {
      setNotSent(e instanceof Error ? e : new Error(String(e)));
      onSending(false);
      if (e instanceof Refused) reload(); // the plan may be another one now
    }
  };
  /** For the switch, which moves at once. */
  const isServiceIn = service ?? (isChanging ? byItself.current : quote?.service?.isIn) ?? false;
  return { quote, error, isRefused, lacks, reload, send, fuel, chooseFuel, isServiceIn, chooseService, isServiceChosen: service !== null, isChanging, lostFuel };
}
