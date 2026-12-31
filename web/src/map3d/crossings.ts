import type { Box, Points } from '../ride/tiles';
import { crossingsOf, type Edge } from './bridges';
import { type Colour, hex, parts, type SolidBuilder } from './solid';
import type { Tile, Way } from './tile';
import { widthOf } from './widths';

// Where a road crosses a railway at the same height: the rails go through the road, and there are barriers, lights and the crossed sign.

export interface Crossing {
  road: Way;
  /** Before the first rail and behind the last one, in the direction of the road, with that direction. */
  ends: readonly [End, End];
  /** The parts of the rails that lie in the road. */
  rails: Points[];
  /** Both ends again, in metres along the road. */
  from: number;
  to: number;
}
interface End { x: number; z: number; dx: number; dz: number }

const kinds = new Set<Way['kind']>(['primary', 'secondary', 'tertiary', 'street', 'track']);
/** Tracks that are so close to each other have one crossing together, in metres. */
const together = 24;
/** The barriers stand so many metres before the first rail. */
const before = 6.5;

export function findCrossings(tile: Tile, raised: ReadonlyMap<Way, readonly Edge[]>): Crossing[] {
  const rails = tile.ways.filter((w) => w.kind === 'rail' && !w.isBridge && !w.isTunnel);
  const found: Crossing[] = [];
  if (!rails.length) return found;
  /** Whether a road or a railway lies on the land at a place. */
  const isFlat = (way: Way, x: number, z: number) => !raised.get(way)?.some((e) => Math.max(Math.abs(e.from), Math.abs(e.to)) > 0.4 && Math.hypot((e.ax + e.bx) / 2 - x, (e.az + e.bz) / 2 - z) < e.long / 2 + 8);
  for (const road of tile.ways) {
    if (!kinds.has(road.kind) || road.isBridge || road.isTunnel) continue;
    const { points } = road;
    const along = [0];
    for (let i = 2; i < points.length; i += 2) along.push(along.at(-1)! + Math.hypot(points[i]! - points[i - 2]!, points[i + 1]! - points[i - 1]!));
    const hits: { at: number; rail: Points }[] = [];
    for (const rail of rails) {
      if (rail.box[0] > road.box[2] || rail.box[2] < road.box[0] || rail.box[1] > road.box[3] || rail.box[3] < road.box[1]) continue;
      for (const { i, share, x, z, k } of crossingsOf(points, rail.points)) {
        const [rx, rz] = [rail.points[k * 2]! - rail.points[k * 2 - 2]!, rail.points[k * 2 + 1]! - rail.points[k * 2 - 1]!];
        const long = Math.hypot(rx, rz) || 1;
        const [ux, uz] = [points[i * 2]! - points[i * 2 - 2]!, points[i * 2 + 1]! - points[i * 2 - 1]!];
        const sharp = Math.abs(ux * rz - uz * rx) / (long * (Math.hypot(ux, uz) || 1));
        // Where both run almost beside each other, the map is only not exact.
        if (sharp < 0.35 || !isFlat(road, x, z) || !isFlat(rail, x, z)) continue;
        const half = (widthOf[road.kind] / 2 + 1.2) / sharp;
        hits.push({ at: along[i - 1]! + (along[i]! - along[i - 1]!) * share, rail: [x - (rx / long) * half, z - (rz / long) * half, x + (rx / long) * half, z + (rz / long) * half] });
      }
    }
    hits.sort((a, b) => a.at - b.at);
    const place = (at: number): End => {
      let k = 1;
      while (k < along.length - 1 && along[k]! < at) k++;
      const long = along[k]! - along[k - 1]! || 1;
      const [dx, dz] = [(points[k * 2]! - points[k * 2 - 2]!) / long, (points[k * 2 + 1]! - points[k * 2 - 1]!) / long];
      const t = Math.max(0, Math.min(long, at - along[k - 1]!));
      return { x: points[k * 2 - 2]! + dx * t, z: points[k * 2 - 1]! + dz * t, dx, dz };
    };
    for (let i = 0; i < hits.length;) {
      let last = i;
      while (last + 1 < hits.length && hits[last + 1]!.at - hits[last]!.at < together) last++;
      found.push({ road, ends: [place(hits[i]!.at - before), place(hits[last]!.at + before)], rails: hits.slice(i, last + 1).map((h) => h.rail), from: hits[i]!.at - before, to: hits[last]!.at + before });
      i = last + 1;
    }
  }
  return found;
}

const [white, red, grey, black] = ['#f0efea', '#c2352b', '#8d9296', '#1d2124'].map(hex) as [Colour, Colour, Colour, Colour];

/** A bar from one place to another. */
function bar(to: SolidBuilder, a: readonly [number, number, number], b: readonly [number, number, number], thick: number, colour: Colour): void {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const;
  const long = Math.hypot(...d) || 1;
  const f = d.map((v) => v / long) as unknown as [number, number, number];
  // Two directions across it
  const u = Math.abs(f[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const s = [f[1] * u[2]! - f[2] * u[1]!, f[2] * u[0]! - f[0] * u[2]!, f[0] * u[1]! - f[1] * u[0]!];
  const n = Math.hypot(...s) || 1;
  const p = s.map((v) => (v / n) * thick / 2);
  const q = [f[1] * p[2]! - f[2] * p[1]!, f[2] * p[0]! - f[0] * p[2]!, f[0] * p[1]! - f[1] * p[0]!];
  const corner = (end: readonly number[], i: number) => end.map((v, k) => v + (i === 0 || i === 3 ? -1 : 1) * p[k]! + (i < 2 ? -1 : 1) * q[k]!);
  for (let i = 0; i < 4; i++) { const k = (i + 1) % 4; to.face([...corner(a, i), ...corner(a, k), ...corner(b, k), ...corner(b, i)], colour, parts.plain); to.face([...corner(b, i), ...corner(b, k), ...corner(a, k), ...corner(a, i)], colour, parts.plain); }
}

/** Where the post of a barrier stands: on the right side of whoever comes. */
export const postOf = ({ road, ends }: Crossing, i: 0 | 1): End => { const { x, z, dx, dz } = ends[i]; const way = i ? -1 : 1; const out = widthOf[road.kind] / 2 + 1.1; return { x: x - dz * way * out, z: z + dx * way * out, dx: dx * way, dz: dz * way }; };

/** Posts and signs on both sides of the railway. */
export function addCrossing(to: SolidBuilder, { road, ends }: Crossing, box: Box, landAt: (x: number, z: number) => number): void {
  const half = widthOf[road.kind] / 2;
  ends.forEach((end, i) => {
    // Whoever comes sees them on the right side.
    const way = i ? -1 : 1;
    const [dx, dz] = [end.dx * way, end.dz * way];
    const [sx, sz] = [-dz, dx];
    const [x, z] = [end.x + sx * (half + 1.1), end.z + sz * (half + 1.1)];
    if (x < box[0] || z < box[1] || x >= box[2] || z >= box[3]) return;
    const y = landAt(x, z);
    const at = (ahead: number, up: number, side: number): [number, number, number] => [x + dx * ahead + sx * side, y + up, z + dz * ahead + sz * side];
    bar(to, at(0, -0.3, 0), at(0, 3.5, 0), 0.16, grey);
    // The crossed sign, and two red lights below it
    for (const k of [1, -1]) { bar(to, at(-0.1, 2.75, -0.6 * k), at(-0.1, 3.45, 0.6 * k), 0.17, white); for (const e of [1, -1]) bar(to, at(-0.12, 3.1 + 0.27 * e, 0.46 * k * e), at(-0.12, 3.1 + 0.35 * e, 0.6 * k * e), 0.18, red); }
    if (road.kind === 'track') return;
    bar(to, at(-0.02, 2.2, -0.5), at(-0.02, 2.2, 0.5), 0.34, black);
    // The lamps and the barrier move, so they are not a part of the land, see trains.ts.
    bar(to, at(0.7, -0.3, 0), at(0.7, 1.25, 0), 0.5, grey);
  });
}
