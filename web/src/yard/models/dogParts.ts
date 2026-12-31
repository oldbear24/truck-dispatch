// What Colleague looks like, for the yard and for the cabs in which he rides along.

export const coat = '#d08a45';
export const cream = '#fbf1de';
export const brown = '#5a3420';
export const nose = '#1d1a1a';

type Vec = [number, number, number];
type Look = { gloss?: number };
/** What both kinds of builders can do. */
export interface Shapes {
  ball: (size: Vec, at: Vec, colour: string, look?: Look) => unknown;
  block: (size: Vec, at: Vec, colour: string, look?: Look, cut?: number) => unknown;
  box: (size: Vec, at: Vec, colour: string, look?: Look, turn?: { z?: number }) => unknown;
}

/** His head without the ears. It looks along X. */
export function headOf(b: Shapes): void {
  const matt = { gloss: 0.1 };
  b.ball([0.56, 0.5, 0.52], [0.1, 0.12, 0], coat, matt);
  b.block([0.36, 0.22, 0.26], [0.4, -0.06, 0], cream, matt, 0.06);
  b.box([0.4, 0.05, 0.1], [0.2, 0.33, 0], cream, matt, { z: -12 }); // a stripe on his forehead
  b.ball([0.13, 0.12, 0.15], [0.59, 0.13, 0], nose, { gloss: 0.7 });
  for (const side of [1, -1]) b.ball([0.08, 0.1, 0.08], [0.33, 0.2, side * 0.14], nose, { gloss: 0.9 });
}
