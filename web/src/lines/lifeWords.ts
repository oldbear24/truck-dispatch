import { duration, kilometres } from '../format';
import type { LineLife } from './api';

/** "1st", "10th", "100th" */
export function ordinal(n: number): string {
  const last = n % 100 > 10 && n % 100 < 14 ? 0 : n % 10;
  return `${n.toLocaleString('en-GB')}${['th', 'st', 'nd', 'rd'][last] ?? 'th'}`;
}

const whatHappened: Readonly<Record<string, string>> = { locomotive: 'the locomotive broke down', engineFire: 'an engine was on fire', engineTrouble: 'the engine broke down' };

/** One line of the diary. */
export function diaryText({ kind, n, what }: Pick<LineLife['diary'][number], 'kind' | 'n' | 'what'>): string {
  switch (kind) {
    case 'bought': return 'Its first day with you';
    case 'firstTrip': return 'Its first trip';
    case 'trips': return `Its ${ordinal(n)} trip`;
    case 'km': return `${kilometres(n * 1000)} on its clock`;
    case 'firstEmergency': return `Its first emergency${what && whatHappened[what] ? `: ${whatHappened[what]}` : ''}`;
    case 'longestDelay': return `Its longest delay, ${duration(n)}`;
  }
}

/** How far and how long it has been on its way. For a plane, the hours in the air count. */
export const wayText = ({ meters, movedMs, trips }: Pick<LineLife, 'meters' | 'movedMs' | 'trips'>, isPlane: boolean): string =>
  `${trips.toLocaleString('en-GB')} ${isPlane ? 'flight' : 'trip'}${trips === 1 ? '' : 's'}, ${kilometres(meters)}, ${Math.round(movedMs / 3_600_000).toLocaleString('en-GB')} h ${isPlane ? 'in the air' : 'on the way'}`;
