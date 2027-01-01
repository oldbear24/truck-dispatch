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
};
export const modeTitle = (kind: Kind): string => texts[kind].title;
export const modeText = (kind: Kind, id: string): { name: string; what: string } => texts[kind].of[id] ?? { name: id, what: '' };
/** All choices of the server, the usual one in the middle. One that the page does not know comes last. */
export const inOrder = <T extends { id: string }>(options: readonly T[]): T[] => {
  const place = ({ id }: T) => { const i = (modes as readonly string[]).indexOf(id); return i < 0 ? modes.length : i; };
  return options.toSorted((a, b) => place(a) - place(b));
};

/** Why it stands still: for the plan, and while it happens. */
const stayText: Record<string, (where: string) => string> = {
  passing: (where) => `Lets a faster train pass near ${where}`,
  works: (where) => `Waits for work on the line near ${where}`,
  snow: (where) => `Waits for a snow plough near ${where}`,
  queue: () => 'Waits in the queue for the take-off',
  ice: () => 'Ice is washed off the wings',
  oncoming: (where) => `Lets another boat pass in the narrow bend near ${where}`,
  bridge: (where) => `Takes in water, so that it fits below the bridge near ${where}`,
};
export const whyItStands = ({ kind, where }: { kind: string; where: string }): string => stayText[kind]?.(where) ?? `Waits near ${where}`;
export const stayLine = (stay: WayQuote['stays'][number]): string => `${whyItStands(stay)}: ${duration(stay.lasts)}${stay.price > 0 ? `, ${money(stay.price)}` : ''}`;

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
