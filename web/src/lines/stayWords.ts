import { clock, duration, money } from '../format';
import type { Line, WayQuote } from './api';

type Kind = Line['kind'];
/** The one choice of a trip, in the order in which it is shown: the usual one stands in the middle. */
export const modes = ['express', 'low', 'slow', 'usual', 'goods', 'high', 'fast'] as const;

const texts: Record<Kind, { title: string; of: Record<string, { name: string; what: string }> }> = {
  train: {
    title: 'How it goes', of: {
      express: { name: 'Fast slot', what: 'No other train passes it.' },
      usual: { name: 'Usual slot', what: 'At busy hours, some trains pass it.' },
      goods: { name: 'Slow slot', what: 'Cheaper, but twice as many trains pass it.' },
    },
  },
  plane: {
    title: 'How high it flies', of: {
      low: { name: 'Low', what: 'Little wind, but more fuel.' },
      usual: { name: 'Usual', what: 'Some wind.' },
      high: { name: 'High', what: 'Much wind and less fuel, and it climbs for longer.' },
    },
  },
  boat: {
    title: 'How fast it goes', of: {
      slow: { name: 'Slow', what: 'Needs much less diesel.' },
      usual: { name: 'Usual', what: 'Neither slow nor in a hurry.' },
      fast: { name: 'Fast', what: 'Sooner there, with much more diesel.' },
    },
  },
  ship: {
    title: 'How fast it goes', of: {
      slow: { name: 'Slow', what: 'Needs less diesel. Good if you come back only tomorrow.' },
      usual: { name: 'Usual', what: 'Neither slow nor in a hurry.' },
      fast: { name: 'Fast', what: 'Sooner there, with much more diesel.' },
    },
  },
};
export const modeTitle = (kind: Kind): string => texts[kind].title;
export const modeText = (kind: Kind, id: string): { name: string; what: string } => texts[kind].of[id] ?? { name: id, what: '' };
/** All choices of the server, the usual one in the middle. One that the page does not know comes last. */
export const inOrder = <T extends { id: string }>(options: readonly T[]): T[] => {
  const place = ({ id }: T) => { const i = (modes as readonly string[]).indexOf(id); return i < 0 ? modes.length : i; };
  return options.toSorted((a, b) => place(a) - place(b));
};

/** With a server that knows the traffic of others, each wait has a cause that one can see. */
const withOthers: Record<string, string> = {
  express: 'Faster trains pass it while both drive.',
  usual: 'It waits when a faster train comes from behind.',
  goods: 'Cheaper, but it also lets freight trains pass.',
};
export const modeWhat = (kind: Kind, id: string, hasTraffic: boolean): string => (hasTraffic && kind === 'train' && withOthers[id]) || modeText(kind, id).what;

const counted = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth', 'Tenth'] as const;
/** In the middle of a sentence: "two", or "12". */
export const ordinalNumber = (n: number): string => ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'][n] ?? String(n);
export const ordinal = (n: number): string => counted[n - 1] ?? `Number ${n}`;

export interface Stay { kind: string; where: string; /** Whom it waits for. */ by?: { kind: string; isPlayer: boolean; landsFirst?: boolean } | null; /** In a queue, how many are before it. */ before?: number }
const trainName: Record<string, string> = { passenger: 'passenger train', freight: 'freight train' };
/** Such as "a passenger train" or "a slower freight train". Who it is, is only known to a server with the traffic of others. */
const trainOf = (by: Stay['by'], usual: string, how = ''): string => (by?.isPlayer ? `a ${how}train of another company` : by && trainName[by.kind] ? `a ${how}${trainName[by.kind]}` : usual);
const onSea: Record<string, string> = { ferry: 'the ferry', freighter: 'a freighter', ship: 'another ship' };
/** Why it stands still: for the plan, and while it happens. */
const stayText: Record<string, (stay: Stay) => string> = {
  track: ({ where }) => `Waits for a free track at ${where}`,
  passing: ({ where, by }) => `Lets ${trainOf(by, 'a faster train')} pass near ${where}`,
  ahead: ({ where, by }) => `Waits near ${where}, because ${trainOf(by, 'a slower train', 'slower ')} is in front of it`,
  signal: ({ where }) => `Waits at the signal before ${where} until a track is free`,
  works: ({ where }) => `Waits for work on the line near ${where}`,
  snow: ({ where }) => `Waits for a snow plough near ${where}`,
  queue: ({ before, by }) => (by?.landsFirst ? 'Waits, because a plane with an engine fire lands first' : before === undefined ? 'Waits in the queue for the take-off' : before === 0 ? 'Waits until the runway is free' : `Waits until ${before === 1 ? 'another plane has' : `${before} other planes have`} taken off`),
  holding: ({ where, by }) => (by?.landsFirst ? 'Flies in circles, because a plane with an engine fire lands first' : `Flies in circles before ${where} until the runway is free`),
  ice: () => 'Ice is washed off the wings',
  oncoming: ({ where, by }) => (by && onSea[by.kind] ? `Lets ${by.isPlayer ? 'a ship of another company' : onSea[by.kind]} go first in the narrow water near ${where}` : `Lets ${by?.isPlayer ? 'a boat of another company' : 'another boat'} pass in the narrow bend near ${where}`),
  seaStorm: ({ where }) => `Waits for the end of the storm, near ${where}`,
  icebreaker: () => 'Waits for the icebreaker',
  bridge: ({ where }) => `Takes in water, so that it fits below the bridge near ${where}`,
  berth: ({ where }) => `Waits for a free crane at ${where}`,
  lockQueue: ({ where }) => `Waits for a free chamber before the lock in ${where}`,
  chamber: ({ where }) => `Is in the lock in ${where}`,
  lock: ({ where }) => `Goes through the lock in ${where}, because the water is low`,
};
/** A reason that the page does not know yet is only a wait. */
export const whyItStands = (stay: Stay): string => stayText[stay.kind]?.(stay) ?? (stay.where ? `Waits near ${stay.where}` : 'Waits for a moment');
export const stayLine = (stay: WayQuote['stays'][number]): string => `${whyItStands(stay)}: ${duration(stay.lasts)}${stay.startsAt === undefined ? '' : ` from ${clock(stay.startsAt)}`}${stay.price > 0 ? `, ${money(stay.price)}` : ''}`;

/** The wind at the chosen height, or what makes a boat slower. */
export function weatherOfWay({ wind, slower }: Pick<WayQuote, 'wind' | 'slower'>): string | undefined {
  if (slower) return slower === 'fog' ? 'Fog on the river makes it slower.' : 'Ice on the river makes it slower.';
  if (wind === null) return undefined;
  const speed = Math.round(Math.abs(wind));
  return speed < 5 ? 'There is almost no wind at this height.' : `The wind ${wind > 0 ? 'helps' : 'comes from the front'}, with ${speed} km/h.`;
}

/** Work on the line on these days, known before. */
export const worksText = ({ startsAt, where, lasts }: NonNullable<Line['works']>[number], now: number): string =>
  `Work on the line near ${where} ${startsAt <= now ? 'now' : `from ${clock(startsAt)}`}: each train waits ${duration(lasts)}.`;
