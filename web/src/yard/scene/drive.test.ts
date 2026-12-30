import { describe, expect, it } from 'vitest';
import { beds, type Mover, type Place, plans, plotSize, sizes, yard, type YardSize, yardSizes } from '../plan';
import { type DecorSlot, decorSlots } from '../decor/catalogue';
import { room, spots } from '../decor/spots';
import { partyAt } from '../feast';
import { craneAt } from '../models/site';
import { comingHome, type Drive, leavingHome, type PartPlace } from './drive';

type Point = [x: number, z: number];

const every = ({ seconds, at }: Drive) => Array.from({ length: Math.round(seconds * 30) + 1 }, (_, i) => at(i / 30));
const radians = (turn: number) => (turn * Math.PI) / 180;
const straight = (turn: number) => ((turn % 360) + 360) % 360;

/** The corners of a rectangle that belongs to a vehicle, on the ground. */
function corners({ x, z, turn }: Place, from: number, to: number, side = sizes.truck.z): Point[] {
  const [cos, sin] = [Math.cos(radians(turn)), Math.sin(radians(turn))];
  return [[from, -side], [from, side], [to, side], [to, -side]].map(([a, b]) => [x + a! * cos + b! * sin, z - a! * sin + b! * cos]);
}
const parts = ([front, trailer]: PartPlace[]) => (trailer ? [corners(front!, -0.1, 6.65), corners(trailer, -6.1, 3.35)] : [corners(front!, -sizes.van.x, sizes.van.x, sizes.van.z)]);

/** True when two rectangles touch, which is when no side of them has all of the other one beyond it. */
function touch(a: Point[], b: Point[]): boolean {
  const splits = (one: Point[], other: Point[]) => one.some(([x, z], i) => {
    const [nx, nz] = one[(i + 1) % 4]!;
    const beyond = (p: Point) => (nx - x) * (p[1] - z) - (nz - z) * (p[0] - x);
    const inside = beyond(one[(i + 2) % 4]!);
    return other.every((p) => beyond(p) * inside < 0);
  });
  return !splits(a, b) && !splits(b, a);
}
const { gate, front, right } = yard;
const box = (x1: number, x2: number, z1: number, z2: number): Point[] => [[x1, z1], [x2, z1], [x2, z2], [x1, z2]];

/** The room of everything that a player can put on the ground. */
const decorIn = (size: YardSize): Point[][] => Object.entries(spots[size]).map(([slot, { x, z }]) => {
  const { x: w, z: d } = room[decorSlots[slot as DecorSlot].kind as keyof typeof room];
  return box(x - w / 2, x + w / 2, z - d / 2, z + d / 2);
});

/** Everything in a yard that nobody may drive into, on the ground. */
function thingsIn({ size, left, back, tree, lamps, plots }: (typeof plans)['small']): Point[][] {
  const at = (plot: Place, x: number, z: number, w: number, d: number) => corners({ ...plot, x: plot.x + x * Math.cos(radians(plot.turn)) + z * Math.sin(radians(plot.turn)), z: plot.z - x * Math.sin(radians(plot.turn)) + z * Math.cos(radians(plot.turn)) }, -w / 2, w / 2, d / 2);
  return [
    box(left - 9, left + 0.6, back, front), box(right - 0.6, right + 9, back, front), box(left, right, back - 9, back + 0.6),
    box(left, gate.from + 0.4, front - 0.6, front), box(gate.to - 0.4, right, front - 0.6, front),
    box(tree.x - 2.1, tree.x + 2.1, tree.z - 2.1, tree.z + 2.1), ...lamps.map(({ x, z }) => box(x - 0.2, x + 0.2, z - 0.2, z + 0.2)),
    ...decorIn(size),
    ...plots.map((plot) => at(plot, 0, 0, plotSize.width, plotSize.depth)), ...plots.map((plot) => at(plot, craneAt.x, craneAt.z, 1.7, 1.7)),
  ];
}

/** The dog in his bed, from the tail to the nose. */
const dogs = [corners(beds.blanket, -1.3, 1.6, 0.6), corners(beds.kennel, -1.3, 1.6, 0.9)];

describe.each(yardSizes)('in a %s yard', (size) => {
const plan = plans[size];
const { parking } = plan;
const things = thingsIn(plan);
/** The ground of the largest feast in front of every place, from one end to the other. */
const feasts = parking.flatMap(({ kind, x, z }, place) => {
  if (kind === 'trailer') return [];
  const { nose, people, poles, isInLane } = partyAt(plan, { place, km: 1_000_000 });
  if (isInLane) return []; // they step aside
  const xs = [...people.map((p) => p.x), ...poles];
  return [box(x + Math.min(...xs) - 0.3, x + Math.max(...xs) + 0.3, z + nose, z + nose + 1.8)];
});
const reached = parking.flatMap(({ kind, ...place }, i) => (kind === 'trailer' ? [] : [{ ...place, kind: kind satisfies Mover, i }]));

describe.each(reached)('place $i for a $kind', ({ i, kind, ...place }) => {
  const home = every(comingHome(plan, i));
  const away = every(leavingHome(plan, i));

  it('is where a vehicle stops, and where it starts', () => {
    for (const moment of [home.at(-1)!, away[0]!]) {
      expect(moment).toHaveLength(kind === 'truck' ? 2 : 1);
      for (const part of moment) {
        expect(part.x).toBeCloseTo(place.x, 1);
        expect(part.z).toBeCloseTo(place.z, 1);
        expect(straight(part.turn)).toBeCloseTo(270, 0);
        expect(part.above ?? 0).toBeCloseTo(0, 3);
        expect(part.nod ?? 0).toBeCloseTo(0, 3);
      }
    }
  });

  it('can be reached and left without touching anything', () => {
    const others = parking.filter((_, k) => k !== i).map((p) => corners(p, -sizes[p.kind].x, sizes[p.kind].x, sizes[p.kind].z));
    const all = [...things, ...dogs, ...others, ...feasts];
    const hits = new Set<number>();
    for (const moment of [...home, ...away]) for (const part of parts(moment)) all.forEach((thing, k) => { if (!hits.has(k) && touch(part, thing)) hits.add(k); });
    expect([...hits].map((k) => `around ${all[k]!.map((p) => p.map(Math.round).join(' ')).join(', ')}`).join(' | ')).toBe('');
  });

  it('is reached and left without jumps, and a trailer never bends too far', () => {
    for (const moments of [home, away]) {
      moments.forEach(([front, trailer], k) => {
        if (trailer) expect(Math.abs(((front!.turn - trailer.turn + 540) % 360) - 180)).toBeLessThan(65);
        const before = moments[k - 1]?.[0];
        if (before) expect(Math.hypot(front!.x - before.x, front!.z - before.z)).toBeLessThan(1.9);
      });
    }
  });
});

it('has room for everything, beside each other and inside the wall', () => {
  const own = decorIn(size);
  own.forEach((one, i) => { for (const other of [...things.filter((thing) => !own.some((o) => String(o) === String(thing))), ...dogs, ...own.slice(i + 1)]) expect(touch(one, other), `${one} and ${other}`).toBe(false); });
  const places = parking.map((place) => corners(place, -sizes[place.kind].x, sizes[place.kind].x, sizes[place.kind].z));
  places.forEach((place, i) => {
    for (const thing of [...things, ...dogs, ...places.slice(i + 1)]) expect(touch(place, thing)).toBe(false);
  });
});
});

it('lets only the van hop, and she is quicker', () => {
  const [truck, van] = [comingHome(plans.small, 0), comingHome(plans.small, 4)];
  expect(truck.at(5).every((part) => part.above === undefined)).toBe(true);
  const hops = every(van).map(([part]) => part!.above!);
  expect(Math.max(...hops)).toBeGreaterThan(0.05);
  expect(Math.max(...hops)).toBeLessThan(0.25);
  expect(Math.min(...hops)).toBeGreaterThanOrEqual(0);
  expect(van.seconds).toBeLessThan(truck.seconds);
  expect(leavingHome(plans.small, 4).seconds).toBeLessThan(leavingHome(plans.small, 0).seconds);
});
