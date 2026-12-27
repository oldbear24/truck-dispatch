import { daysInSeason, seasonAt, seasonName } from '../almanac/calendar';
import { request } from '../api';
import { kilometres, money } from '../format';

/** Mirrors records.go. The best that one company has done. */
export interface Best {
  company: string;
  isOwn: boolean;
  /** Metres, cents or kilograms. */
  value: number;
  /** Of the game, counted from 0. For a week, its first day. */
  day: number;
  /** Cities, only for a trip. */
  from: string | null;
  to: string | null;
}

export type RecordId = 'longest_trip' | 'best_day' | 'most_tonnes';

export interface RecordLine { id: RecordId; own: Best | null; world: Best | null }

export const getRecords = () => request<RecordLine[]>('/api/records');

const whole = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1 });

export const about: Record<RecordId, { title: string; how: string; value: (n: number) => string }> = {
  longest_trip: { title: 'Longest trip', how: 'With a load, without the way to it', value: kilometres },
  best_day: { title: 'Best day', how: 'What the trips of one game day have brought', value: money },
  most_tonnes: { title: 'Most freight in a week', how: 'One real week, which is a season', value: (kg) => `${whole.format(kg / 1000)} t` },
};

/** "Spring, day 12, year 1". A week has no day. */
export function whenText(id: RecordId, day: number): string {
  const { season, year } = seasonAt(Math.floor(day / daysInSeason));
  return id === 'most_tonnes' ? `${seasonName[season]}, year ${year}` : `${seasonName[season]}, day ${(day % daysInSeason) + 1}, year ${year}`;
}
