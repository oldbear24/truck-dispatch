import type { Season } from '../yard/outside';
import { chance } from './path';
import type { Air } from './weather';

// What one can find in "Ride along" for the album. The place and the day decide what stands where, so two players who ride at the same
// place see the same. Finding something is worth nothing but joy.

/** The same names as in album.go on the server. Only add, never take one away. */
export const stickers = [
  'cow', 'hay', 'church', 'castle', 'windmill', 'stork', 'deer', 'tractor', 'bus', 'ice-cream-van', 'police-car', 'balloon', 'train', 'other-truck',
  'plate-at', 'plate-cz', 'plate-de', 'plate-pl', 'plate-sk', 'northern-hare', 'wedding-car', 'circus-truck',
] as const;
export type Sticker = (typeof stickers)[number];

/** What stands beside the road at a free spot, and what drives there instead of a car. */
export type Standing = 'cow' | 'hay' | 'church' | 'castle' | 'windmill' | 'stork' | 'deer' | 'tractor' | 'northern-hare';
export type Driving = 'bus' | 'ice-cream-van' | 'police-car' | 'wedding-car' | 'circus-truck' | 'tractor';

/** The ground of a free spot, as the land tells it. */
export const grounds = ['other', 'field', 'meadow', 'forest'] as const;
export type SpotGround = (typeof grounds)[number];

/** A free spot in the land: metres that are free around it, and a number from 0 to 1 that belongs to its place on the map. */
export interface FreeSpot { ground: SpotGround; room: number; luck: number; /** Metres to the own road. */ away: number; isHigh: boolean }

interface Day { day: number; season: Season; hour: number; air: Air }

/** At most so many of the spots have something on them. Large things need more room, and stand further away. In five minutes one passes about one church, and not always a castle. */
const share = 0.4;
/** Where only few things can be, as in winter, a spot stays empty more often. Otherwise the rarest thing would be everywhere then. */
const usual = 9;
const often: Record<Standing, number> = { cow: 4, hay: 2.4, church: 0.4, castle: 0.14, windmill: 0.3, stork: 3, deer: 2, tractor: 0.9, 'northern-hare': 0.15 };

/** How likely each thing is at a spot, on this day and at this hour. */
function weightOf(thing: Standing, { ground, room, away, isHigh }: FreeSpot, { season, hour, air }: Day): number {
  const isWinter = season === 'winter';
  const isTwilight = hour < 8.5 || hour > 18.5;
  switch (thing) {
    case 'cow': return ground === 'meadow' && !isWinter ? 1 : 0;
    case 'hay': return (ground === 'meadow' || ground === 'field') && !isWinter && season !== 'spring' ? 1 : 0;
    case 'church': return room >= 13 && away > 34 && !isHigh ? 1 : 0;
    case 'castle': return room >= 13 && away > 42 ? (ground === 'forest' ? 1.6 : 0.8) : 0;
    case 'windmill': return room >= 13 && away > 34 && ground === 'field' && !isHigh ? 1 : 0;
    // Storks fly to the south in autumn. They like wet meadows.
    case 'stork': return ground === 'meadow' && away < 34 && (season === 'spring' || season === 'summer') && !isHigh ? 1 + air.rain : 0;
    case 'deer': return away < 40 ? (ground === 'forest' ? 1.4 : ground === 'meadow' ? 0.6 : 0) * (isTwilight ? 2 : 0.45) : 0;
    case 'tractor': return ground === 'field' && !isWinter && !isHigh && hour > 5 && hour < 21 ? 1.2 : 0;
    // It comes down from the mountains with the snow.
    case 'northern-hare': return isWinter && away < 26 ? 1 + 1.5 * air.snow : isHigh && away < 26 ? 0.25 : 0;
  }
}

/** What stands at a free spot today, or nothing. */
export function standingAt(spot: FreeSpot, day: Day): Standing | null {
  const key = Math.round(spot.luck * 1e6);
  if (chance(key, day.day, 201) > share) return null;
  const all = (Object.keys(often) as Standing[]).map((thing) => [thing, often[thing] * weightOf(thing, spot, day)] as const);
  let pick = chance(key, day.day, 202) * Math.max(usual, all.reduce((sum, [, weight]) => sum + weight, 0));
  for (const [thing, weight] of all) if ((pick -= weight) < 0 && weight > 0) return thing;
  return null;
}

/** What drives there instead of a usual car. `id` belongs to the car. */
export function drivingAs(id: number, kind: string | undefined, { day, season, hour }: Day): Driving | null {
  const luck = chance(id, day, 211);
  const isSlow = kind === 'road';
  const isWarm = season === 'spring' || season === 'summer';
  const all: [Driving, number][] = [
    ['bus', 0.055], ['police-car', 0.035], ['ice-cream-van', isSlow && isWarm && hour > 9 && hour < 21 ? 0.05 : isWarm ? 0.012 : 0.004], ['tractor', isSlow && hour > 5 && hour < 21 ? 0.03 : 0],
    ['wedding-car', hour > 9 && hour < 19 ? 0.002 : 0], ['circus-truck', 0.0015],
  ];
  let from = 0;
  for (const [thing, more] of all) if (luck < (from += more)) return thing;
  return null;
}

/** A balloon that flies far away: metres from its middle place, and above the road. Only in calm and clear air, in the morning and in the evening. */
export function balloonAt(cell: number, { day, season, hour, air }: Day): { side: number; ahead: number; up: number; shade: number } | null {
  const isTime = (hour > 6 && hour < 11) || (hour > 16.5 && hour < 20.5);
  if (!isTime || season === 'winter' || air.rain || air.snowfall || air.isStormy || air.fog > 0.3 || air.cover > 0.75) return null;
  if (chance(cell, day, 221) > 0.18) return null;
  // So far away and so low that one sees it from the side as well as from behind
  return { side: 170 + 130 * chance(cell, day, 222), ahead: 60 * chance(cell, day, 223), up: 26 + 24 * chance(cell, day, 224), shade: chance(cell, day, 225) };
}

/** Whether a train is on a part of a railway today. */
export const hasTrain = (luck: number, day: number): boolean => chance(Math.round(luck * 1e6), day, 231) < 0.4;
