import { room, spots } from './decor/spots';
import type { DecorSlot } from './decor/catalogue';
import { beds, placeSize, sizes, yard, type YardPlan } from './plan';

// A small feast in front of a vehicle, on the day when it has reached a round number of kilometres. As plain data.

/** From here on there is more of everything. The first one comes in the first week of a truck, and the last one is really a lot. */
const ranks = [0, 50_000, 100_000, 250_000, 500_000, 1_000_000] as const;
export type Rank = 0 | 1 | 2 | 3 | 4 | 5;
export const rankOf = (km: number): Rank => Math.max(0, ranks.findLastIndex((from) => km >= from)) as Rank;

/** How many people come. */
export const crowds: readonly [number, number, number, number, number, number] = [2, 3, 5, 7, 10, 18];

export const kmText = (km: number) => `${km.toLocaleString('en-GB')} km`;

export interface Feast {
  /** The number of the place where the vehicle stands. */
  place: number;
  km: number;
}
export interface Spot { x: number; z: number }
/** Everything is measured from the middle of the place, with the street along Z. */
export interface Party {
  /** Where the nose of the vehicle ends, with some room. */
  nose: number;
  /** The height of the banner over the vehicle. */
  high: number;
  poles: readonly [number, number];
  /** Where a second string of pennants ends on each side, for the large ones. Null where something is in the way. */
  far: readonly (number | null)[];
  people: readonly Spot[];
  /** In front of the second row of a large yard, the trucks of the first one turn. Everybody steps aside while somebody drives. */
  isInLane: boolean;
}

/** True when nothing of the yard is within `r` metres around a point between the vehicles and the street. */
function isFree({ size, left, lamps, tree, parking }: YardPlan, x: number, z: number, r: number): boolean {
  const { gate, right, front } = yard;
  const isIn = (mx: number, mz: number, w: number, d: number) => Math.abs(x - mx) < w + r && Math.abs(z - mz) < d + r;
  if (x - r < left + 0.7 || x + r > right - 0.7 || z + r > front - 0.55) return false;
  // Everybody drives through the gate.
  if (x + r > gate.from - 0.3 && x - r < gate.to + 0.3) return false;
  return !lamps.some((l) => isIn(l.x, l.z, 0.15, 0.15)) && !isIn(tree.x, tree.z, 2.1, 2.1) && !Object.values(beds).some((b) => isIn(b.x, b.z, 1.3, 1.3))
    && !Object.entries(spots[size]).some(([slot, at]) => { const { x: w, z: d } = roomOf(slot as DecorSlot); return isIn(at.x, at.z, w / 2, d / 2); })
    && !parking.some((p) => isIn(p.x, p.z, sizes[p.kind].z, sizes[p.kind].x));
}
const roomOf = (slot: DecorSlot) => room[slot.split('-')[0] as keyof typeof room];

/** Where everybody stands at one feast. `others` are the places of all others on the same day, who keep their half of the ground between them. */
export function partyAt(plan: YardPlan, { place, km }: Feast, others: readonly number[] = []): Party {
  const rank = rankOf(km);
  const at = plan.parking[place]!;
  const isVan = at.kind === 'van';
  const nose = isVan ? 3 : 6.95;
  const far = (x: number, z: number, p: number) => Math.hypot(at.x + x - plan.parking[p]!.x, at.z + z - plan.parking[p]!.z);
  const mayStand = (x: number, z: number, r: number) => isFree(plan, at.x + x, at.z + z, r) && others.every((p) => p === place || Math.hypot(x, z) < far(x, z, p) - r);
  const people: Spot[] = [];
  // They come from both sides, the first ones next to the table.
  for (let i = 0; people.length < crowds[rank] && i < 40; i++) {
    const [side, k] = [i % 2 ? -1 : 1, Math.floor(i / 2)];
    const spot = { x: side * (k ? 1.52 + k * 0.56 : 1.32), z: nose + (k % 2 ? 0.95 : 0.35) };
    if (mayStand(spot.x, spot.z, 0.28)) people.push(spot);
  }
  const pole = placeSize[at.kind].width / 2 - 0.16;
  const reach = [0, 0, 0, 0, 4.4, 7.2][rank]!;
  const ends = [1, -1].map((side) => {
    for (let x = reach; x > pole + 1.5; x -= 0.4) if (mayStand(side * x, nose + 0.3, 0.12)) return side * x;
    return null;
  });
  return { nose, high: isVan ? 3.1 : 4.5, poles: [-pole, pole], far: ends, people, isInLane: at.z < 0 };
}

/** For those who cannot see the picture. */
export const feastText = (name: string, km: number) => `There is a feast for ${name}, for ${kmText(km)}.`;
