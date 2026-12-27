import type { World } from '../api';
import { plural } from '../format';

export const seasons = ['spring', 'summer', 'autumn', 'winter'] as const;
export type Season = (typeof seasons)[number];

export const daysInSeason = 28;
const dayLength = 24 * 3600_000;

export interface CalendarDay {
  year: number;
  season: Season;
  /** From 1. */
  day: number;
}

/** Counts up with each day of the game. A day begins at midnight of the game clock, and the first one is the day when the world began. */
export const dayNumber = ({ epoch }: Pick<World, 'epoch'>, gameTime: number) => Math.floor(gameTime / dayLength) - Math.floor(epoch / dayLength);

/** The season with this number since the world began, counted from 0. */
export const seasonAt = (number: number): Pick<CalendarDay, 'year' | 'season'> => ({ year: Math.floor(number / seasons.length) + 1, season: seasons[number % seasons.length]! });

export const seasonNumberAt = (world: Pick<World, 'epoch'>, gameTime: number) => Math.floor(Math.max(0, dayNumber(world, gameTime)) / daysInSeason);

/** The day in the short year of the game. The server counts in the same way, see season.go. */
export function calendarAt(world: Pick<World, 'epoch'>, gameTime: number): CalendarDay {
  const days = Math.max(0, dayNumber(world, gameTime));
  return { ...seasonAt(Math.floor(days / daysInSeason)), day: (days % daysInSeason) + 1 };
}

export const seasonName: Record<Season, string> = { spring: 'Spring', summer: 'Summer', autumn: 'Autumn', winter: 'Winter' };

/** "Winter, day 12" */
export const dayText = ({ season, day }: Pick<CalendarDay, 'season' | 'day'>) => `${seasonName[season]}, day ${day}`;

/** "Summer starts in 3 days" */
export function nextSeasonText({ season, day }: Pick<CalendarDay, 'season' | 'day'>): string {
  const next = seasonName[seasons[(seasons.indexOf(season) + 1) % seasons.length]!];
  const left = daysInSeason - day + 1;
  return left === 1 ? `${next} starts tomorrow` : `${next} starts in ${plural(left, 'day')}`;
}
