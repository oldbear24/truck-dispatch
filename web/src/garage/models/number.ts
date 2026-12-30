import type { Plate } from '../../plates/plate';
import type { Kit, Vec } from './kit';

/** The number plates of the country are 520 millimetres wide. */
export const numberSize: [number, number] = [0.52, 0.11];

/**
 * A number plate. `at` is the middle of its face, and `way` is 1 at the front end and -1 behind. `deep` is how far its holder reaches
 * back to the vehicle, and without one it lies flat on something. `lean` is how much it hangs down on one side, in degrees.
 */
export function addNumber(b: Kit, plate: Plate, [x, y, z]: Vec, way: 1 | -1, deep = 0, lean = 0): void {
  b.place([x, y, z], { x: lean }, () => {
    if (deep) {
      // Only the sides that one can see: nobody looks from below, and the plate itself is in front.
      const [half, up, back] = [numberSize[0] / 2, numberSize[1] / 2, -way * deep];
      const side = (a: Vec, c: Vec): [Vec, Vec, Vec, Vec] => [a, c, [back, c[1], c[2]], [back, a[1], a[2]]];
      const [l, r] = [half * way, -half * way];
      b.faces([side([0, up, l], [0, -up, l]), side([0, -up, r], [0, up, r]), side([0, up, r], [0, up, l])], '#20262c', { gloss: 0.3, dirt: 0.8 });
    }
    b.picture({ kind: 'number', plate }, numberSize, [way * 0.001, 0, 0], [0, 0, -way], [0, 1, 0]);
  });
}
