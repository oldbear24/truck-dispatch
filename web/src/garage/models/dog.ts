import type { Cab, Job } from './cab';
import { brown, coat, cream, headOf, type Shapes } from '../../yard/models/dogParts';

/** Smaller than in the yard, where he is seen from far away. */
const size = 0.62;
const matt = { gloss: 0.1, dirt: 0, rust: 0 } as const;

/**
 * Colleague beside the driver, on the right. He sits on the seat, or he has his head out of the window. His ears hang down, and "wind" lifts
 * them for a picture that does not move.
 */
export function addDog({ b, vehicle: { dog } }: Job, { shell, windscreen: { low }, window, roof }: Cab): void {
  if (!dog) return;
  // The same place as the seat, see addInside.
  const { back, half } = shell.at(low);
  const [x, z] = [Math.max(window.back - 0.15, back + 0.12) + 0.42, half * 0.5];
  const room = Math.min(0.3, (Math.min(window.high, roof.y) - low) * 0.42);
  const isOut = dog !== 'sits';
  const head = isOut ? { x: Math.min(window.front - 0.3, x + 0.12), y: low + room, z: shell.at(low + room).half + 0.16 } : { x: x + 0.06, y: low + room, z };
  b.ball([0.36, 0.62, 0.38], [x - 0.02, low - 0.12, z + (isOut ? 0.06 : 0)], coat, matt, { z: -12, x: isOut ? 14 : 0 }, 8);
  b.ball([0.2, 0.36, 0.28], [x + 0.13, low - 0.08, z + (isOut ? 0.08 : 0)], cream, matt, { z: -12 }, 7);
  for (const side of [0.09, -0.09]) b.bar([x + 0.12, low - 0.1, z + side], [x + 0.2, low - 0.36, z + side], 0.085, coat, matt);
  b.bar([x + 0.02, low, z + (isOut ? 0.1 : 0)], [head.x - 0.06, head.y - 0.02, head.z - (isOut ? 0.05 : 0)], 0.22, coat, matt);
  b.place([head.x - 0.05, head.y - 0.08, head.z - (isOut ? 0.07 : 0)], { x: isOut ? 38 : 0, z: -14 }, () => b.rod(0.155, 0.05, [0, -0.04, 0], 'y', '#d6322a', { ...matt, gloss: 0.4 }, 10));
  b.place([head.x, head.y, head.z], { y: isOut ? -16 : -12, z: isOut ? 6 : 0 }, () => b.scaled([size, size, size], () => {
    headOf(b as Shapes);
    b.ears([-0.04, 0.26, 0], () => {
      for (const side of [1, -1]) b.place([-0.04, 0.26, side * 0.2], { x: side * -16, z: dog === 'wind' ? -74 : 8 }, () => b.block([0.2, 0.38, 0.08], [0, -0.34, 0], brown, matt, 0.04));
    });
  }));
}
