import { useEffect, useRef, useState } from 'react';
import { bookNext, getQuote, newKey, NoTrailer, type Order, Outdated, Refused, sendTruck, type Truck } from '../api';
import { whereabouts } from '../fleet';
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
  // Refreshed every minute, because a player who waits delivers later.
  const { data: quote, error: noQuote, reload } = useLoaded(() => getQuote(truck.id, order, isNext), plan.current);
  // One key per plan: sending it twice still starts only one trip.
  const [key] = useState(newKey);
  const [notSent, setNotSent] = useState<Error | null>(null);
  const error = notSent ?? noQuote;
  /** The load needs another trailer. It is still on the market, so nothing has to be loaded again. */
  const lacks = error instanceof NoTrailer ? error : null;
  const isRefused = error instanceof Refused && !(error instanceof Outdated);
  const isGone = isRefused && !lacks;
  useEffect(() => { if (isGone) onRefused(); }, [isGone, onRefused]);

  const send = async () => {
    if (isSending) return;
    onSending(true);
    setNotSent(null);
    try {
      if ('freight' in order && isNext) await bookNext(truck.id, order.freight.id, quote?.legs[0]?.fromPlace ?? null, key, quote?.trailer?.id);
      else await sendTruck(truck.id, order, key, quote?.trailer?.id);
      onDone(order, truck, isNext);
    } catch (e) {
      setNotSent(e instanceof Error ? e : new Error(String(e)));
      onSending(false);
      if (e instanceof Refused) reload(); // the plan may be another one now
    }
  };
  return { quote, error, isRefused, lacks, reload, send };
}
