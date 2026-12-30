import type { VehicleId } from '../catalogue/vehicles';
import type { Cab } from './cab';
import { arc, type Kit, type Look, type Point, type Vec } from './kit';
import { loft } from './loft';
import { dark, iron, plastic, steel } from './looks';
import type { Shell } from './shell';

// What one finds in a barn, and what goes away again with each step of the restoration.

const cloth: Look = { gloss: 0.04, dirt: 0.7 };

type Station = readonly [x: number, high: number, shoulder: number, top: number];
/**
 * The truck under its blanket, from the back of the cab to the front, measured from the front axle: how high it is, how high its
 * shoulders are, and half of its width at the top. One already guesses who it is, by the long nose or by the round back.
 */
const outlines: Partial<Record<VehicleId, readonly Station[]>> = {
  murmel: [
    [-1.94, 2.2, 1.8, 0.8], [-1.76, 2.78, 2.4, 0.82], [-1.3, 2.9, 2.5, 0.78], [-0.9, 2.86, 2.46, 0.78], [-0.56, 2.52, 2.05, 0.82], [-0.3, 2.06, 1.42, 0.6],
    [0.1, 1.98, 1.44, 0.54], [0.55, 1.92, 1.46, 0.48], [0.85, 1.94, 1.5, 0.42], [1.02, 1.95, 1.42, 0.24], [1.16, 1.68, 1.12, 0.38], [1.42, 1.02, 0.9, 0.5],
  ],
  pelikan: [[-1.14, 2.35, 1.9, 0.85], [-0.98, 2.88, 2.4, 0.8], [-0.5, 3.06, 2.55, 0.72], [0.2, 3.07, 2.55, 0.7], [0.7, 2.94, 2.4, 0.74], [1.08, 2.66, 2.1, 0.78], [1.42, 2.1, 1.7, 0.8], [1.62, 1.62, 1.3, 0.82], [1.72, 1.16, 1.0, 0.8]],
};

/** A blanket over the whole cab. It ends above the ground, so that one sees the flat tyres. */
/** The room of the blanket from its rope up, from the front axle. */
export function blanketRoom(model: VehicleId): { min: Vec; max: Vec } {
  const line = outlines[model] ?? outlines.pelikan!;
  return { min: [line[0]![0] + 0.14, 0.4, -1.3], max: [line.at(-1)![0], Math.max(...line.map(([, high]) => high)) + 0.05, 1.3] };
}

export function addBlanket(b: Kit, model: VehicleId): void {
  const line = outlines[model] ?? outlines.pelikan!;
  const [from, to] = [line[0]![0], line.at(-1)![0]];
  const at = (x: number): Station => {
    const i = Math.max(1, line.findIndex(([place]) => place >= x));
    const [p, q] = [line[i - 1]!, line[i]!];
    const t = (x - p[0]) / (q[0] - p[0]);
    return p.map((v, k) => v + (q[k]! - v) * t) as unknown as Station;
  };
  const count = b.isSmall ? 11 : 26;
  const ribs = Array.from({ length: count + 1 }, (_, i): Vec[] => {
    const x = from + ((to - from) * i) / count;
    const [, high, shoulder, top] = at(Math.min(x, to - 1e-6));
    // Both ends are round, and between them the cloth falls in folds.
    const end = Math.min(1, Math.min(x - from, to - x) / 0.4);
    const wide = 1.29 * (0.82 + 0.18 * Math.sqrt(end));
    const fold = b.isSmall ? 0 : (i % 2 ? 0.045 : -0.02) * (0.6 + 0.4 * Math.sin(i * 1.7));
    const hem = 0.46 + (b.isSmall ? 0 : 0.09 * Math.sin(i * 2.3));
    const side = (z: number): Vec[] => [
      [x, hem, z * (wide + 0.05 + fold * 1.6)], [x, Math.min(0.94, shoulder - 0.08), z * (wide + fold)], [x, shoulder, z * (Math.max(top + 0.1, wide - 0.08) + fold * 0.5)], [x, high - 0.13 * (high - shoulder), z * top], [x, high, z * top * 0.5],
    ];
    return [...side(1), [x, high + 0.02, 0], ...side(-1).toReversed()];
  });
  loft(b, ribs, '#8c8766', cloth, (i) => [ribs[i]![0]![0], 1.0, 0]);
  for (const [end, way] of [[ribs[0]!, -1], [ribs.at(-1)!, 1]] as const) {
    const quads = end.slice(0, 5).map((p, i): [Vec, Vec, Vec, Vec] => [end[10 - i]!, p, end[i + 1]!, end[9 - i]!]);
    b.faces(way < 0 ? quads : quads.map(([p, q, r, s]) => [q, p, s, r]), '#837e5f', cloth);
  }
  // A rope around it holds everything together.
  const [right, left] = [1, 9].map((k) => ribs.map((rib): Vec => [rib[k]![0], rib[k]![1], rib[k]![2] + (k === 1 ? 0.012 : -0.012)])) as [Vec[], Vec[]];
  b.fine(() => b.pipe([...right, ...left.toReversed(), right[0]!], 0.02, '#c9b27a', cloth, 5));
}

/** A nest of straw with three eggs. Whoever has lived here will come back next spring. */
export function addNest(b: Kit, [x, y, z]: Vec): void {
  const straw = ['#a98a4e', '#8f7239', '#bfa264'];
  b.pipe(arc([0, 0], 0.17, 0, 360, b.isSmall ? 6 : 10).map(([a, c]): Vec => [x + a, y + 0.05, z + c]), 0.06, straw[1]!, cloth, 6);
  b.rod(0.17, 0.05, [x, y + 0.025, z], 'y', straw[1]!, cloth, 10);
  b.fine(() => {
    for (let i = 0; i < 15; i++) {
      const [a, tilt] = [i * 2.4, ((i * 37) % 10) / 10 - 0.5];
      const [mx, mz] = [x + Math.cos(a) * 0.17, z + Math.sin(a) * 0.17];
      const [dx, dz] = [Math.cos(a + 1.3 + tilt) * 0.13, Math.sin(a + 1.3 + tilt) * 0.13];
      b.bar([mx - dx, y + 0.06 + 0.03 * (i % 3), mz - dz], [mx + dx, y + 0.07 + 0.04 * tilt + 0.03 * (i % 2), mz + dz], 0.012, straw[i % 3]!, cloth);
    }
    for (const [dx, dz] of [[0.04, 0.03], [-0.05, 0.02], [0.0, -0.055]] as const) b.ball([0.075, 0.06, 0.06], [x + dx, y + 0.075, z + dz], '#a9cdd6', { gloss: 0.4, dirt: 0 }, { y: dx * 900 }, 7);
  });
}

/** Boards instead of the glass on the right side, because it has been gone for years. */
export function addBoards(b: Kit, shell: Shell, { low, high, half }: Cab['windscreen']): void {
  const wood = ['#8b6a42', '#7a5b37', '#96754b'];
  for (const [i, [part, lean]] of ([[0.16, 0.03], [0.5, -0.05], [0.84, 0.02]] as const).entries()) {
    const y = low + (high - low) * part;
    const at = (z: number, up: number): Vec => [shell.frontAt(y, z) + 0.035, y + up, z];
    const count = 4;
    for (let k = 0; k < count; k++) {
      const [from, to] = [0.06 + ((half - 0.02) * k) / count, 0.06 + ((half - 0.02) * (k + 1)) / count];
      b.bar(at(from, lean * from), at(to + 0.01, lean * to), 0.026, wood[i]!, { gloss: 0.08, dirt: 0.8 }, 0.13);
    }
    b.fine(() => { for (const z of [0.12, half - 0.06]) b.rod(0.012, 0.02, [shell.frontAt(y, z) + 0.052, y + lean * z, z], 'x', '#6b4a38', steel, 5); });
  }
}

/** Red paint against rust, where somebody has welded in new metal. It is there until the colour comes. */
export function addWelds(b: Kit, shell: Shell, spots: readonly [Point, Point, Point, Point][]): void {
  for (const spot of spots) b.mirrored(() => shell.patch(b, spot, '#8f4634', { gloss: 0.1 }, 0.008));
}

/** The engine under an open bonnet, seen from all sides: a straight six with its fan and its radiator. The place is its middle. */
export function addOpenEngine(b: Kit, [x, y, z]: Vec): void {
  const cast: Look = { gloss: 0.35, metal: 0.3, rust: 1 };
  b.part('engine', () => {
    b.block([1.06, 0.42, 0.4], [x, y, z], '#5f6a62', cast, 0.05);
    b.block([1.0, 0.13, 0.3], [x, y + 0.41, z], '#8a3f31', cast, 0.03);
    b.fine(() => {
      for (let i = 0; i < 6; i++) {
        b.rod(0.028, 0.09, [x + (i - 2.5) * 0.155, y + 0.36, z + 0.23], 'z', '#c9c4b4', { gloss: 0.6 }, 6);
        b.pipe([[x + (i - 2.5) * 0.155, y + 0.36, z + 0.27], [x + (i - 2.5) * 0.11, y + 0.52, z + 0.25], [x - 0.1, y + 0.56, z + 0.12]], 0.009, '#1a1d20', plastic, 4);
      }
      b.pipe([[x - 0.44, y + 0.26, z - 0.25], [x + 0.3, y + 0.26, z - 0.25], [x + 0.44, y + 0.05, z - 0.27], [x + 0.44, y - 0.1, z - 0.27]], 0.05, '#7a5a48', cast, 7);
      b.rod(0.13, 0.14, [x + 0.12, y + 0.6, z - 0.02], 'y', '#2c3237', cast, 12).rod(0.145, 0.03, [x + 0.12, y + 0.68, z - 0.02], 'y', dark, cast, 12);
    });
  });
  b.part('cooling', () => {
    b.block([0.08, 0.62, 0.62], [x + 0.74, y - 0.06, z], '#6f665a', cast, 0.02);
    b.fine(() => {
      for (let i = 0; i < 4; i++) b.place([x + 0.62, y + 0.22, z], { x: i * 45 }, () => b.box([0.02, 0.44, 0.08], [0, -0.22, 0], '#9aa1a5', cast));
      b.rod(0.04, 0.2, [x + 0.6, y + 0.22, z], 'x', '#59534a', cast, 8);
      b.pipe([[x + 0.7, y + 0.5, z + 0.18], [x + 0.55, y + 0.55, z + 0.16], [x + 0.46, y + 0.45, z + 0.1]], 0.032, '#1a1d20', plastic, 6);
    });
  });
}

/** Where the lamp is gone, two wires hang out. */
export function addWires(b: Kit, [x, y, z]: Vec): void {
  b.fine(() => {
    b.pipe([[x, y, z], [x + 0.09, y - 0.03, z + 0.02], [x + 0.11, y - 0.17, z + 0.03]], 0.009, '#b03a2c', plastic, 4);
    b.pipe([[x, y - 0.02, z - 0.03], [x + 0.07, y - 0.06, z - 0.05], [x + 0.08, y - 0.24, z - 0.04]], 0.009, '#22272b', plastic, 4);
  });
}

/** What everybody finds in such a cab. */
export function addEmptyCab(b: Kit, { shell, floor, windscreen }: Cab): void {
  b.fine(() => {
    const { front, half } = shell.at(windscreen.low);
    const { back } = shell.at(floor);
    // A crate instead of the seat, and what is left of the steering column
    b.box([0.4, 0.36, 0.5], [back + 0.5, floor - 0.01, -half * 0.48], '#8b6a42', { gloss: 0.08 });
    for (const y of [0.12, 0.26]) b.box([0.41, 0.02, 0.51], [back + 0.5, floor + y, -half * 0.48], '#6c5030', { gloss: 0.05 });
    b.bar([front - 0.4, floor - 0.01, -half * 0.48], [front - 0.66, windscreen.low + 0.02, -half * 0.48], 0.045, iron, steel);
  });
}
