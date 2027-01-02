import type { Truck } from '../api';
import { clock } from '../format';
import { stageAt } from '../progress';
import type { Ferry, Ship } from './ferries';

/** Always the same for one ship until it lands, and different for each crossing. */
export const shipId = ({ ferry, from, leavesAt }: Pick<Ship, 'ferry' | 'from' | 'leavesAt'>): string => `${ferry.id}.${from}.${Math.round(leavesAt / 60_000)}`;
/** "Helsinki" */
export const goalOf = ({ ferry, from }: Pick<Ship, 'ferry' | 'from'>) => ferry.name.split(' – ')[1 - from] ?? ferry.ports[1 - from]!.name;

/** The own vehicles that are on a ship. They land with it, and the next one of this way lands a whole day of the game later. */
export function onBoard(ship: Ship, fleet: readonly Truck[], now: number, landsIn: number, speed: number): Truck[] {
  return fleet.filter(({ trip }) => {
    const s = trip?.segments[stageAt(trip.segments, now)];
    const sea = s?.kind === 'ferry' ? trip!.legs[s.leg]?.sea : null;
    return !!sea && sea.ferry === ship.ferry.id && sea.from === ship.from && Math.abs(s!.endsAt - now - landsIn) < (3 * 3_600_000) / speed;
  });
}

/** When the next ones leave, in the time of the player. */
export function timetable(ferry: Ferry, speed: number, game: number, now: number): string {
  const day = 86_400_000;
  const next = ferry.sails.map(({ leavesAt }, from) => {
    const at = leavesAt * 60_000;
    const left = (((at - game) % day) + day) % day;
    return `from ${ferry.name.split(' – ')[from] ?? ferry.ports[from]!.name} at ${clock(now + left / speed)}`;
  });
  return `The next ones leave ${next.join(', and ')}.`;
}
