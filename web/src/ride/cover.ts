import { squareSize } from './land';
import type { Maker } from './maker';
import type { Path } from './path';
import { besideWay, Near, tones, type Tone } from './pieces';
import { pieceLength, type RoadPiece } from './road';
import { besidePoint, isPaved } from './strips';

// Only for tests: what lies over a road, although a truck has to fit under it, and what a road looks like from above.

/** A place where something is in the way. */
export interface Cover { what: string; x: number; z: number; sample: number; high: number; points: number }

const cell = 6;
/** Lower than this is a kerb, and higher than this a bridge. */
const [least, room] = [0.22, 4.6];
const solid: ReadonlySet<Tone> = new Set(['bank', 'concrete', 'track', 'gravel', 'lane', 'asphalt', 'side', 'deck', 'verge', 'tunnel']);
const keyOf = (x: number, z: number) => Math.floor(x / cell) * 200_003 + Math.floor(z / cell);

const nearest = (samples: readonly number[], { x: px, z: pz }: Path, x: number, z: number) => samples.reduce((best, i) => (best < 0 || (px[i]! - x) ** 2 + (pz[i]! - z) ** 2 < (px[best]! - x) ** 2 + (pz[best]! - z) ** 2 ? i : best), -1);

export async function findCovers(maker: Maker, path: Path): Promise<{ covers: Cover[]; points: number }> {
  const near = new Near(path);
  const corners: number[] = [];
  const tone: Tone[] = [];
  const cells = new Map<number, number[]>();
  const add = ({ mesh: { position, index, tone: of }, x, z }: RoadPiece) => {
    for (let t = 0; t < index.length; t += 3) {
      const name = tones[of[index[t]!]!]!;
      if (!solid.has(name)) continue;
      const c = [0, 1, 2].map((k) => { const i = index[t + k]! * 3; return [position[i]! + x, position[i + 1]!, position[i + 2]! + z] as const; });
      const [left, right] = [Math.min(...c.map((p) => p[0])), Math.max(...c.map((p) => p[0]))];
      const [top, bottom] = [Math.min(...c.map((p) => p[2])), Math.max(...c.map((p) => p[2]))];
      const id = tone.length;
      tone.push(name);
      corners.push(...c.flat());
      for (let a = Math.floor(left / cell); a <= Math.floor(right / cell); a++) for (let b = Math.floor(top / cell); b <= Math.floor(bottom / cell); b++) {
        const key = a * 200_003 + b;
        const list = cells.get(key);
        if (list) list.push(id);
        else cells.set(key, [id]);
      }
    }
  };

  const spots: { x: number; y: number; z: number; sample: number; kind: string }[] = [];
  for (let piece = 0; piece * pieceLength < path.count - 1; piece++) {
    add(await maker.piece(piece));
    const { road } = maker;
    const [from, to] = [piece * pieceLength, Math.min(path.count - 1, (piece + 1) * pieceLength)];
    for (let i = from; i < to; i++) {
      const { far, right } = road.edgesAt(i);
      const [a, b] = [Math.max(0, i - 1), Math.min(path.count - 1, i + 1)];
      const [dx, dz] = [path.x[b]! - path.x[a]!, path.z[b]! - path.z[a]!];
      const long = Math.hypot(dx, dz) || 1;
      for (let side = far + 0.5; side < right - 0.3; side += 2.4) spots.push({ x: path.x[i]! - (dz / long) * side, y: road.heightAt(i), z: path.z[i]! + (dx / long) * side, sample: i, kind: side > -2.5 ? 'own lane' : 'own road' });
    }
    for (const { way, at, from: low, to: high } of maker.surfacesOf(piece)) {
      if (!isPaved(way.kind)) continue;
      for (const side of [0.4 - way.width / 2, 0, way.width / 2 - 0.4]) {
        const [[ax, az], [bx, bz]] = [besidePoint(way, at, side), besidePoint(way, at + 1, side)];
        const [x, y, z] = [(ax + bx) / 2, (low + high) / 2, (az + bz) / 2];
        // What joins goes on for some metres below the asphalt of the own road, and nobody sees it there.
        if (Math.abs(way.side[at]!) < 34) {
          const i = nearest(near.within([x, z, x, z], 30), path, x, z);
          const { far, right } = road.edgesAt(Math.max(0, i));
          const beside = i < 0 ? Infinity : besideWay(path, [i], x, z);
          if (beside > far - 0.1 && beside < right + 0.1 && road.heightAt(i) - y > -0.1 && road.heightAt(i) - y < 1.2) continue;
        }
        spots.push({ x, y, z, sample: Math.round(way.sample[at]!), kind: way.kind });
      }
    }
  }

  const found = new Map<string, Cover>();
  for (const { x, y, z, sample, kind } of spots) {
    let [best, by]: [number, Tone | null] = [Infinity, null];
    for (const id of cells.get(keyOf(x, z)) ?? []) {
      const c = id * 9;
      const [ax, ay, az, bx, by1, bz, cx, cy, cz] = corners.slice(c, c + 9) as [number, number, number, number, number, number, number, number, number];
      const whole = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(whole) < 1e-9) continue;
      const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / whole;
      const v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / whole;
      if (u < 0 || v < 0 || u + v > 1) continue;
      const high = ay * u + by1 * v + cy * (1 - u - v) - y;
      if (high > least && high < room && high < best) [best, by] = [high, tone[id]!];
    }
    if (!by) continue;
    const what = `${by} over ${kind}`;
    const key = `${what} ${Math.floor(x / 25)} ${Math.floor(z / 25)}`;
    const cover = found.get(key);
    if (cover) {
      cover.points++;
      cover.high = Math.max(cover.high, best);
    } else found.set(key, { what, x, z, sample, high: best, points: 1 });
  }
  return { covers: [...found.values()], points: spots.length };
}

/** What a road looks like from above. */
const roadTones: ReadonlySet<Tone> = new Set(['asphalt', 'lane', 'line', 'shoulder', 'light']);

/** A part of a road from above: its middle line, its height at both ends, and how far its edges are from the line. */
interface Part { road: unknown; kind: string; ax: number; az: number; bx: number; bz: number; from: number; to: number; left: number; right: number; sample: number; side: number; isHalf: boolean }

/**
 * Looks down at all roads: what is not road between their outer lines, edge lines of a road that lie in the middle of another one, and roads that
 * just stop somewhere. It goes along the way in parts, because the land takes much memory.
 */
export async function findGaps(maker: Maker, path: Path): Promise<{ gaps: Cover[]; points: number; lines: Cover[]; ends: Cover[]; steep: Cover[]; halves: Cover[]; edges: Cover[] }> {
  const near = new Near(path);
  const size = squareSize(path.frame);
  const [gaps, lines, ends, steep, halves, edges] = Array.from({ length: 6 }, () => new Map<string, Cover>()) as [Map<string, Cover>, Map<string, Cover>, Map<string, Cover>, Map<string, Cover>, Map<string, Cover>, Map<string, Cover>];
  const add = (to: Map<string, Cover>, what: string, x: number, z: number, sample: number, high: number) => {
    const key = `${what} ${Math.floor(x / 25)} ${Math.floor(z / 25)}`;
    const known = to.get(key);
    if (known) {
      known.points++;
      if (Math.abs(high) > Math.abs(known.high)) [known.high, known.sample] = [high, sample];
    } else to.set(key, { what, x, z, sample, high, points: 1 });
  };
  let points = 0;
  const together = 6;
  const count = Math.ceil((path.count - 1) / pieceLength);
  for (let first = 0; first < count; first += together) {
    const corners: number[] = [];
    const looks: { tone: Tone; rank: number }[] = [];
    const cells = new Map<number, number[]>();
    const take = ({ position, index, tone }: Pick<RoadPiece['mesh'], 'position' | 'index' | 'tone'>, x: number, z: number, rank: number) => {
      for (let t = 0; t < index.length; t += 3) {
        const c = [0, 1, 2].map((k) => { const i = index[t + k]! * 3; return [position[i]! + x, position[i + 1]!, position[i + 2]! + z] as const; });
        const [left, right] = [Math.min(...c.map((p) => p[0])), Math.max(...c.map((p) => p[0]))];
        const [top, bottom] = [Math.min(...c.map((p) => p[2])), Math.max(...c.map((p) => p[2]))];
        const id = looks.length;
        looks.push({ tone: tones[tone[index[t]!]!]!, rank });
        corners.push(...c.flat());
        for (let a = Math.floor(left / cell); a <= Math.floor(right / cell); a++) for (let b = Math.floor(top / cell); b <= Math.floor(bottom / cell); b++) {
          const key = a * 200_003 + b;
          const list = cells.get(key);
          if (list) list.push(id);
          else cells.set(key, [id]);
        }
      }
    };
    /** The heights of everything above and below a point. */
    const at = (x: number, z: number) => (cells.get(keyOf(x, z)) ?? []).flatMap((id) => {
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = corners.slice(id * 9, id * 9 + 9) as [number, number, number, number, number, number, number, number, number];
      const whole = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(whole) < 1e-9) return [];
      const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / whole;
      const v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / whole;
      return u < 0 || v < 0 || u + v > 1 ? [] : [{ high: ay * u + by * v + cy * (1 - u - v), ...looks[id]! }];
    });

    const parts: Part[] = [];
    const squares = new Set<string>();
    for (let piece = Math.max(0, first - 2); piece < Math.min(count, first + together + 2); piece++) {
      const { mesh, x, z } = await maker.piece(piece);
      take(mesh, x, z, 0.15);
      const [from, to] = [piece * pieceLength, Math.min(path.count - 1, (piece + 1) * pieceLength)];
      for (let i = from; i < to; i++) {
        const { far, right } = maker.road.edgesAt(i);
        parts.push({ road: path, kind: 'own road', ax: path.x[i]!, az: path.z[i]!, bx: path.x[i + 1]!, bz: path.z[i + 1]!, from: maker.road.heightAt(i), to: maker.road.heightAt(i + 1), left: far, right, sample: i, side: 0, isHalf: false });
        for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) squares.add(`${Math.floor((path.x[i]! + a * 40) / size)} ${Math.floor((path.z[i]! + b * 40) / size)}`);
      }
      for (const { way, at: i, from: low, to: high } of maker.surfacesOf(piece)) {
        if (isPaved(way.kind)) parts.push({ road: way, kind: way.kind, ax: way.x[i]!, az: way.z[i]!, bx: way.x[i + 1]!, bz: way.z[i + 1]!, from: low, to: high, left: -way.width / 2, right: way.width / 2, sample: Math.round(way.sample[i]!), side: way.side[i]!, isHalf: way.isHalf });
      }
      if (piece >= first && piece < first + together) for (const { way, at: i, long } of maker.looseEndsOf(piece)) add(ends, `${way.kind}${way.isHalf ? ' half' : ''}, ${long > 200 ? 'long' : long > 90 ? 'middle' : 'short'}`, way.x[i]!, way.z[i]!, Math.round(way.sample[i]!), 0);
    }
    for (const key of squares) {
      const [column, row] = key.split(' ').map(Number) as [number, number];
      const { base, mesh, detail, roads, lines: thin, x, z } = await maker.square(column, row);
      [base, mesh, detail, roads, thin].forEach((layer, i) => take(layer, x, z, i * 0.03));
    }
    const isHere = ({ sample }: Part) => sample >= first * pieceLength && sample < (first + together) * pieceLength;

    for (const part of parts) {
      if (!isHere(part) || (part.road === path && part.sample % 2)) continue;
      const [dx, dz] = [part.bx - part.ax, part.bz - part.az];
      const long = Math.hypot(dx, dz) || 1;
      const inner = part.road === path ? Array.from({ length: Math.floor((part.right - part.left - 0.8) / 2.4) + 1 }, (_, k) => part.left + 0.5 + k * 2.4) : [part.left + 0.4, 0, part.right - 0.4];
      for (const side of inner) {
        const [x, y, z] = [(part.ax + part.bx) / 2 - (dz / long) * side, (part.from + part.to) / 2, (part.az + part.bz) / 2 + (dx / long) * side];
        const close = near.within([x, z, x, z], 45);
        if (part.road !== path) {
          const i = nearest(close, path, x, z);
          if (i >= 0) {
            const { far, right } = maker.road.edgesAt(i);
            const beside = besideWay(path, [i], x, z);
            if (beside > far - 0.1 && beside < right + 0.1 && Math.abs(maker.road.heightAt(i) - y) < 1.2) continue;
          }
        }
        if (!cells.has(keyOf(x, z)) || !squares.has(`${Math.floor(x / size)} ${Math.floor(z / size)}`)) continue;
        points++;
        const [top] = at(x, z).filter(({ high }) => high > y - 0.5 && high < y + least).sort((a, b) => b.high + b.rank - a.high - a.rank);
        // The strip between two halves belongs to the own road.
        if (top?.tone === 'verge' && part.road === path) continue;
        if (top && roadTones.has(top.tone)) continue;
        // On a steep hill, the road is there, but it leans to one side.
        const leans = top ? undefined : at(x, z).find(({ high, tone }) => roadTones.has(tone) && Math.abs(high - y) < 4);
        add(gaps, `${top?.tone ?? (leans ? 'leans to a side' : 'nothing')} in ${part.kind}`, x, z, part.sample, leans ? leans.high - y : top ? top.high - y : 0);
      }
    }

    const byCell = new Map<number, Part[]>();
    for (const part of parts) {
      const [x, z] = [Math.floor((part.ax + part.bx) / 2 / 16), Math.floor((part.az + part.bz) / 2 / 16)];
      for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) {
        const key = (x + a) * 200_003 + z + b;
        const list = byCell.get(key);
        if (list) list.push(part);
        else byCell.set(key, [part]);
      }
    }
    // Where the slope changes at once, one sees an edge across the road.
    const ends2 = new Map<unknown, Map<string, Part>>();
    const nameOf = (x: number, z: number) => `${x.toFixed(1)} ${z.toFixed(1)}`;
    for (const part of parts) { let of = ends2.get(part.road); if (!of) ends2.set(part.road, of = new Map()); of.set(nameOf(part.ax, part.az), part); }
    for (const part of parts) {
      const next = ends2.get(part.road)!.get(nameOf(part.bx, part.bz));
      if (!next || !isHere(part)) continue;
      const [a, b] = [part, next].map((p) => Math.hypot(p.bx - p.ax, p.bz - p.az)) as [number, number];
      if (a < 1 || b < 1) continue;
      const change = Math.abs((part.to - part.from) / a - (next.to - next.from) / b) * Math.min(1, 5 / ((a + b) / 2)) + Math.abs(next.from - part.to) / 5;
      const isLand = part.road !== path && Math.abs(maker.landAt(part.bx, part.bz) - part.to) < 0.06;
      if (change > 0.02) add(edges, `${part.road !== path && Math.abs(part.side) > 120 ? 'far away: ' : ''}${part.kind}${isLand ? ' on the land' : ''}, ${change > 0.06 ? 'over 6%' : change > 0.035 ? '3.5 to 6%' : '2 to 3.5%'}`, part.bx, part.bz, part.sample, change);
    }
    for (const part of parts) {
      if (!isHere(part)) continue;
      const [x, z, y] = [(part.ax + part.bx) / 2, (part.az + part.bz) / 2, (part.from + part.to) / 2];
      const long = Math.hypot(part.bx - part.ax, part.bz - part.az);
      const up = long > 1.5 ? Math.abs(part.to - part.from) / long : 0;
      // Where the land itself is steeper, the road may be, too.
      const [a, b] = part.road === path ? [0, 0] : [maker.landAt(part.ax, part.az), maker.landAt(part.bx, part.bz)];
      const isFar = part.road !== path && Math.abs(part.side) > 120;
      if (up > 0.075) add(steep, `${isFar ? 'far away: ' : ''}${part.kind}${Math.abs(b - a) / long > up * 0.7 ? ' on a hill' : ''}, ${up > 0.25 ? 'over 25%' : up > 0.12 ? '12 to 25%' : '7 to 12%'}`, x, z, part.sample, up);
      if (!part.isHalf) continue;
      const [dx, dz] = [(part.bx - part.ax) / (long || 1), (part.bz - part.az) / (long || 1)];
      for (const o of byCell.get(Math.floor(x / 16) * 200_003 + Math.floor(z / 16)) ?? []) {
        if (o.road === part.road || o.road === path || !o.isHalf || o.kind !== part.kind) continue;
        const l = Math.hypot(o.bx - o.ax, o.bz - o.az) || 1;
        const t = ((x - o.ax) * (o.bx - o.ax) + (z - o.az) * (o.bz - o.az)) / l / l;
        if (t < 0 || t > 1 || Math.abs((o.bx - o.ax) * dx + (o.bz - o.az) * dz) / l < 0.95) continue;
        const away = Math.abs((x - o.ax) * (o.bz - o.az) - (z - o.az) * (o.bx - o.ax)) / l - (part.right + o.right);
        const other = Math.abs(o.from + (o.to - o.from) * t - y);
        if (away < 20 && other > 0.5) add(halves, `${part.kind}, ${other > 2 ? 'over 2 m' : 'up to 2 m'}`, x, z, part.sample, other);
      }
    }
    looks.forEach(({ tone }, id) => {
      if (tone !== 'line') return;
      const c = corners.slice(id * 9, id * 9 + 9);
      const [x, y, z] = [0, 1, 2].map((k) => (c[k]! + c[k + 3]! + c[k + 6]!) / 3) as [number, number, number];
      const sides = [[0, 3], [3, 6], [6, 0]].map(([p, q]) => [c[q!]! - c[p!]!, c[q! + 2]! - c[p! + 2]!] as const);
      const [lx, lz] = sides.reduce((a, b) => (Math.hypot(...b) > Math.hypot(...a) ? b : a));
      const length = Math.hypot(lx, lz) || 1;
      const on = (byCell.get(Math.floor(x / 16) * 200_003 + Math.floor(z / 16)) ?? []).flatMap((part) => {
        const [dx, dz] = [part.bx - part.ax, part.bz - part.az];
        const long = Math.hypot(dx, dz) || 1;
        const t = ((x - part.ax) * dx + (z - part.az) * dz) / long / long;
        if (t < 0 || t > 1 || Math.abs(part.from + (part.to - part.from) * t - y) > 0.5) return [];
        const side = ((z - part.az) * dx - (x - part.ax) * dz) / long;
        const deep = Math.min(side - part.left, part.right - side);
        return deep < 0 ? [] : [{ part, deep, isAlong: Math.abs(lx * dx + lz * dz) / long / length > 0.94 }];
      });
      const edge = on.find(({ deep, isAlong }) => isAlong && deep > 0.1 && deep < 0.65);
      const other = edge && on.find(({ part, deep }) => part.road !== edge.part.road && deep > 1);
      if (edge && other && isHere(edge.part)) add(lines, `line of ${edge.part.kind} in ${other.part.kind}`, x, z, edge.part.sample, other.deep);
    });
  }
  return { gaps: [...gaps.values()], points, lines: [...lines.values()], ends: [...ends.values()], steep: [...steep.values()], halves: [...halves.values()], edges: [...edges.values()] };
}
