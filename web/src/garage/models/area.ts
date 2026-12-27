import { conditionOf } from '../catalogue/maintenance';
import type { Job } from './cab';
import type { Kit } from './kit';

/**
 * Spreads the paint scheme over a vehicle: the length over which stripes and waves run, and the two heights where the
 * second colour ends below and begins above.
 */
export function setArea(b: Kit, [back, front]: [number, number], [low, belt]: [number, number]): void {
  const height = (belt - low) / 0.33;
  b.coat.area = [back, low - 0.34 * height, front - back, height];
}

/** Tired springs let one side hang down. */
export function onSprings({ b, vehicle }: Job, build: () => void): void {
  const isTired = !b.isSmall && conditionOf(vehicle.condition, 'suspension') < 30;
  b.place([0, isTired ? -0.035 : 0, 0], { x: isTired ? 1.3 : 0, z: isTired ? -0.4 : 0 }, build);
}
