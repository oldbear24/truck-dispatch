import { type CarrierLook, plainLook } from '../garage';
import type { Carrier, Line } from './api';
import { kindOf } from './words';

/** How a train, a plane or a boat looks. Without an own look, it has the colours of the company. */
export function lookOf({ kind, stops }: Pick<Line, 'kind' | 'stops'>, { number }: Pick<Carrier, 'number'>, company: string, paint: string): CarrierLook {
  const plain = plainLook[kind];
  return {
    ...plain, company, name: `${kindOf[kind].name} ${number}`, registration: '',
    // A locomotive is painted all over, and a plane and a boat only have their stripe in it.
    ...(kind === 'train' ? { main: paint } : { second: paint }), ...(kind === 'boat' && { home: stops[0].city[0]!.toUpperCase() + stops[0].city.slice(1) }),
  };
}
