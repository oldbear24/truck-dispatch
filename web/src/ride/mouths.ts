import type { OwnRoad, Strand } from './net';
import { type Path, step } from './path';
import type { MeshBuilder, Tone } from './pieces';
import { besidePoint, isPaved, shoulderOf, sideTone, toneOfWay } from './strips';

// Where another road meets the own one at an angle: asphalt up to the lane, with round corners on both sides.

type Spot = [x: number, z: number];

/** The end of another road at the edge of the own one, before it was cut back to make room for the corners. */
export interface Edge { sample: number; side: number; /** Metres along the own road from the middle to where the edge of the other one reaches it. */ half: number }

/** The place where a road opens into the own one. */
export interface Mouth {
  way: Strand;
  atStart: boolean;
  isRight: boolean;
  /** The part of the edge of the own road that is open. */
  from: number;
  to: number;
  /** From the own road to the other one, along both sides. The third number goes from 0 at the own road to 1. */
  sides: [x: number, z: number, share: number][][];
  /** Which parts of the kerbs are missing, because the asphalt of another road is there. */
  bare: boolean[][];
}

/** Metres of a corner. */
export const cornerOf = (kind: Strand['kind']) => (kind === 'track' ? 1.2 : kind === 'street' ? 2.6 : 4);

const parts = 5;

/** The shape of a mouth. The road was cut back already, so it begins where the corners end. */
export function createMouth(way: Strand, atStart: boolean, edge: Edge, own: OwnRoad, placeAt: (sample: number, side: number) => Spot): Mouth {
  const i = atStart ? 0 : way.x.length - 1;
  const { far, right } = own.edgesAt(Math.round(edge.sample));
  const isRight = edge.side > (far + right) / 2;
  const more = cornerOf(way.kind);
  const [from, to] = [edge.sample - (edge.half + more) / step, edge.sample + (edge.half + more) / step];
  const near = (sample: number): Spot => {
    const edges = own.edgesAt(Math.round(sample));
    return placeAt(sample, isRight ? edges.right : edges.far);
  };
  const ends = [besidePoint(way, i, -way.width / 2), besidePoint(way, i, way.width / 2)];
  // Which end belongs to which corner: the one that is closer to it.
  const [a, b] = [near(from), near(to)];
  const cross = (p: Spot, q: Spot) => Math.hypot(p[0] - a[0], p[1] - a[1]) + Math.hypot(q[0] - b[0], q[1] - b[1]);
  if (cross(ends[0]!, ends[1]!) > cross(ends[1]!, ends[0]!)) ends.reverse();
  const sides = ([[from, edge.sample - edge.half / step, ends[0]!], [to, edge.sample + edge.half / step, ends[1]!]] as const).map(([begin, corner, end]) => {
    const [p, c] = [near(begin), near(corner)];
    return Array.from({ length: parts + 1 }, (_, k): [number, number, number] => {
      const t = k / parts;
      const [u, v, w] = [(1 - t) ** 2, 2 * t * (1 - t), t * t];
      return [p[0] * u + c[0] * v + end[0] * w, p[1] * u + c[1] * v + end[1] * w, t];
    });
  });
  return { way, atStart, isRight, from, to, sides, bare: sides.map(() => Array<boolean>(parts).fill(false)) };
}

/** The outline of a mouth, one point after the other. */
export const outlineOf = ({ sides }: Mouth): number[] => [...sides[0]!, ...sides[1]!.toReversed()].flatMap(([x, z]) => [x, z]);

/** Draws a mouth. `y` is the height of the other road where it begins. */
export function addMouth(mesh: MeshBuilder, mouth: Mouth, y: number, own: OwnRoad, path: Path, placeAt: (path: Path, sample: number, side: number) => Spot, x0: number, z0: number): void {
  const { way, atStart, isRight, from, to, sides, bare } = mouth;
  const heightAt = (sample: number) => { const i = Math.max(0, Math.min(path.count - 2, Math.floor(sample))); return own.heightAt(i) + (own.heightAt(i + 1) - own.heightAt(i)) * (sample - i) - 0.02; };
  type Corner = [number, number, number];
  // Along the own road, a little below its asphalt
  const near: Corner[] = [];
  const count = Math.max(2, Math.ceil(to - from));
  for (let k = 0; k <= count; k++) {
    const sample = from + ((to - from) * k) / count;
    const { far, right } = own.edgesAt(Math.round(sample));
    const [x, z] = placeAt(path, sample, isRight ? right - 0.3 : far + 0.3);
    near.push([x - x0, heightAt(sample), z - z0]);
  }
  const curves = sides.map((side, n): Corner[] => { const high = heightAt(n ? to : from); return side.map(([x, z, t]) => [x - x0, high + (y - high) * t, z - z0]); });
  const tone = toneOfWay(way.kind);
  const triangle = (a: Corner, b: Corner, c: Corner, of: Tone) => {
    const up = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    if (Math.abs(up) > 1e-6) mesh.add(up > 0 ? [...a, ...b, ...c] : [...a, ...c, ...b], [0, 1, 2], of);
  };
  // Rows from the own road to the other one, each from one side to the other
  const rows = curves[0]!.map((p, k) => near.map((edge, n): Corner => {
    if (k === 0) return edge;
    const [q, t] = [curves[1]![k]!, n / (near.length - 1)];
    return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
  }));
  for (let k = 0; k + 1 < rows.length; k++) for (let n = 0; n + 1 < near.length; n++) {
    const [p, q, r, s] = [rows[k]![n]!, rows[k]![n + 1]!, rows[k + 1]![n + 1]!, rows[k + 1]![n]!];
    triangle(p, q, r, tone);
    triangle(p, r, s, tone);
  }

  const isTown = way.isTown[0] === 1;
  const wide = shoulderOf(isTown);
  curves.forEach((curve, n) => {
    /** Away from the asphalt. */
    const out = (k: number): Spot => {
      const [p, q] = [curve[Math.max(0, k - 1)]!, curve[Math.min(curve.length - 1, k + 1)]!];
      const [dx, dz] = [q[0] - p[0], q[2] - p[2]];
      const long = Math.hypot(dx, dz) || 1;
      const [nx, nz] = [-dz / long, dx / long];
      const other = curves[1 - n]![k]!;
      return nx * (curve[k]![0] - other[0]) + nz * (curve[k]![2] - other[2]) > 0 ? [nx, nz] : [-nx, -nz];
    };
    for (let k = 0; k + 1 < curve.length; k++) {
      if (bare[n]![k]) continue;
      const [a, b] = [curve[k]!, curve[k + 1]!];
      const [u, v] = [out(k), out(k + 1)];
      const at = (p: Corner, o: Spot, far: number, down: number): Corner => [p[0] + o[0] * far, p[1] - down, p[2] + o[1] * far];
      const both = (p: [Corner, Corner], q: [Corner, Corner], of: Tone) => { triangle(p[0], p[1], q[1], of); triangle(p[0], q[1], q[0], of); };
      if (isPaved(way.kind)) both([a, b], [at(a, u, wide, 0), at(b, v, wide, 0)], sideTone(isTown));
      const edge = isPaved(way.kind) ? wide : 0;
      // In a town, the pavement goes on around the corner.
      if (isTown && isPaved(way.kind)) both([at(a, u, edge, -0.02), at(b, v, edge, -0.02)], [at(a, u, edge + 2.4, -0.02), at(b, v, edge + 2.4, -0.02)], 'paved');
      const outer = isTown ? edge + 2.4 : edge;
      both([at(a, u, outer, 0), at(b, v, outer, 0)], [at(a, u, outer + 0.9, 0.6), at(b, v, outer + 0.9, 0.6)], isTown ? 'paved' : 'bank');
    }
  });

  if (!isPaved(way.kind)) return;
  // Who comes from there stops here. That is the right half of the road for them.
  const i = atStart ? 0 : way.x.length - 1;
  const inner = atStart ? 1 : i - 1;
  const [dx, dz] = [way.x[i]! - way.x[inner]!, way.z[i]! - way.z[inner]!];
  const long = Math.hypot(dx, dz) || 1;
  const [hx, hz] = [dx / long, dz / long];
  const spot = (ahead: number, side: number): Corner => [way.x[i]! + hx * ahead - hz * side - x0, y + 0.03, way.z[i]! + hz * ahead + hx * side - z0];
  const half = way.width / 2 - 0.3;
  const [p, q, r, s] = [spot(0.1, 0.1), spot(0.1, half), spot(0.5, half), spot(0.5, 0.1)];
  triangle(p, q, r, 'line');
  triangle(p, r, s, 'line');
}
