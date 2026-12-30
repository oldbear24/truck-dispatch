import type { Maker } from './maker';
import type { Path } from './path';
import { besideWay, Near, tones, type Tone } from './pieces';
import { pieceLength, type RoadPiece } from './road';
import { besidePoint, isPaved } from './strips';

// Only for tests: what lies over a road, although a truck has to fit under it. It looks straight up from many points on all roads.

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
