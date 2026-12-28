import { useEffect, useRef, useState } from 'react';
import { bookNext, getQuote, newKey, type Order, Refused, sendTruck, type Truck } from '../api';
import { whereabouts } from '../fleet';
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
  if (!isSending) plan.current = whereabouts([truck]);
  // Refreshed every minute, because a player who waits delivers later.
  const { data: quote, error: noQuote, reload } = useLoaded(() => getQuote(truck.id, order, isNext), plan.current);
  // One key per plan: sending it twice still starts only one trip.
  const [key] = useState(newKey);
  const [notSent, setNotSent] = useState<Error | null>(null);
  const error = notSent ?? noQuote;
  const isRefused = error instanceof Refused;
  useEffect(() => { if (isRefused) onRefused(); }, [isRefused, onRefused]);

  const send = async () => {
    if (isSending) return;
    onSending(true);
    setNotSent(null);
    try {
      if ('freight' in order && isNext) await bookNext(truck.id, order.freight.id, quote?.legs[0]?.fromPlace ?? null, key);
      else await sendTruck(truck.id, order, key);
      onDone(order, truck, isNext);
    } catch (e) {
      setNotSent(e instanceof Error ? e : new Error(String(e)));
      onSending(false);
      if (e instanceof Refused) reload(); // the plan may be another one now
    }
  };
  return { quote, error, isRefused, reload, send };
}
