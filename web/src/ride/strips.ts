import type { OwnRoad, Raised, Strand } from './net';
import type { MeshBuilder, Tone } from './pieces';
import type { LineKind, Points } from './tiles';

// Draws the other roads: flat ones are painted on the land, and those that are higher get banks, walls and bridges of their own.

type Spot = [x: number, z: number];

/** Which way a road looks to its right at each point, a little longer in a bend, so that both parts of the bend fit together. */
const normals = new WeakMap<Strand, Float64Array>();
function normalsOf(way: Strand): Float64Array {
  let all = normals.get(way);
  if (all) return all;
  const { x, z } = way;
  all = new Float64Array(x.length * 2);
  let before: Spot | null = null;
  for (let i = 0; i < x.length; i++) {
    let after: Spot | null = null;
    for (let k = i + 1; k < x.length && !after; k++) {
      const [wx, wz] = [x[k]! - x[i]!, z[k]! - z[i]!];
      const long = Math.hypot(wx, wz);
      if (long > 0.01) after = [-wz / long, wx / long];
    }
    const [a, b]: [Spot, Spot] = [before ?? after ?? [1, 0], after ?? before ?? [1, 0]];
    const [mx, mz] = [a[0] + b[0], a[1] + b[1]];
    const square = mx * mx + mz * mz;
    const long = square > 0.5 ? 2 / square : 1;
    all[i * 2] = square > 0.5 ? mx * long : b[0];
    all[i * 2 + 1] = square > 0.5 ? mz * long : b[1];
    before = after ?? before;
  }
  normals.set(way, all);
  return all;
}

/** Where a road meets another one, its end gets wider, so that the corners are round. */
const flareAt = (way: Strand, i: number) => (i === 0 ? way.flares[0] : i === way.x.length - 1 ? way.flares[1] : 0);

/** A place beside a point of a road: metres to its right. What is not on the asphalt makes room for its wider end. */
export function besidePoint(way: Strand, i: number, beside: number): Spot {
  const all = normalsOf(way);
  const right = Math.abs(beside) >= way.width / 2 - 0.01 ? beside + Math.sign(beside) * flareAt(way, i) : beside;
  return [way.x[i]! + all[i * 2]! * right, way.z[i]! + all[i * 2 + 1]! * right];
}

/** Lines on the asphalt, in metres to the right of the middle. */
export const linesOf = (kind: LineKind, width: number): { edges: number[]; dashed: number[] } => {
  const edge = width / 2 - 0.35;
  switch (kind) {
    case 'motorway': return { edges: [-edge, edge - 1.9], dashed: [-0.95] };
    case 'dual': return { edges: [-edge, edge], dashed: [0] };
    case 'road': return { edges: [-edge, edge], dashed: [0] };
    case 'ramp': return { edges: [-edge, edge], dashed: [] };
    default: return { edges: [], dashed: [] };
  }
};
/** Metres of what lies beside the asphalt: a kerb in towns, and sand beside fields. */
export const shoulderOf = (isTown: boolean) => (isTown ? 0.45 : 0.9);
export const sideTone = (isTown: boolean): Tone => (isTown ? 'paved' : 'side');
export const isPaved = (kind: LineKind) => kind !== 'track' && kind !== 'rail';
export const toneOfWay = (kind: LineKind): Tone => (kind === 'track' ? 'track' : kind === 'rail' ? 'gravel' : kind === 'street' ? 'lane' : 'asphalt');

/** Some parts of a road that are drawn as one: from its first point to its last one. */
export interface Run { at: number; until: number }

/** Metres that a run can be long, and that the road can be beside it. */
const [longest, bend] = [64, 0.13];

/** Joins parts that lie in a straight line. `ats` are the parts in their order, and `isSame` tells whether two of them look the same. */
export function runsOf(way: Strand, ats: readonly number[], isSame: (a: number, b: number) => boolean, isEven: (from: number, i: number, to: number, share: number) => boolean = () => true): Run[] {
  const runs: Run[] = [];
  const { x, z, along } = way;
  const last = x.length - 2;
  for (const at of ats) {
    const run = runs.at(-1);
    // The wider ends of a road have a shape of their own.
    const isFree = run && run.until === at && !(way.flares[0] && (run.at === 0 || at === 0)) && !(way.flares[1] && at === last) && isSame(run.at, at) && along[at + 1]! - along[run.at]! < longest;
    if (isFree) {
      const [ax, az, dx, dz] = [x[run.at]!, z[run.at]!, x[at + 1]! - x[run.at]!, z[at + 1]! - z[run.at]!];
      const long = Math.hypot(dx, dz) || 1;
      let fits = true;
      for (let i = run.at + 1; i <= at && fits; i++) {
        const share = ((x[i]! - ax) * dx + (z[i]! - az) * dz) / (long * long);
        fits = Math.abs((x[i]! - ax) * dz - (z[i]! - az) * dx) / long < bend && isEven(run.at, i, at + 1, share);
      }
      if (fits) {
        run.until = at + 1;
        continue;
      }
    }
    runs.push({ at, until: at + 1 });
  }
  return runs;
}

/** A part of a road from one point to the next, or to a later one, as a flat shape: from one line beside its middle to another one. */
export function stripAt(way: Strand, i: number, left: number, right: number, from = 0, to = 1, until = i + 1): Points {
  const [a, b, c, d] = [besidePoint(way, i, left), besidePoint(way, i, right), besidePoint(way, until, right), besidePoint(way, until, left)];
  const mix = (p: Spot, q: Spot, t: number): Spot => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
  return [...mix(a, d, from), ...mix(b, c, from), ...mix(b, c, to), ...mix(a, d, to)];
}

/** Where the stop lines of a road are: the part that each one is on, its share of that part, and which way one comes. */
export function stopsOf(way: Strand): { at: number; share: number; way: 1 | -1 }[] {
  return ([0, 1] as const).flatMap((end) => {
    const from = way.stops[end];
    if (!from) return [];
    const last = way.x.length - 1;
    const goal = end ? way.along[last]! - from : way.along[0]! + from;
    let at = 0;
    while (at < last - 1 && way.along[at + 1]! < goal) at++;
    return [{ at, share: Math.max(0, Math.min(1, (goal - way.along[at]!) / (way.along[at + 1]! - way.along[at]! || 1))), way: end ? 1 as const : -1 as const }];
  });
}

/** Roads that lie on banks and bridges. All corners are counted from `x0` and `z0`. */
export function addRaised(mesh: MeshBuilder, parts: readonly Raised[], own: OwnRoad, x0: number, z0: number): void {
  const all = new Map<Strand, Map<number, Raised>>();
  for (const p of parts) {
    let of = all.get(p.way);
    if (!of) all.set(p.way, of = new Map());
    of.set(p.at, p);
  }
  const drawn = [...all].flatMap(([way, of]) => {
    /** Beside something else, the foot of a bank changes from part to part. */
    const isNarrow = (p: Raised) => !p.isDeck && (Math.abs(way.side[p.at]!) < 26 || Math.min(way.free[0][p.at]!, way.free[1][p.at]!) < 2 + 1.5 * (p.from - p.low));
    const isSame = (a: number, b: number) => { const [p, q] = [of.get(a)!, of.get(b)!]; return p.isDeck === q.isDeck && !p.slim && !q.slim && way.bare[a] === way.bare[b] && !isNarrow(p) && !isNarrow(q); };
    return runsOf(way, [...of.keys()].sort((a, b) => a - b), isSame, (first, i, last, share) => {
      const [p, q, r] = [of.get(first)!, of.get(i)!, of.get(last - 1)!];
      return Math.abs(p.from + (r.to - p.from) * share - q.from) < 0.05 && (p.isDeck || Math.abs(p.low + (r.end - p.low) * share - q.low) < 0.1);
    }).map(({ at, until }) => { const [p, q] = [of.get(at)!, of.get(until - 1)!]; return { way, at, until, from: p.from, to: q.to, low: p.low, end: q.end, isDeck: p.isDeck, slim: p.slim }; });
  });
  for (const p of drawn) {
    const { way, at, until, from, to, low, end, isDeck, slim } = p;
    const { width, kind } = way;
    const half = width / 2;
    const corner = (i: number, right: number, y: number): [number, number, number] => { const [x, z] = besidePoint(way, i, right); return [x - x0, y, z - z0]; };
    const strip = (left: number, right: number, tone: Tone, up = 0, a = 0, b = 1) => {
      const mix = (i: 0 | 1, side: number, t: number): [number, number, number] => {
        const [u, v] = [corner(at, side, from + up), corner(until, side, to + up)];
        return i ? v : [u[0] + (v[0] - u[0]) * t, u[1] + (v[1] - u[1]) * t, u[2] + (v[2] - u[2]) * t];
      };
      mesh.quad(mix(0, left, a), mix(0, right, a), b === 1 ? mix(1, right, 1) : mix(0, right, b), b === 1 ? mix(1, left, 1) : mix(0, left, b), tone);
    };
    /** A line across, on one half of the asphalt. */
    const stopLine = (left: number, right: number, a: number, b: number) => {
      const across = (side: number, t: number): [number, number, number] => { const [u, v] = [corner(at, side, from + 0.035), corner(until, side, to + 0.035)]; return [u[0] + (v[0] - u[0]) * t, u[1] + (v[1] - u[1]) * t, u[2] + (v[2] - u[2]) * t]; };
      mesh.quad(across(left, a), across(right, a), across(right, b), across(left, b), 'line');
    };
    if (slim) {
      // There is no room for all of it, so it is only asphalt with a wall.
      const [left, right] = [slim[0] - half, half - slim[1]];
      strip(left, right, toneOfWay(kind));
      for (const side of [left, right]) {
        const [a, b, c, d] = [corner(at, side, from), corner(until, side, to), corner(until, side, isDeck ? to - 0.9 : end - 0.2), corner(at, side, isDeck ? from - 0.9 : low - 0.2)];
        mesh.quad(a, b, c, d, 'concrete');
        mesh.quad(b, a, d, c, 'concrete');
      }
      continue;
    }
    strip(-half, half, toneOfWay(kind));
    if (isPaved(kind)) {
      const { edges, dashed } = linesOf(kind, width);
      edges.forEach((side, k) => { if (!(way.bare[at]! & (1 << k))) strip(side - 0.09, side + 0.09, 'line', 0.03); });
      for (let i = at + (at % 2); i < until; i += 2) if (!(way.bare[i]! & 4)) for (const side of dashed) {
        const [a, b] = [way.along[i]!, way.along[i + 1]!].map((v) => (v - way.along[at]!) / (way.along[until]! - way.along[at]! || 1)) as [number, number];
        strip(side - 0.08, side + 0.08, 'line', 0.03, a + (b - a) * 0.1, a + (b - a) * 0.8);
      }
    }
    for (const stop of stopsOf(way)) if (stop.at >= at && stop.at < until && isPaved(kind)) {
      const long = way.along[until]! - way.along[at]! || 1;
      const share = 0.5 / Math.max(1, long);
      const a = Math.min(1 - share, (way.along[stop.at]! + (way.along[stop.at + 1]! - way.along[stop.at]!) * stop.share - way.along[at]!) / long);
      stopLine(stop.way > 0 ? 0 : 0.1 - half, stop.way > 0 ? half - 0.1 : 0, a, a + share);
    }
    if (isDeck) {
      const thick = 0.9;
      mesh.quad(corner(at, half, from - thick), corner(at, -half, from - thick), corner(until, -half, to - thick), corner(until, half, to - thick), 'deck');
      for (const side of [-1, 1]) {
        const out = side * (half + 0.12);
        mesh.quad(corner(at, out, from - thick), corner(until, out, to - thick), corner(until, out, to + 0.12), corner(at, out, from + 0.12), 'deck');
        strip(Math.min(side * half, out), Math.max(side * half, out), 'concrete', 0.12);
        mesh.quad(corner(at, out, from + 0.7), corner(until, out, to + 0.7), corner(until, out, to + 0.85), corner(at, out, from + 0.85), 'steel');
      }
    } else {
      const isTown = way.isTown[at] === 1;
      const wide = isPaved(kind) ? shoulderOf(isTown) : 0.45;
      for (const side of [-1, 1]) {
        // In a junction, the asphalt goes on.
        const room = way.free[side < 0 ? 0 : 1][at]!;
        if (way.bare[at]! & (side < 0 ? 1 : 2) || room < 0.25) continue;
        strip(side < 0 ? -half - wide : half, side < 0 ? -half : half + wide, sideTone(isTown));
        const edge = side * (half + wide);
        // A bank needs room. Towards the own road there may be none, and then it becomes a wall.
        const foot = (i: number, high: number) => {
          const wish = Math.max(0.05, Math.min(0.5 + high * 1.5, room - wide - 0.3));
          const [sample, away] = [way.sample[i]!, way.side[i]!];
          if (sample < 0) return wish;
          const { far, right } = own.edgesAt(Math.round(sample));
          const isTowards = isFacing(way, i, side);
          const free = (away > 0 ? away - right : far - away) - half - wide - 0.5;
          return isTowards ? Math.max(0.05, Math.min(wish, free)) : wish;
        };
        const [a, b] = [foot(at, from - low), foot(until, to - end)];
        const isWall = (a < (from - low) * 0.8 && from - low > 0.4) || (b < (to - end) * 0.8 && to - end > 0.4);
        mesh.quad(corner(at, edge, from), corner(until, edge, to), corner(until, edge + side * b, end - 0.15), corner(at, edge + side * a, low - 0.15), isWall ? 'concrete' : 'bank');
      }
    }
    // Where the bridge ends, its bank has a wall, and where the bank ends high up, too.
    for (const [i, y, ground, near] of [[at, from, low, at - 1], [until, to, end, until]] as const) {
      const beside = all.get(way)!.get(near);
      if (isDeck || (beside ? !beside.isDeck : y - ground < 1)) continue;
      const wide = half + 0.5;
      mesh.quad(corner(i, -wide, y - 0.02), corner(i, wide, y - 0.02), corner(i, wide, ground - 0.4), corner(i, -wide, ground - 0.4), 'concrete');
    }
  }
}

/** Whether one side of a road looks to the own road. */
function isFacing(way: Strand, i: number, side: number): boolean {
  const k = i + 1 < way.x.length ? i + 1 : i - 1;
  const forwards = k > i;
  // The own road is on the left of everything on its right. Which side that is here depends on where this road leads.
  const same = way.sample[k]! >= way.sample[i]! === forwards;
  return way.side[i]! > 0 ? (same ? side < 0 : side > 0) : same ? side > 0 : side < 0;
}
