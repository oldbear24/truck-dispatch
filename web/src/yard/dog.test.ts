import { describe, expect, it } from 'vitest';
import { type Act, bedFor, type DogPose, greetingAt, pauseBefore, poseAt, type Rest, resting, scriptFor } from './dog';
import { type Bed, beds, parking, sizes, yard } from './plan';

const allBeds = Object.keys(beds) as Bed[];
const rests: Rest[] = allBeds.flatMap((bed) => [{ bed, isAwake: true }, { bed, isAwake: false }]);
/** The places that he visits. A trailer that stands alone brings nobody home. */
const visited = parking.flatMap(({ kind }, place) => (kind === 'trailer' ? [] : [place]));
const acts: Act[] = [
  { do: 'wake' }, { do: 'sleep' }, { do: 'wag' }, ...allBeds.map((to): Act => ({ do: 'move', to })), ...visited.map((place): Act => ({ do: 'greet', place })),
];
const every = (seconds: number) => Array.from({ length: Math.ceil(seconds * 30) + 1 }, (_, i) => Math.min(seconds, i / 30));

describe.each(rests)('the dog in his $bed, awake: $isAwake', (rest) => {
  it.each(acts)('can %o without jumps', (act) => {
    const script = scriptFor(rest, act);
    const poses = every(script.seconds).map((s) => poseAt(script, s));
    let before: DogPose = resting(rest);
    for (const pose of [...poses, resting(script.after)]) {
      for (const v of Object.values(pose)) if (v !== null) expect(Number.isFinite(v)).toBe(true);
      expect(Math.hypot(pose.x - before.x, pose.z - before.z)).toBeLessThan(0.25);
      expect(Math.abs(((pose.turn - before.turn + 540) % 360 + 360) % 360 - 180)).toBeLessThan(40);
      expect(Math.abs(pose.up - before.up)).toBeLessThan(0.25);
      expect(Math.abs(pose.head - before.head)).toBeLessThan(0.3);
      before = pose;
    }
  });

  it('is only up for a short time', () => {
    for (const act of acts) expect(scriptFor(rest, act).seconds).toBeLessThan(18);
    expect(scriptFor(rest, { do: 'wake' }).seconds).toBeLessThan(0.5);
  });
});

it('never walks through walls, posts or parked vehicles', () => {
  const things = [
    ...parking.map(({ kind, x, z }) => ({ x, z, half: [sizes[kind].z, sizes[kind].x] as const })), // they look along Z
    { x: yard.gate.to - 0.8, z: yard.half.z - 2.9, half: [0.25, 0.25] as const }, // the barrier
    { x: yard.gate.from + 0.9, z: yard.half.z - 1.9, half: [0.13, 0.13] as const }, // the bollard
    ...yard.lamps.map(({ x, z }) => ({ x, z, half: [0.25, 0.25] as const })),
  ];
  for (const rest of rests) {
    for (const act of acts) {
      const script = scriptFor(rest, act);
      for (const s of every(script.seconds)) {
        const { x, z } = poseAt(script, s);
        expect(z).toBeLessThan(yard.half.z - 0.85 - 0.4); // the open gate stands behind the wall
        for (const thing of things) expect(Math.max(Math.abs(x - thing.x) - thing.half[0], Math.abs(z - thing.z) - thing.half[1])).toBeGreaterThan(0.3);
      }
    }
  }
});

it('greets each vehicle at its nose', () => {
  visited.forEach((place) => {
    const { x, z, kind } = parking[place]!;
    const there = greetingAt(place);
    expect(Math.abs(there.x - x)).toBeLessThan(1.5);
    expect(there.z - z - sizes[kind].x).toBeLessThan(2);
    const script = scriptFor({ bed: 'blanket', isAwake: false }, { do: 'greet', place });
    expect(script.isWalk).toBe(true);
    expect(every(script.seconds).some((s) => Math.hypot(poseAt(script, s).x - there.x, poseAt(script, s).z - there.z) < 0.05)).toBe(true);
    expect(script.after).toEqual({ bed: 'blanket', isAwake: true });
  });
});

it('does nothing when there is nothing to do', () => {
  expect(scriptFor({ bed: 'kennel', isAwake: false }, { do: 'move', to: 'kennel' }).steps).toHaveLength(0);
  expect(scriptFor({ bed: 'kennel', isAwake: false }, { do: 'sleep' }).steps).toHaveLength(0);
});

it('sleeps nearly always', () => {
  for (let i = 0; i < 40; i++) {
    expect(pauseBefore(i, false)).toBeGreaterThanOrEqual(120);
    expect(pauseBefore(i, true)).toBeLessThan(10);
  }
});

it('goes to his kennel when the lamps are on, and does not walk to and fro at dusk', () => {
  expect(bedFor(0)).toBe('blanket');
  expect(bedFor(1)).toBe('kennel');
  expect(bedFor(0.5, 'blanket')).toBe('blanket');
  expect(bedFor(0.5, 'kennel')).toBe('kennel');
});
