import { average, type Path, step } from './path';
import type { Line, LineKind } from './tiles';

// The way of the truck begins and ends at a place where it is loaded. The street goes on there, and one sees that while it stands.

const roads: ReadonlySet<LineKind> = new Set(['motorway', 'dual', 'road', 'street', 'ramp']);

/** The places of the samples before the first one, or behind the last one, along the streets of the map. */
export function alongStreets(path: Path, lines: readonly Pick<Line, 'kind' | 'points' | 'isTunnel'>[], isEnd: boolean): { from: number; x: Float64Array; z: Float64Array } | null {
  const { first, last, count } = path;
  const at = isEnd ? last : first;
  const many = isEnd ? count - 1 - last : first;
  if (many < 1) return null;
  const inner = isEnd ? Math.max(first, at - 4) : Math.min(last, at + 4);
  const [px, pz] = [path.x[at]!, path.z[at]!];
  const all = lines.filter((l) => roads.has(l.kind) && !l.isTunnel);
  const unit = (dx: number, dz: number): [number, number] => { const long = Math.hypot(dx, dz) || 1; return [dx / long, dz / long]; };
  let [dx, dz] = unit(px - path.x[inner]!, pz - path.z[inner]!);

  // The street that the truck stands on
  let [best, line, part, way] = [16, -1, 0, 1];
  all.forEach(({ points }, n) => {
    for (let i = 0; i + 2 < points.length; i += 2) {
      const [ax, az, bx, bz] = [points[i]!, points[i + 1]!, points[i + 2]!, points[i + 3]!];
      const [wx, wz] = [bx - ax, bz - az];
      const t = Math.max(0, Math.min(1, ((px - ax) * wx + (pz - az) * wz) / (wx * wx + wz * wz || 1)));
      const [ux, uz] = unit(wx, wz);
      const straight = ux * dx + uz * dz;
      const cost = Math.hypot(ax + wx * t - px, az + wz * t - pz) + 12 * (1 - Math.abs(straight));
      if (cost < best) [best, line, part, way] = [cost, n, i, straight > 0 ? 1 : -1];
    }
  });

  const spots: [number, number][] = [[px, pz]];
  let long = 0;
  const goal = (many + 1) * step;
  const add = (x: number, z: number) => {
    const [bx, bz] = spots.at(-1)!;
    const part = Math.hypot(x - bx, z - bz);
    if (part < 0.3) return;
    [dx, dz] = [(x - bx) / part, (z - bz) / part];
    long += part;
    spots.push([x, z]);
  };
  const used = new Set<number>();
  while (line >= 0 && long < goal) {
    const { points } = all[line]!;
    used.add(line);
    let i = way > 0 ? part + 2 : part;
    // What lies behind the truck already is left out.
    for (; i >= 0 && i < points.length && long < goal; i += 2 * way) {
      const [x, z] = [points[i]!, points[i + 1]!];
      if (spots.length === 1 && (x - px) * dx + (z - pz) * dz < 3) continue;
      add(x, z);
    }
    if (long >= goal) break;
    // The next street goes on as straight as possible.
    const [ex, ez] = way > 0 ? [points.at(-2)!, points.at(-1)!] : [points[0]!, points[1]!];
    let straightest = 0.3;
    line = -1;
    all.forEach((other, n) => {
      if (used.has(n)) return;
      for (let k = 0; k < other.points.length; k += 2) {
        if (Math.hypot(other.points[k]! - ex, other.points[k + 1]! - ez) > 0.6) continue;
        for (const to of [1, -1] as const) {
          const [nx, nz] = [other.points[k + 2 * to], other.points[k + 2 * to + 1]];
          if (nx === undefined || nz === undefined) continue;
          const [ux, uz] = unit(nx - ex, nz - ez);
          if (ux * dx + uz * dz > straightest) [straightest, line, part, way] = [ux * dx + uz * dz, n, to > 0 ? k : k - 2, to];
        }
      }
    });
  }
  // Where no street goes on, the road leads straight into a yard.
  if (long < goal) spots.push([spots.at(-1)![0] + dx * (goal - long + step), spots.at(-1)![1] + dz * (goal - long + step)]);

  // Even steps, away from the truck, with a few samples of its way in front of them to make the bend soft
  const before = 8;
  const [xs, zs] = [new Float64Array(before + many + 1), new Float64Array(before + many + 1)];
  for (let k = 0; k <= before; k++) {
    const i = Math.max(first, Math.min(last, isEnd ? at - before + k : at + before - k));
    [xs[k], zs[k]] = [path.x[i]!, path.z[i]!];
  }
  let [next, done] = [1, 0];
  for (let k = 1; k <= many; k++) {
    const far = k * step;
    for (;;) {
      const [a, b] = [spots[next - 1]!, spots[next]!];
      const size = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (done + size >= far || next === spots.length - 1) {
        const t = size ? (far - done) / size : 0;
        [xs[before + k], zs[before + k]] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        break;
      }
      done += size;
      next++;
    }
  }
  const [sx, sz] = [xs, zs].map((v) => average(average(v, (i) => (i > before ? Math.min(2.5, i - before) : 0)), (i) => (i > before ? Math.min(2.5, i - before) : 0))) as [Float64Array, Float64Array];
  const [x, z] = [sx.slice(before + 1), sz.slice(before + 1)];
  return isEnd ? { from: last + 1, x, z } : { from: 0, x: x.reverse(), z: z.reverse() };
}
