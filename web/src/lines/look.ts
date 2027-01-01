import { type CarrierLook, plainLook } from '../garage';
import type { Carrier, Line } from './api';
import type { CarrierDress } from './dress';
import { nameOf } from './words';

/** What it is called and how it looks now. Undefined with a server that knows no looks. */
export const dressOf = ({ name = null, look }: Pick<Carrier, 'name' | 'look'>): CarrierDress | undefined => look && { name, look };

/** How a train, a plane or a boat looks. Without an own look, it has the colours of the company. @param dress What the player tries on it. */
export function lookOf({ kind, stops }: Pick<Line, 'kind' | 'stops'>, carrier: Pick<Carrier, 'number' | 'name' | 'sign' | 'home' | 'look'>, company: string, paint: string, cityName: (id: string) => string, dress = dressOf(carrier)): CarrierLook {
  const home = stops.find((s) => s.id === carrier.home) ?? stops[0];
  return {
    ...plainLook[kind], company, name: nameOf(kind, { name: dress ? dress.name?.trim() || null : carrier.name, number: carrier.number }), registration: carrier.sign ?? '', ...(kind === 'boat' && { home: cityName(home.city) }),
    // A locomotive is painted all over, and a plane and a boat only have their stripe in the colour of the company.
    ...(dress ? { main: dress.look.main, second: dress.look.second, scheme: dress.look.scheme } : kind === 'train' ? { main: paint } : { second: paint }),
  };
}
