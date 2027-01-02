import type { LngLat } from '../map/style';

// What the server says about the sea of a line. See section 13 of the contract of the sea ship. Waves are in metres, wind in km/h, metres from the first stop.

/** What a ship does when a storm is on its way: stay in the port, go behind the islands, or go on slowly. */
export const storms = ['wait', 'behind', 'slow'] as const;
export type Storm = (typeof storms)[number];

export interface SeaWeather { /** The water, see `SeaStretch`. */ id: string; /** The weather as the almanac calls it. */ sky: string; windKmh: number; /** In degrees, with the clock from the north. */ windFrom: number; waves: number }
/** The sea on one day of the game. */
export interface SeaDay { day: number; startsAt: number; sure: 'now' | 'tomorrow' | 'later'; waters: SeaWeather[]; /** In the Gulf of Finland, in winter. */ iceCm?: number }
/** One water: 'south', 'middle' or 'gulf'. A newer server can know more. */
export interface SeaStretch { id: string; from: number; to: number }
export interface SeaLine {
  today: SeaDay;
  next: SeaDay[];
  waters: SeaStretch[];
  /** The way behind the islands, with its own metres. */
  sheltered: { meters: number; points: LngLat[]; waters: SeaStretch[] };
}

/** One answer to a storm, with everything that it means for this trip. */
export interface StormOption {
  id: Storm;
  departsAt: number;
  arrivesAt: number;
  /** Of the whole trip. */
  cost: number;
  /** Why it is not possible. */
  why: string | null;
  /** For a storm that nobody has foretold: how likely of 100, and the most that it costs and how late it can get. */
  chance: number;
  costsAtMost: number;
  lateAtMost: number;
}
export interface SeaQuote {
  days: SeaDay[];
  /** Whether a storm is on its way, so that the player has to say what the ship does. */
  isStorm: boolean;
  storm: Storm;
  /** Empty without a storm. */
  options: StormOption[];
  way: 'usual' | 'sheltered';
  meters: number;
  /** The highest waves that it meets, and from where on they are a storm for this ship. */
  waves: number;
  most: number;
  /** For the way behind the islands. It is in the cost already. */
  pilot: number;
  /** Null without ice. Missing on an older server. */
  ice?: { cm: number; isBehindBreaker: boolean; waitMs: number } | null;
}
