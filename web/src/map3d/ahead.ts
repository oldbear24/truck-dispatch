import type { Seat } from './seat';
import type { TrainOnLand } from '../map/land';
import { placeAt } from '../lines/way';
import type { LngLat } from '../map/style';

// Where somebody who rides along will be soon. The way is known, so its land can be made before it is in the picture.

/** The land that one sees in so many real seconds is made now, and its tiles are planned even earlier. */
export const [soon, later] = [[2.5, 5, 9, 14], [20, 30, 42]] as const;

/** How far it goes from now on, in metres on the land, for each of these moments. Nothing while it stands. */
export function stepsAhead(seat: Pick<Seat, 'id' | 'kind'>, carriers: readonly TrainOnLand[], toLand: (at: LngLat) => { x: number; z: number }, seconds: readonly number[]): { x: number; z: number }[] {
  const own = carriers.find((c) => c.id === seat.id && c.kind === seat.kind && !c.other);
  if (!own) return [];
  const at = (s: number) => toLand(placeAt(own.way, own.head(s * 1000)));
  const now = at(0);
  return seconds.map(at).map(({ x, z }) => ({ x: x - now.x, z: z - now.z })).filter(({ x, z }) => Math.hypot(x, z) > 20);
}
