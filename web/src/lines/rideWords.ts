import { clock, kilometres } from '../format';
import type { Carrier, Line } from './api';
import { lineOf, whereIs } from './carrier';
import { doingOf } from './doing';
import { doesNow, goesOnAt, partNow } from './phase';
import { stopName } from './words';

/** What one reads while riding along. `kmh` is the speed in real life, and `high` the height of a plane in metres. */
export interface RideFacts { kmh: number; way: string; high: string | null; isMoving: boolean }

/** `quick` is how many times quicker than in real life the game goes. */
export function rideFacts(carrier: Carrier, usual: Line, now: number, quick: number, metersHigh: number | null): RideFacts {
  const { trip, stop } = carrier;
  const line = lineOf(usual, carrier);
  const place = whereIs(carrier, line, now);
  const ahead = whereIs(carrier, line, now + 1000).meters;
  const kmh = place.isMoving ? Math.round((Math.abs(ahead - place.meters) * 3.6) / Math.max(1, quick)) : 0;
  const high = line.kind === 'plane' && metersHigh !== null && metersHigh > 5 ? `${(Math.round(metersHigh / 50) * 50).toLocaleString('en-GB')} m high` : null;
  // What it does besides driving or flying, such as "Third in line for the take-off"
  const does = trip ? doesNow(line, trip, now) : undefined;
  if (trip && does) {
    const part = partNow(trip.parts, now);
    const until = part?.stay || part?.phase === 'anchor' ? goesOnAt(trip.parts, now) : undefined;
    return { kmh, high, isMoving: place.isMoving, way: until ? `${does}, until ${clock(until)}` : does };
  }
  if (!trip || now < trip.departsAt) return { kmh, high, isMoving: false, way: `${trip ? `Leaves at ${clock(trip.departsAt)} from` : 'Stands at'} ${stopName(line, trip?.from ?? stop)}` };
  const left = place.isBack ? place.meters : line.meters - place.meters;
  if (!place.isMoving) return { kmh, high, isMoving: false, way: left < 1 ? `At ${stopName(line, trip.to)}` : doingOf(line, carrier, now).state };
  return { kmh, high, isMoving: true, way: `${kilometres(left)} to ${stopName(line, trip.to)}, there at ${clock(trip.arrivesAt)}` };
}
