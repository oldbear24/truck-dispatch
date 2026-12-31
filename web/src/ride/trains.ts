import type { Net, Strand } from './net';
import { chance } from './path';

// Trains on the railways beside the road. A train is there as a whole or not at all, and each coach stands with both ends on the track.

/** Metres from one coach to the next, and from its middle to its wheels. */
export const [coachLong, wheelsAt] = [13.6, 4.4];
/** Coaches of a train, and the length of the track that belongs to one train, counted in coaches. */
const [coaches, stretch] = [6, 11];
/** Between two coaches, the track bends at most so much, in radians. Tighter bends look wrong with such long coaches. */
const mostBend = 0.32;

export interface Coach { x: number; z: number; /** Where its two pairs of wheels are. */ front: readonly [x: number, z: number]; back: readonly [x: number, z: number]; isFirst: boolean; luck: number; /** The part of the track below its middle. */ way: Strand; at: number; /** The first and the last part below it. */ below: readonly [from: number, to: number] }

const known = new WeakMap<Net, readonly Coach[]>();

/** All coaches of a net. Every square asks for them, and gets the same ones. */
export function coachesOf(net: Net): readonly Coach[] {
  let all = known.get(net);
  if (!all) known.set(net, (all = placeTrains(net.ways)));
  return all;
}

export function placeTrains(ways: readonly Strand[]): Coach[] {
  const all: Coach[] = [];
  for (const way of ways) {
    if (way.kind !== 'rail') continue;
    const long = way.along.at(-1)!;
    let i = 0;
    const pointAt = (along: number) => {
      while (i > 0 && way.along[i]! > along) i--;
      while (i < way.along.length - 2 && way.along[i + 1]! < along) i++;
      const t = (along - way.along[i]!) / Math.max(0.01, way.along[i + 1]! - way.along[i]!);
      return { x: way.x[i]! + (way.x[i + 1]! - way.x[i]!) * t, z: way.z[i]! + (way.z[i + 1]! - way.z[i]!) * t, at: i };
    };
    for (let n = 0; (n * stretch + coaches) * coachLong < long; n++) {
      const luck = chance(n, Math.round(way.x[0]!), 217);
      const from = (n * stretch + 0.5) * coachLong;
      // Nothing stands on a bridge over the road, because the land would go through it.
      if (way.over.some((k) => way.along[k]! > from - 45 && way.along[k]! < from + coaches * coachLong + 45)) continue;
      const train = Array.from({ length: coaches }, (_, k): Coach => {
        const [front, middle, back] = [-wheelsAt, 0, wheelsAt].map((by) => pointAt(from + k * coachLong + by)) as [ReturnType<typeof pointAt>, ReturnType<typeof pointAt>, ReturnType<typeof pointAt>];
        return { x: (front.x + back.x) / 2, z: (front.z + back.z) / 2, front: [front.x, front.z], back: [back.x, back.z], isFirst: k === 0, luck, way, at: middle.at, below: [front.at, back.at] };
      });
      const turnOf = ({ front, back }: Coach) => Math.atan2(back[1] - front[1], back[0] - front[0]);
      const isGood = train.every((c, k) => {
        const side = Math.abs(way.side[c.at]!);
        if (side < 16 || side > 190 || way.hidden.subarray(c.below[0], c.below[1] + 1).some(Boolean)) return false;
        const bend = k ? Math.abs(Math.atan2(Math.sin(turnOf(c) - turnOf(train[k - 1]!)), Math.cos(turnOf(c) - turnOf(train[k - 1]!)))) : 0;
        // On this small land, two tracks can lie one metre apart. Only one of them has a train then.
        return bend < mostBend && !all.some((o) => Math.hypot(o.x - c.x, o.z - c.z) < coachLong + 3 && Math.abs((o.x - c.x) * Math.sin(turnOf(c)) - (o.z - c.z) * Math.cos(turnOf(c))) < 3.6);
      });
      if (isGood) all.push(...train);
    }
  }
  return all;
}
