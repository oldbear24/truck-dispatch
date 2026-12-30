import type { Line, LineKind } from './tiles';

// Roundabouts. On the map they are small rings with five to twelve corners, and here they would be four times smaller still. This part finds
// them: it goes around each closed block between the roads, and those that are small and round are roundabouts.

/** A roundabout of the map, with its middle and the radius of its line. */
export interface Circle { x: number; z: number; radius: number }

/** The radius that a ring can have, in metres on the screen. Larger round things are the loops of motorway junctions. */
const [least, most] = [1.5, 9.5];
const roads: ReadonlySet<LineKind> = new Set(['street', 'ramp', 'road', 'dual']);
/** How round it has to be: 1 is a circle, and a square block of a town has 0.79. */
const roundest = 0.82;
/** Metres that can be missing in a ring. */
const gap = 2.6;

/** All small rings among some lines, which end at the edges of their tiles. */
export function findRings(lines: readonly Pick<Line, 'kind' | 'points' | 'isBridge' | 'isTunnel'>[]): Circle[] {
  // The map rounds, so points that are very close are the same.
  const cells = new Map<string, number[]>();
  const [x, z]: [number[], number[]] = [[], []];
  const nodeAt = (px: number, pz: number): number => {
    const [a, b] = [Math.floor(px), Math.floor(pz)];
    for (let i = a - 1; i <= a + 1; i++) for (let k = b - 1; k <= b + 1; k++) for (const n of cells.get(`${i} ${k}`) ?? []) if (Math.hypot(x[n]! - px, z[n]! - pz) < 0.45) return n;
    const key = `${a} ${b}`;
    const list = cells.get(key);
    if (list) list.push(x.length);
    else cells.set(key, [x.length]);
    x.push(px);
    z.push(pz);
    return x.length - 1;
  };
  /** All corners around one, as far as a line of a ring can be long. */
  const near = (n: number): number[] => {
    const all: number[] = [];
    for (let i = Math.floor(x[n]!) - 9; i <= x[n]! + 9; i++) for (let k = Math.floor(z[n]!) - 9; k <= z[n]! + 9; k++) all.push(...(cells.get(`${i} ${k}`) ?? []));
    return all;
  };
  const next = new Map<number, { to: number; kind: LineKind }[]>();
  const join = (a: number, b: number, kind: LineKind) => {
    const list = next.get(a);
    if (!list) next.set(a, [{ to: b, kind }]);
    else if (!list.some((e) => e.to === b)) list.push({ to: b, kind });
  };
  for (const { kind, points, isBridge, isTunnel } of lines) {
    if (!roads.has(kind) || isBridge || isTunnel) continue;
    let before = nodeAt(points[0]!, points[1]!);
    for (let i = 2; i < points.length; i += 2) {
      const now = nodeAt(points[i]!, points[i + 1]!);
      if (now === before) continue;
      join(before, now, kind);
      join(now, before, kind);
      before = now;
    }
  }
  // A road can end on another one between two of its corners, or some centimetres before it, because the map has been made simpler.
  for (const [n, list] of [...next]) {
    if (list.length !== 1) continue;
    let [best, a, b] = [gap, -1, -1];
    for (const m of near(n)) for (const { to } of next.get(m) ?? []) {
      if (m > to || m === n || to === n || m === list[0]!.to || to === list[0]!.to) continue;
      const [dx, dz] = [x[to]! - x[m]!, z[to]! - z[m]!];
      const t = Math.max(0, Math.min(1, ((x[n]! - x[m]!) * dx + (z[n]! - z[m]!) * dz) / (dx * dx + dz * dz || 1)));
      const away = Math.hypot(x[m]! + dx * t - x[n]!, z[m]! + dz * t - z[n]!);
      if (away < best) [best, a, b] = [away, t > 0.85 ? to : m, t > 0.15 && t < 0.85 ? to : -1];
    }
    if (a < 0) continue;
    const { kind } = list[0]!;
    for (const other of b < 0 ? [a] : [a, b]) {
      join(n, other, kind);
      join(other, n, kind);
    }
    // The part between both goes over the new corner now.
    if (b >= 0) for (const [p, q] of [[a, b], [b, a]] as const) next.set(p, next.get(p)!.filter((e) => e.to !== q));
  }
  // At each junction, the roads in the order of their directions
  const angle = (from: number, to: number) => Math.atan2(z[to]! - z[from]!, x[to]! - x[from]!);
  for (const [n, list] of next) list.sort((a, b) => angle(n, a.to) - angle(n, b.to));

  const used = new Set<string>();
  const found: Circle[] = [];
  for (const [first, list] of next) for (const { to: second } of list) {
    if (used.has(`${first} ${second}`)) continue;
    const ring = [first];
    let [from, at, long, ramps] = [first, second, 0, 0];
    let isClosed = false;
    // Always the next road on the same side, until one is back
    for (let count = 0; count < 40 && long < 2 * Math.PI * most * 1.15; count++) {
      used.add(`${from} ${at}`);
      const all = next.get(at)!;
      const part = Math.hypot(x[at]! - x[from]!, z[at]! - z[from]!);
      long += part;
      const back = all.findIndex((e) => e.to === from);
      if (all[back]!.kind === 'ramp') ramps += part;
      if (at === first) {
        isClosed = true;
        break;
      }
      ring.push(at);
      [from, at] = [at, all[(back + 1) % all.length]!.to];
    }
    if (!isClosed || ring.length < 5 || new Set(ring).size !== ring.length || ramps > long * 0.4) continue;
    let [area, mx, mz] = [0, 0, 0];
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length]!;
      // Counted from the first corner, because the numbers are large.
      const [ax, az, bx, bz] = [x[a]! - x[first]!, z[a]! - z[first]!, x[b]! - x[first]!, z[b]! - z[first]!];
      const cross = ax * bz - bx * az;
      area += cross / 2;
      mx += ((ax + bx) * cross) / 6;
      mz += ((az + bz) * cross) / 6;
    });
    // The other side of the same ring is the whole world around it.
    if (Math.abs(area) < 4) continue;
    const radius = Math.sqrt(Math.abs(area) / Math.PI);
    if (radius < least || radius > most || (4 * Math.PI * Math.abs(area)) / long ** 2 < roundest) continue;
    const middle = { x: x[first]! + mx / area, z: z[first]! + mz / area };
    if (ring.some((n) => Math.abs(Math.hypot(x[n]! - middle.x, z[n]! - middle.z) / radius - 1) > 0.42)) continue;
    if (!found.some((c) => Math.hypot(c.x - middle.x, c.z - middle.z) < 3)) found.push({ ...middle, radius });
  }
  return found;
}
