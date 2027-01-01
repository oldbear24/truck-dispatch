import { landPlans } from '../landPlan';
import type { Place, YardSize } from '../plan';
import type { DecorSlot } from './catalogue';
import { slotsIn } from './rules';

// Where decoration stands on the land of a line. It is the same as in a yard, without what belongs to the dog, to the gate and to the street.

const spot = (x: number, z: number, turn = 0): Place => ({ x, z, turn });

/** The corner behind the works is free in every size, and the largest land has open ground in the middle, too. */
const spotsFor = (size: YardSize): Partial<Record<DecorSlot, Place>> => {
  const { wide, deep, lane } = landPlans[size];
  const [left, right, back] = [-wide / 2, wide / 2, -deep];
  const small = { 'large-1': spot(right - 14, lane + 5.7), 'small-1': spot(left + 11, lane - 5.7), 'tree-1': spot(left + 3, back + 3), 'tree-2': spot(left + 3, lane - 5.5) };
  if (size === 'small') return small;
  const medium = { ...small, 'large-2': spot(left + 20.4, back + 3.4), 'large-3': spot(left + 7, back + 3.4), 'small-2': spot(left + 15, lane - 5.7), 'tree-3': spot(left + 25, back + 3), 'tree-4': spot(left + 25, lane - 5.5) };
  if (size === 'medium') return medium;
  return { ...medium, 'large-4': spot(left + 24, -40), 'small-3': spot(left + 31, -40), 'tree-5': spot(left + 18, -40), 'tree-6': spot(left + 36, -40) };
};
export const landSpots: Record<YardSize, Partial<Record<DecorSlot, Place>>> = { small: spotsFor('small'), medium: spotsFor('medium'), large: spotsFor('large') };

/** Everywhere, or at a place of its own. */
const others: readonly DecorSlot[] = ['wall', 'sign', 'flags', 'lamps'];
export const landSlots = (size: YardSize): DecorSlot[] => slotsIn(size, false).filter((slot) => others.includes(slot) || landSpots[size][slot]);

/** The sign is in the corner at the front, where everybody passes. */
export const landSign = (size: YardSize): Place => spot(landPlans[size].wide / 2 - 6.6, -3);
/** The flags stand in a row beside the gate, between the fence and the first plot. */
export const landFlags = (size: YardSize): Place[] => [0, 1, 2, 3].map((i) => spot(landPlans[size].wide / 2 - 1.5, landPlans[size].lane - 5.4 - i * 1.5));

/** Where the camera looks for a place, and how much it shows around it. */
export function landViewOf(slot: DecorSlot, size: YardSize): { at: Place; wide: number; high: number } | null {
  const at = landSpots[size][slot];
  if (at) return { at, wide: 9, high: slot.startsWith('tree') ? 4 : 3 };
  if (slot === 'sign') return { at: landSign(size), wide: 13, high: 4.5 };
  if (slot === 'flags') return { at: landFlags(size)[1]!, wide: 10, high: 8 };
  return null; // the fence and the lamps are everywhere
}

/** In a yard, these places have names that say nothing here. */
const names: Partial<Record<DecorSlot, string>> = {
  wall: 'Fence', 'large-1': 'Inside the gate', 'large-2': 'Behind the works', 'large-3': 'In the left corner', 'large-4': 'In the middle', 'small-1': 'At the lane', 'small-2': 'At the lane, further right', 'small-3': 'In the middle, further right',
};
export const landSlotName = (slot: DecorSlot): string | undefined => names[slot];
/** What one has without buying anything is another thing than in a yard. */
export const landItemName = (id: string): string | undefined => (id === 'wall-brick' ? 'Simple fence' : undefined);
