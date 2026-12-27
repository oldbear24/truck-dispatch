import { request } from '../api';
import { duration, plural } from '../format';

/** Mirrors away.go in server/internal/game: what happened while the player was not here, on any device. */
export interface Away {
  from: number;
  until: number;
  /** That ended. */
  trips: number;
  late: number;
  /** By how much the account changed, in cents. */
  money: number;
  /** Cities that no vehicle of the company had seen before. */
  firstVisits: string[];
}

/** Tells the server that the player looks at the game now. It answers with the summary of the last longer absence, if there is one. */
export const here = () => request<Away | null>('/api/here', {});
export const putAway = (until: number) => request<unknown>(`/api/away/${until}`, undefined, 'DELETE');

/** "A, B and C". */
export const list = (names: string[]) => (names.length < 2 ? names.join() : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

/** "3 trips have ended, 1 of them late." */
export function tripsText({ trips, late }: Pick<Away, 'trips' | 'late'>): string {
  if (trips === 0) return 'No trip has ended.';
  if (trips === 1) return `1 trip has ended${late ? ', and it was late' : ''}.`;
  return `${trips} trips have ended${late === 0 ? '' : late === trips ? ', all of them late' : `, ${late} of them late`}.`;
}

/** "2 days" is easier to read than "49 h 12 min". */
export function awayFor(ms: number): string {
  const hours = Math.round(ms / 3_600_000);
  if (hours >= 48) return plural(Math.round(hours / 24), 'day');
  return hours >= 3 ? `${hours} h` : duration(ms);
}
