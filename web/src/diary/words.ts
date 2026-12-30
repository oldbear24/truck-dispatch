import type { Life } from '../api';
import { daysInSeason, seasonAt, seasonName } from '../almanac/calendar';
import { duration, money, past, plural } from '../format';

const whole = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });
/** "10,000 km" */
export const kmText = (km: number) => `${whole.format(km)} km`;

/** A moment in the middle of a sentence: "today, 14:20" */
export const said = (t: number) => past(t).replace(/^(Today|Yesterday)/, (word) => word.toLowerCase());

/** The best 28 days are always a season: "Spring of year 2: €4,200 with 31 trips" */
export function bestText({ day, profit, trips }: NonNullable<Life['bestMonth']>): string {
  const { year, season } = seasonAt(Math.floor(day / daysInSeason));
  return `${seasonName[season]} of year ${year}, ${money(profit)} with ${plural(trips, 'trip')}`;
}


export function troubleText({ breakdowns, workshopMs, name }: Pick<Life, 'breakdowns' | 'workshopMs' | 'name'>): string {
  const care = workshopMs > 0 ? ` It has spent ${duration(workshopMs)} of game time in the workshop.` : '';
  return `${breakdowns === 0 ? `${name} has never broken down.` : `${name} has broken down ${breakdowns === 1 ? 'once' : `${breakdowns} times`}.`}${care}`;
}

/** What this distance would be somewhere else, for somebody who cannot imagine so many km. */
export function farText(meters: number): string | null {
  const km = meters / 1000;
  if (km >= 384_400) return km >= 768_800 ? 'To the moon and back.' : 'As far as the moon.';
  if (km >= 40_075) { const n = Math.floor(km / 40_075); return n === 1 ? 'Once around the world.' : `${n} times around the world.`; }
  return km >= 2_800 ? `Like from Kiel to Athens${km >= 5_600 ? ' and back' : ''}.` : null;
}

