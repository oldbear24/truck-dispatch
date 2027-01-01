import type { FlatRoom } from '../address';
import { type From, type Frame, fit, type Free, type Size, type Vec } from '../yard/framing';
import { type Item, type Place, rulesOf } from '../decorRules';
import { type HomeSlot, homeSlots, homeThings, type ThingId } from './decor/catalogue';
import { flat } from './models/flat';

/** Something for the own flat. The level is only there for what helps a little. */
export interface Thing extends Item { id: ThingId; level?: 1 | 2 | 3 }
const places: Readonly<Record<HomeSlot, Place & { room: FlatRoom | 'both' }>> = homeSlots;
export const homeRules = rulesOf<HomeSlot, Thing>(places, homeThings);

export const roomName: Record<FlatRoom, string> = { living: 'Living room', bedroom: 'Bedroom' };
/** The places of a room, and those that belong to both of them. */
export const slotsOf = (room: FlatRoom | 'both'): HomeSlot[] => homeRules.names.filter((slot) => places[slot].room === room);
export const isHomeSlot = (slot: string | null | undefined): slot is HomeSlot => !!slot && Object.hasOwn(homeSlots, slot);
/** Where one sees a place. What belongs to both rooms is seen in the one that is open. */
export const roomOf = (slot: HomeSlot, open: FlatRoom): FlatRoom => (places[slot].room === 'both' ? open : places[slot].room);

/** From the left wall to the right one, in metres. */
export const walls: Record<FlatRoom, [left: number, right: number]> = { living: [0, flat.living], bedroom: [flat.living + flat.wall, flat.living + flat.wall + flat.bedroom] };
export interface Box { min: Vec; max: Vec }

const cornersOf = ({ min, max }: Box): Vec[] => [min[0], max[0]].flatMap((x) => [min[2], max[2]].flatMap((z) => [min[1], max[1]].map((y): Vec => [x, y, z])));
const nearest = 3;

/** The camera in front of a room, a little above. */
export function frameForRoom(size: Size, free: Free, room: FlatRoom): Frame {
  const [left, right] = walls[room];
  // The front is open, so only the floor is there.
  const corners: Vec[] = [[left, 0, 0], [right, 0, 0], [left, 0, -flat.deep], [right, 0, -flat.deep], [left, flat.high, -flat.deep], [right, flat.high, -flat.deep]];
  return fit(size, free, [(left + right) / 2, 1, -flat.deep / 2], corners, 0.95, { around: room === 'living' ? 84 : 100, above: 30, nearest });
}

/** What stands flat at a wall is seen from the other side of the room. */
export function sideOf({ min, max }: Box, room: FlatRoom): 'left' | 'right' | null {
  const [left, right] = walls[room];
  if (max[0] - min[0] > 1 || max[2] - min[2] < 1) return null;
  return min[0] - left < 0.25 ? 'left' : right - max[0] < 0.25 ? 'right' : null;
}

/** The camera at one thing, with some of the room around it. */
export function frameForThing(size: Size, free: Free, box: Box, room: FlatRoom): Frame {
  const side = sideOf(box, room);
  const middle = box.min.map((v, i) => (v + box.max[i]!) / 2) as Vec;
  const from: From = { around: side === 'left' ? 48 : side === 'right' ? 132 : room === 'living' ? 84 : 100, above: side ? 24 : 28, nearest };
  return fit(size, free, middle, cornersOf(box), 0.54, from);
}
