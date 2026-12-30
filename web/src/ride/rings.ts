import type { Path } from './path';
import type { Land, LineKind } from './tiles';

// Roundabouts. On the map they are small rings, and here they would be four times smaller still. This part finds those on the way of the truck.

/** A roundabout of the map, with its middle and the radius of its line. */
export interface Circle { x: number; z: number; radius: number }

/** The radius that a ring of the map can have, in metres on the screen. */
const [least, most] = [1.6, 17];
const roads: ReadonlySet<LineKind> = new Set(['street', 'ramp', 'road', 'dual', 'motorway']);

/** A piece of a line that bends evenly: its circle, and the directions from the middle that it covers. */
interface Arc extends Circle { from: number; sweep: number }

/** The circle that fits some points best. */
function circleOf(points: readonly number[], from: number, to: number): Circle | null {
  const count = to - from + 1;
  let [mx, mz] = [0, 0];
  for (let i = from; i <= to; i++) {
    mx += points[i * 2]! / count;
    mz += points[i * 2 + 1]! / count;
  }
  let [uu, uv, vv, p, q] = [0, 0, 0, 0, 0];
  for (let i = from; i <= to; i++) {
    const [u, v] = [points[i * 2]! - mx, points[i * 2 + 1]! - mz];
    uu += u * u;
    uv += u * v;
    vv += v * v;
    p += (u * (u * u + v * v)) / 2;
    q += (v * (u * u + v * v)) / 2;
  }
  const whole = uu * vv - uv * uv;
  if (Math.abs(whole) < 1e-6) return null;
  const [cu, cv] = [(p * vv - q * uv) / whole, (q * uu - p * uv) / whole];
  return { x: mx + cu, z: mz + cv, radius: Math.sqrt(cu * cu + cv * cv + (uu + vv) / count) };
}

/** The angle at a middle from one point of a line to the next one. */
const angleAt = (points: readonly number[], i: number, x: number, z: number) => {
  const [ax, az, bx, bz] = [points[i * 2 - 2]! - x, points[i * 2 - 1]! - z, points[i * 2]! - x, points[i * 2 + 1]! - z];
  return Math.atan2(ax * bz - az * bx, ax * bx + az * bz);
};

/** All pieces of a line that could belong to a ring. */
function arcsOf(points: readonly number[]): Arc[] {
  const count = points.length / 2;
  const arcs: Arc[] = [];
  let from = 0;
  while (from + 2 < count) {
    // As long as the line goes on around the same middle
    let best: { to: number; circle: Circle } | null = null;
    for (let to = from + 2; to < count; to++) {
      const circle = circleOf(points, from, to);
      if (!circle || circle.radius < least || circle.radius > most) break;
      const { x, z, radius } = circle;
      let [isRound, turn] = [true, 0];
      for (let i = from; i <= to && isRound; i++) {
        isRound = Math.abs(Math.hypot(points[i * 2]! - x, points[i * 2 + 1]! - z) - radius) < 0.35 + radius * 0.07;
        if (i === from) continue;
        const angle = angleAt(points, i, x, z);
        if (turn && Math.sign(angle) !== Math.sign(turn)) isRound = false;
        turn += angle;
      }
      if (!isRound) break;
      best = { to, circle };
    }
    if (!best) {
      from++;
      continue;
    }
    const { x, z } = best.circle;
    let sweep = 0;
    for (let i = from + 1; i <= best.to; i++) sweep += angleAt(points, i, x, z);
    if (Math.abs(sweep) > 0.7) arcs.push({ ...best.circle, from: Math.atan2(points[from * 2 + 1]! - z, points[from * 2]! - x), sweep });
    from = best.to;
  }
  return arcs;
}

/** The rings that the truck goes around. They can be cut at the edge of a tile, so all tiles around come together. */
export function findRings(lands: readonly Pick<Land, 'lines'>[], path: Path, near: (box: readonly [number, number, number, number], more: number) => number[]): Circle[] {
  const groups: { arcs: Arc[]; x: number; z: number; radius: number }[] = [];
  for (const { lines } of lands) for (const { kind, points, box, isBridge, isTunnel } of lines) {
    if (!roads.has(kind) || isBridge || isTunnel || points.length < 6 || !near(box, 24).length) continue;
    for (const arc of arcsOf(points)) {
      const same = (g: Circle) => 0.8 + 0.25 * Math.min(g.radius, arc.radius);
      const group = groups.find((g) => Math.hypot(g.x - arc.x, g.z - arc.z) < same(g) && Math.abs(g.radius - arc.radius) < same(g));
      if (!group) {
        groups.push({ arcs: [arc], x: arc.x, z: arc.z, radius: arc.radius });
        continue;
      }
      group.arcs.push(arc);
      const sum = group.arcs.reduce((s, a) => s + Math.abs(a.sweep), 0);
      for (const key of ['x', 'z', 'radius'] as const) group[key] = group.arcs.reduce((s, a) => s + a[key] * Math.abs(a.sweep), 0) / sum;
    }
  }
  return groups.flatMap(({ arcs, x, z, radius }) => {
    // How much of the circle there is
    const parts = new Set<number>();
    for (const { from, sweep } of arcs) for (let k = 0; k <= 24; k++) parts.add(Math.floor((((((from + (sweep * k) / 24) / (2 * Math.PI)) % 1) + 1) % 1) * 24));
    if (parts.size < 15) return [];
    let closest = Infinity;
    for (const i of near([x, z, x, z], radius + 6)) closest = Math.min(closest, Math.hypot(path.x[i]! - x, path.z[i]! - z));
    return closest < radius + 2.5 ? [{ x, z, radius }] : [];
  });
}
