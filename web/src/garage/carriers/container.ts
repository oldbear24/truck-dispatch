import type { Kit, Vec } from '../models/kit';
import { bright, chrome, steel } from '../models/looks';

/** A container of 45 feet. `at` is the middle of its bottom, and its doors look back. */
export const boxSize = { long: 13.4, high: 2.58, wide: 2.46 };

export function addContainer(b: Kit, [x, y, z]: Vec, colour: string): void {
  const { long, high, wide } = boxSize;
  b.block([long, high, wide], [x, y, z], colour, { gloss: 0.35, rust: 0.7 }, 0.03);
  b.fine(() => {
    // Ribs along the side, the corners, and the doors at the back
    for (let k = -9; k <= 9; k++) for (const s of [1, -1]) b.box([0.16, 2.2, 0.03], [x + k * 0.68, y + 0.19, z + s * (wide / 2 + 0.005)], colour, { gloss: 0.2 });
    for (const sx of [-6.68, 6.68]) for (const sz of [-1.2, 1.2]) {
      b.box([0.14, high + 0.02, 0.12], [x + sx, y, z + sz], '#39424b', steel);
      for (const h of [0, high - 0.1]) b.box([0.2, 0.12, 0.14], [x + sx, y + h, z + sz], '#2a3138', steel);
    }
    for (const s of [-0.5, 0.5]) b.rod(0.03, 2.2, [x - long / 2 - 0.04, y + 1.28, z + s], 'y', bright, chrome, 6);
    b.box([0.02, 2.3, 0.02], [x - long / 2 - 0.01, y + 0.12, z], '#20262c', steel);
  });
}
