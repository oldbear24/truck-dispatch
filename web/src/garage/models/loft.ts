import { type Kit, type Look, turnOver, type Vec } from './kit';

/**
 * A skin over some ribs, for shapes that are round in every direction, such as fenders. All ribs have the same number of points.
 * `inside` is a point inside of the shape at a rib, from which the skin looks away.
 */
export function loft(b: Kit, ribs: readonly (readonly Vec[])[], colour: string, look: Look, inside: (rib: number) => Vec): void {
  b.faces(ribs.slice(1).flatMap((next, i) => {
    const rib = ribs[i]!;
    const [p, q] = [inside(i), inside(i + 1)];
    return rib.slice(1).map((_, k): [Vec, Vec, Vec, Vec] => {
      const quad: [Vec, Vec, Vec, Vec] = [rib[k]!, rib[k + 1]!, next[k + 1]!, next[k]!];
      const [d, e] = [0, 1].map((from) => [0, 1, 2].map((axis) => quad[from + 2]![axis]! - quad[from]![axis]!)) as [number[], number[]];
      const normal = [d[1]! * e[2]! - d[2]! * e[1]!, d[2]! * e[0]! - d[0]! * e[2]!, d[0]! * e[1]! - d[1]! * e[0]!];
      const out = [0, 1, 2].reduce((sum, axis) => sum + normal[axis]! * (quad.reduce((s, c) => s + c[axis]!, 0) / 4 - (p[axis]! + q[axis]!) / 2), 0);
      return out < 0 ? turnOver(quad) : quad;
    });
  }), colour, look);
}
