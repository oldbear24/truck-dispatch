import { type CarrierLook, modelIn, plainLook } from '../garage/carriers/look';
import type { WagonKind } from '../garage/carriers/wagons';
import type { Carrier, Line } from './api';
import type { CarrierDress } from './dress';

/** The name of a company and the two colours of its first truck. */
export interface Colours { name: string; main: string; second: string }

/** What it is called and how it looks now. Undefined with a server that knows no looks. */
export const dressOf = ({ name = null, look }: Pick<Carrier, 'name' | 'look'>): CarrierDress | undefined => look && { name, look };

interface More {
  /** What the player tries on it, instead of how it is. */
  dress?: CarrierDress;
  /** From its place in the order of the wagons, see wagonsOf. */
  loads?: string[];
  /** The wagons under them, see wagonKindsOf. */
  wagons?: WagonKind[];
  cityName?: (id: string) => string;
  /** As it is today, with its dirt and its worn parts. In the studio and on the map, it looks new. */
  isToday?: boolean;
}

/**
 * How a carrier looks, on its page and on the map. One that nobody has painted yet has the colours of its company, as all own trucks begin,
 * and a plane stays white on top.
 */
export function firstLook({ kind, stops }: Pick<Line, 'kind'> & Partial<Pick<Line, 'stops'>>, carrier: Pick<Carrier, 'number'> & Partial<Pick<Carrier, 'model' | 'name' | 'sign' | 'home' | 'look' | 'parts' | 'dirt'>>, company: Colours, { dress = dressOf(carrier), loads, wagons, cityName, isToday = false }: More = {}): CarrierLook {
  const plain = plainLook[kind];
  const usual = kind === 'plane' || kind === 'boat' || kind === 'ship' ? { main: plain.main, second: company.main } : { main: company.main, second: company.second };
  const home = stops?.find((s) => s.id === carrier.home)?.city;
  return {
    ...plain, ...(dress ? { main: dress.look.main, second: dress.look.second, scheme: dress.look.scheme, extras: dress.look.extras } : usual),
    ...(carrier.model && { model: modelIn(kind, carrier.model) }),
    name: dress?.name?.trim() ?? '', company: company.name, registration: carrier.sign ?? `${kind === 'plane' ? 'OK-' : ''}${carrier.number}`,
    ...(home && cityName && { home: cityName(home) }), ...(loads && { loads }), ...(loads && wagons && { wagons }),
    ...(isToday && { condition: carrier.parts ?? {}, dirt: (carrier.dirt ?? 0) / 100 }),
  };
}

/** The two colours of a flat drawing, the same as those of the model. */
export type Paint = Pick<Colours, 'main' | 'second'>;
export function paintOfCarrier(line: Pick<Line, 'kind'>, { look }: Pick<Carrier, 'look'>, company: Colours): Paint {
  const { main, second } = firstLook(line, { number: 1, look }, company);
  return { main, second };
}
