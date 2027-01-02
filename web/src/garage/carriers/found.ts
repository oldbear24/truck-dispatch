import type { CarePart } from '../catalogue/maintenance';
import type { Vehicle } from '../catalogue/vehicles';
import type { Kit, Look, Vec } from '../models/kit';
import { loft } from '../models/loft';
import type { CarrierKind, CarrierLook } from './look';

// A great find: a steam locomotive, an old plane or a steam tug from a shed, and how far its restoration has come.

/** The steps of each kind, in the order in which one usually does them. They can be done in any. */
/** There is no great find for the sea. */
export type FindKind = Exclude<CarrierKind, 'ship'>;
export const findSteps = {
  train: ['boiler', 'wheels', 'cab', 'paint', 'whistle'],
  plane: ['engines', 'wings', 'cockpit', 'paint', 'tyres'],
  boat: ['hull', 'engine', 'bridge', 'paint', 'ropes'],
} as const satisfies Record<FindKind, readonly string[]>;
export const oldModel = { train: 'rail_old', plane: 'air_old', boat: 'river_old' } as const;

/** With all steps, it is like any other. */
export const isStepDone = ({ find }: Pick<CarrierLook, 'find'>, step: string): boolean => !find || find.done.includes(step);
const isFinished = ({ kind, find }: Pick<CarrierLook, 'kind' | 'find'>): boolean => !find || kind === 'ship' || (!find.isCovered && findSteps[kind].every((s) => find.done.includes(s)));

/** What gets better with each step, in the words of the material of the trucks. */
const shows: Record<string, readonly CarePart[]> = {
  boiler: ['battery', 'engine', 'cooling'], wheels: ['tyres-1', 'brakes', 'suspension'], cab: ['body'],
  engines: ['engine', 'gearbox', 'cooling'], wings: ['suspension'], cockpit: ['battery'], tyres: ['tyres-1'],
  hull: ['body'], engine: ['engine', 'gearbox', 'cooling'], bridge: [], ropes: ['oil', 'suspension'],
};
/** The colour that time has left. */
const faded: Record<FindKind, { main: string; second: string }> = { train: { main: '#5c4a3d', second: '#6d4a3a' }, plane: { main: '#9a9f98', second: '#7f8a88' }, boat: { main: '#5a4a40', second: '#704c3c' } };
/** The ground before the paint. */
const ground = { main: '#a4a89f', second: '#878b84' };

/** How its steps make it look. Everything else stays as it is. */
export function asFoundCarrier(look: CarrierLook): CarrierLook {
  if (isFinished(look) || look.kind === 'ship') return look;
  const isPainted = isStepDone(look, 'paint');
  const isClean = isStepDone(look, { train: 'boiler', plane: 'wings', boat: 'hull' }[look.kind]);
  return { ...look, scheme: isPainted ? look.scheme : 'plain', extras: [], ...(!isPainted && (isClean ? ground : faded[look.kind])), dirt: isPainted ? 0.08 : isClean ? 0.3 : 0.85 };
}
/** The wear of each part, for the material. */
export function foundWear(look: CarrierLook): Vehicle['condition'] {
  const wear: Partial<Record<CarePart, number>> = {};
  if (look.kind === 'ship') return wear;
  for (const step of findSteps[look.kind]) for (const part of shows[step] ?? []) wear[part] = isStepDone(look, step) ? 100 : 7;
  return wear;
}

/** Old boards over a window that nobody has opened for years. The corners as for a window. */
export function boards(b: Kit, [p, q, r, s]: readonly [Vec, Vec, Vec, Vec]): void {
  const at = (u: number, v: number, out: number): Vec => [0, 1, 2].map((k) => (p[k]! * (1 - u) + q[k]! * u) * (1 - v) + (s[k]! * (1 - u) + r[k]! * u) * v + (k === 2 ? out : 0)) as Vec;
  const way = Math.sign(p[2]! + q[2]!) || 1;
  for (const [i, v] of [0.16, 0.5, 0.82].entries()) b.bar(at(-0.08, v + (i - 1) * 0.07, 0.05 * way), at(1.08, v - (i - 1) * 0.06, 0.05 * way), 0.03, i % 2 ? '#8b7350' : '#7a6344', { gloss: 0.05, dirt: 0.8 }, 0.2);
}

const cloth: Look = { gloss: 0.04, dirt: 0.7 };
/** How high the cloth is, its shoulders, half of its width on top and at the shoulders, and where it ends. */
type Station = readonly [x: number, high: number, shoulder: number, top: number, wide: number, hem: number];
/** One already guesses what it is, by the chimney or by the wings. */
const outlines: Record<FindKind, readonly Station[]> = {
  train: [
    [-9.3, 3.25, 2.9, 1.2, 1.62, 1.05], [-8.4, 3.75, 3.45, 1.1, 1.65, 0.95], [-2.4, 3.9, 3.5, 1.1, 1.65, 0.95], [-1.6, 4.5, 3.98, 0.95, 1.7, 0.95], [1.1, 4.5, 3.98, 0.95, 1.7, 0.95], [1.7, 4.42, 3.4, 0.62, 1.55, 0.95],
    [6.2, 4.42, 3.5, 0.62, 1.55, 0.95], [6.7, 4.5, 3.98, 0.75, 1.5, 0.95], [7.1, 4.82, 4.0, 0.7, 1.5, 0.95], [7.9, 4.82, 4.0, 0.7, 1.5, 0.95], [8.6, 4.3, 3.9, 0.7, 1.5, 1.0], [9.3, 2.3, 1.8, 0.8, 1.45, 1.1],
  ],
  plane: [
    [-3.4, 3.7, 2.7, 0.45, 1.25, 1.5], [0.6, 4.35, 3.35, 0.55, 1.5, 1.6], [1.9, 4.6, 3.75, 0.7, 3.9, 1.7], [5.0, 5.1, 4.5, 0.7, 4.1, 1.9], [5.75, 5.2, 4.3, 0.7, 3.4, 2.2], [6.5, 5.25, 4.2, 0.6, 1.5, 2.3], [7.7, 4.95, 4.0, 0.5, 1.1, 2.6], [8.5, 4.1, 3.6, 0.3, 0.6, 2.9],
  ],
  boat: [
    [-5.2, 3.3, 2.95, 1.3, 2.15, 1.5], [-4.6, 4.0, 3.75, 1.2, 2.15, 1.45], [-2.3, 4.3, 3.95, 1.2, 2.15, 1.45], [-1.9, 6.85, 5.4, 0.6, 2.05, 1.45], [-0.5, 6.85, 5.4, 0.6, 2.05, 1.45], [0.2, 4.9, 4.1, 1.2, 2.15, 1.45], [1.1, 5.15, 4.7, 1.4, 2.15, 1.45], [4.3, 5.35, 4.7, 1.3, 2.15, 1.45], [5.1, 3.3, 2.8, 1.2, 2.1, 1.6],
  ],
};

/** A large cloth over the middle of it, with a rope around. What sticks out is for everybody to guess. */
export function addCover(b: Kit, kind: CarrierKind): void {
  if (kind === 'ship') return;
  const line = outlines[kind];
  const [from, to] = [line[0]![0], line.at(-1)![0]];
  const at = (x: number): Station => {
    const i = Math.max(1, line.findIndex(([place]) => place >= x));
    const [p, q] = [line[i - 1]!, line[i]!];
    const t = Math.max(0, Math.min(1, (x - p[0]) / (q[0] - p[0])));
    const soft = t * t * (3 - 2 * t);
    return p.map((v, k) => v + (q[k]! - v) * soft) as unknown as Station;
  };
  const count = b.isSmall ? 14 : 46;
  const ribs = Array.from({ length: count + 1 }, (_, i): Vec[] => {
    const x = from + ((to - from) * i) / count;
    const [, high, shoulder, top, wide, hem] = at(Math.min(x, to - 1e-6));
    const fold = b.isSmall ? 0 : (i % 2 ? 0.06 : -0.03) * (0.6 + 0.4 * Math.sin(i * 1.7));
    const low = hem + (b.isSmall ? 0 : 0.11 * Math.sin(i * 2.3));
    const side = (z: number): Vec[] => [[x, low, z * (wide + 0.1 + fold * 1.6)], [x, (low + shoulder) / 2, z * (wide + 0.03 + fold)], [x, shoulder, z * (wide + fold * 0.5)], [x, high - 0.13 * (high - shoulder), z * (top + 0.12)], [x, high, z * top * 0.5]];
    return [...side(1), [x, high + 0.02, 0], ...side(-1).toReversed()];
  });
  loft(b, ribs, '#8c8766', cloth, (i) => [ribs[i]![0]![0], ribs[i]![0]![1] + 0.5, 0]);
  for (const [end, way] of [[ribs[0]!, -1], [ribs.at(-1)!, 1]] as const) {
    const quads = end.slice(0, 5).map((p, i): [Vec, Vec, Vec, Vec] => [end[10 - i]!, p, end[i + 1]!, end[9 - i]!]);
    b.faces(way < 0 ? quads : quads.map(([p, q, r, s]) => [q, p, s, r]), '#837e5f', cloth);
  }
  const [right, left] = [1, 9].map((k) => ribs.map((rib): Vec => [rib[k]![0], rib[k]![1], rib[k]![2] + (k === 1 ? 0.02 : -0.02)])) as [Vec[], Vec[]];
  b.fine(() => b.pipe([...right, ...left.toReversed(), right[0]!], 0.035, '#c9b27a', cloth, 5));
}
