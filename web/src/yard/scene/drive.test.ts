import { describe, expect, it } from 'vitest';
import { beds, type Mover, parking, type Place, sizes, yard } from '../plan';
import { comingHome, leavingHome, type PartPlace, secondsIn, secondsOut } from './drive';

type Point = [x: number, z: number];

const every = (seconds: number) => Array.from({ length: Math.round(seconds * 30) + 1 }, (_, i) => i / 30);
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
const { half, gate } = yard;
const box = (x1: number, x2: number, z1: number, z2: number): Point[] => [[x1, z1], [x2, z1], [x2, z2], [x1, z2]];
const walls = [
  box(-half.x - 9, -half.x + 0.6, -half.z, half.z), box(half.x - 0.6, half.x + 9, -half.z, half.z), box(-half.x, half.x, -half.z - 9, -half.z + 0.6),
  box(-half.x, gate.from + 0.4, half.z - 0.6, half.z), box(gate.to - 0.4, half.x, half.z - 0.6, half.z),
];
const { tree } = yard;
const christmas = box(tree.x - 2.1, tree.x + 2.1, tree.z - 2.1, tree.z + 2.1);
const lamps = yard.lamps.map(({ x, z }) => box(x - 0.2, x + 0.2, z - 0.2, z + 0.2));

/** The dog in his bed, from the tail to the nose. */
const dogs = [corners(beds.blanket, -1.3, 1.6, 0.6), corners(beds.kennel, -1.3, 1.6, 0.9)];

const reached = parking.flatMap(({ kind, ...place }, i) => (kind === 'trailer' ? [] : [{ ...place, kind: kind satisfies Mover, i }]));

describe.each(reached)('place $i for a $kind', ({ i, kind, ...place }) => {
  const home = every(secondsIn[kind]).map((s) => comingHome(i, s));
  const away = every(secondsOut[kind]).map((s) => leavingHome(i, s));

  it('is where a vehicle stops, and where it starts', () => {
    for (const moment of [home.at(-1)!, away[0]!]) {
      expect(moment).toHaveLength(kind === 'truck' ? 2 : 1);
      for (const part of moment) {
        expect(part.x).toBeCloseTo(place.x, 1);
        expect(part.z).toBeCloseTo(place.z, 1);
        expect(straight(part.turn)).toBeCloseTo(270, 0);
        expect(part.above ?? 0).toBeCloseTo(0, 5);
        expect(part.nod ?? 0).toBeCloseTo(0, 5);
      }
    }
  });

  it('can be reached and left without touching walls, lamps, the dog, the tree, other vehicles or trailers', () => {
    const others = parking.filter((_, k) => k !== i).map((p) => corners(p, -sizes[p.kind].x, sizes[p.kind].x, sizes[p.kind].z));
    for (const moment of [...home, ...away]) {
      for (const part of parts(moment)) for (const thing of [...walls, ...lamps, ...dogs, christmas, ...others]) expect(touch(part, thing)).toBe(false);
    }
  });

  it('is reached and left without jumps, and a trailer never bends too far', () => {
    for (const moments of [home, away]) {
      moments.forEach(([front, trailer], k) => {
        if (trailer) expect(Math.abs(((front!.turn - trailer.turn + 540) % 360) - 180)).toBeLessThan(65);
        const before = moments[k - 1]?.[0];
        if (before) expect(Math.hypot(front!.x - before.x, front!.z - before.z)).toBeLessThan(1.1);
      });
    }
  });
});

it('leaves room for the trailers inside the wall, and beside each other', () => {
  const trailers = parking.filter(({ kind }) => kind === 'trailer').map((place) => corners(place, -sizes.trailer.x, sizes.trailer.x));
  expect(trailers).toHaveLength(4);
  trailers.forEach((trailer, i) => {
    for (const thing of [...walls, ...lamps, christmas, ...trailers.slice(i + 1)]) expect(touch(trailer, thing)).toBe(false);
  });
});

it('lets only the van hop, and she is quicker', () => {
  expect(comingHome(0, 5).every((part) => part.above === undefined)).toBe(true);
  const hops = every(secondsIn.van).map((s) => comingHome(4, s)[0]!.above!);
  expect(Math.max(...hops)).toBeGreaterThan(0.05);
  expect(Math.max(...hops)).toBeLessThan(0.25);
  expect(Math.min(...hops)).toBeGreaterThanOrEqual(0);
  expect(secondsIn.van).toBeLessThan(secondsIn.truck);
  expect(secondsOut.van).toBeLessThan(secondsOut.truck);
});
