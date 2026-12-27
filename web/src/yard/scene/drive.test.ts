import { describe, expect, it } from 'vitest';
import { type Place, truckPlaces, truckSize, yard } from '../plan';
import { comingHome, leavingHome, secondsIn, secondsOut } from './drive';

type Point = [x: number, z: number];
type Moment = { tractor: Place; trailer: Place };

const every = (seconds: number) => Array.from({ length: Math.round(seconds * 30) + 1 }, (_, i) => i / 30);
const radians = (turn: number) => (turn * Math.PI) / 180;
const straight = (turn: number) => ((turn % 360) + 360) % 360;

/** The corners of a rectangle that belongs to a truck, on the ground. */
function corners({ x, z, turn }: Place, from: number, to: number, side = truckSize.z): Point[] {
  const [cos, sin] = [Math.cos(radians(turn)), Math.sin(radians(turn))];
  return [[from, -side], [from, side], [to, side], [to, -side]].map(([a, b]) => [x + a! * cos + b! * sin, z - a! * sin + b! * cos]);
}
const parts = ({ tractor, trailer }: Moment) => [corners(tractor, 0.4, 6.1), corners(trailer, -6.2, 3.3)];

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
const lamps = yard.lamps.map(({ x, z }) => box(x - 0.2, x + 0.2, z - 0.2, z + 0.2));

describe.each(truckPlaces.map((place, i) => [i + 1, place] as const))('place %i', (_, place) => {
  const home = every(secondsIn).map((s) => comingHome(place, s));
  const away = every(secondsOut).map((s) => leavingHome(place, s));

  it('is where a truck stops, and where it starts', () => {
    for (const { tractor, trailer } of [home.at(-1)!, away[0]!]) {
      for (const part of [tractor, trailer]) {
        expect(part.x).toBeCloseTo(place.x, 1);
        expect(part.z).toBeCloseTo(place.z, 1);
        expect(straight(part.turn)).toBeCloseTo(270, 0);
      }
    }
  });

  it('can be reached and left without touching walls, lamps or other trucks', () => {
    const others = truckPlaces.filter((p) => p !== place).map((p) => corners(p, -truckSize.x, truckSize.x));
    for (const moment of [...home, ...away]) {
      for (const part of parts(moment)) for (const thing of [...walls, ...lamps, ...others]) expect(touch(part, thing)).toBe(false);
    }
  });

  it('is reached and left without jumps, and the trailer never bends too far', () => {
    for (const moments of [home, away]) {
      moments.forEach(({ tractor, trailer }, i) => {
        const bend = Math.abs(((tractor.turn - trailer.turn + 540) % 360) - 180);
        expect(bend).toBeLessThan(65);
        const before = moments[i - 1]?.tractor;
        if (before) expect(Math.hypot(tractor.x - before.x, tractor.z - before.z)).toBeLessThan(1.1);
      });
    }
  });
});
