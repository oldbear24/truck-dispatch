import { beds, type Place, yard, type YardSize } from '../plan';
import type { DecorSlot, PlaceKind } from './catalogue';

/** Room on the ground for each kind of spot, along X and Z before it is turned. */
export const room: Record<Extract<PlaceKind, 'large' | 'small' | 'tree' | 'front'>, { x: number; z: number }> = {
  large: { x: 4.4, z: 4 }, small: { x: 2.4, z: 5 }, tree: { x: 1.9, z: 1.9 }, front: { x: 6.2, z: 1 },
};

const spot = (x: number, z: number, turn = 0): Place => ({ x, z, turn });
/** In front of the wall, on the pavement. */
const front = (x: number) => spot(x, yard.front + 0.85);

/** Where everything stands. Nobody drives there, see the test. The first ones move a little when trucks need their place. */
export const spots: Record<YardSize, Partial<Record<DecorSlot, Place>>> = {
  small: {
    'large-1': spot(11.6, 8.9), 'small-1': spot(7.4, -7.2),
    'tree-1': spot(-22.4, 4.6), 'tree-2': spot(-22.4, 13), 'front-1': front(19.6), 'front-2': front(-11.5), 'front-3': front(-19),
  },
  medium: {
    'large-1': spot(11.6, 8.9), 'large-2': spot(-64.6, -9.6), 'large-3': spot(-59.4, -4.3), 'small-1': spot(7.4, -7.2), 'small-2': spot(-64.6, -2.7),
    'tree-1': spot(-55.95, 3.6), 'tree-2': spot(-55.95, 12), 'tree-3': spot(-67.4, -14.2), 'tree-4': spot(22.3, -13.8),
    'front-1': front(19.6), 'front-2': front(-11.5), 'front-3': front(-21), 'front-4': front(-39), 'front-5': front(-60),
  },
  large: {
    'large-1': spot(11.6, 8.9), 'large-2': spot(-92.5, -9), 'large-3': spot(-86, -5.5), 'large-4': spot(17.6, -38.4),
    'small-1': spot(8.6, -10.6), 'small-2': spot(-92.5, -2.9), 'small-3': spot(12.4, -38.4),
    'tree-1': spot(21.9, -34.6), 'tree-2': spot(21.9, -42), 'tree-3': spot(-95.4, -13), 'tree-4': spot(-95.4, -17.4), 'tree-5': spot(9.4, -32.4), 'tree-6': spot(9.9, -18.1),
    'front-1': front(19.6), 'front-2': front(-11.5), 'front-3': front(-21), 'front-4': front(-41), 'front-5': front(-60), 'front-6': front(-80),
  },
};

/** The sign of the company, on the left of the gate, and its flags on the right. */
export const signAt = { x: -3.6, z: yard.front + 0.5, turn: 0, wide: 6.4 };
export const flagsAt = [10.2, 11.7, 13.2, 14.7].map((x) => ({ x, z: yard.front + 0.8 }));

/** Where the camera looks for a place, and how much it shows around it. */
export function viewOf(slot: DecorSlot, size: YardSize): { at: Place; wide: number; high: number } | null {
  const at = spots[size][slot];
  if (at) return { at, wide: 9, high: slot.startsWith('tree') ? 4 : 3 };
  if (slot === 'gate') return { at: spot((yard.gate.from + yard.gate.to) / 2, yard.front), wide: 16, high: 6 };
  if (slot === 'sign') return { at: signAt, wide: 12, high: 4 };
  if (slot === 'flags') return { at: spot(12.4, yard.front), wide: 10, high: 8 };
  if (slot === 'kennel') return { at: beds.kennel, wide: 9, high: 3 };
  return null; // the wall and the lamps are everywhere
}
