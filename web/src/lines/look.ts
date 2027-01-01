import { type CarrierLook, plainLook } from '../garage/carriers/look';
import type { Carrier, Line } from './api';

/** The name of a company and the two colours of its first truck. */
export interface Colours { name: string; main: string; second: string }

/** How a carrier looks that nobody has painted yet: in the colours of its company, as all own trucks begin. A plane stays white on top. */
export function firstLook({ kind }: Pick<Line, 'kind'>, { number }: Pick<Carrier, 'number'>, { name, main, second }: Colours): CarrierLook {
  const plain = plainLook[kind];
  const own = kind === 'plane' ? { main: plain.main, second: main } : kind === 'boat' ? { main: plain.main, second: main } : { main, second };
  return { ...plain, ...own, name: '', company: name, registration: `${kind === 'plane' ? 'OK-' : ''}${number}` };
}
