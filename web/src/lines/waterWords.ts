import { clock, duration, money } from '../format';
import { listText } from '../names';
import type { Line, LineWater, Water, WaterRisk } from './api';

export const levelName: Record<Water['level'], string> = { low: 'Low water', normal: 'Normal water', high: 'High water' };

/** The regions from which the rivers of the lines get their water, as the weather calls them. */
const regionName: Readonly<Record<string, string>> = { bohemia: 'Bohemia', saxony: 'Saxony', plain: 'the North German Plain', upperdanube: 'the Upper Danube', bavaria: 'Southern Bavaria', alps: 'the Northern Alps' };
/** Why the water is another one than on the day before. Empty if it is about the same. */
export function becauseText({ because, change = 0, regions = [] }: Pick<Water, 'because' | 'change' | 'regions'>): string {
  const known = regions.flatMap((r) => regionName[r] ?? []);
  const where = known.length ? ` in ${listText(known)}` : '';
  switch (because) {
    case 'rain': return `It rained${where} the day before.`;
    case 'melt': return `Snow melted${where} the day before.`;
    case 'drought': return 'There is a drought.';
    case 'usual': return change > 0 ? 'It rises to its usual level.' : 'It falls to its usual level.';
    default: return '';
  }
}
/** Today and tomorrow are certain, because the rain of today has fallen already. */
export const sureText = ({ sure }: Pick<Water, 'sure'>): string => (sure === 'now' ? 'This is sure.' : sure === 'tomorrow' ? 'This is right on 9 of 10 days.' : 'This is right on 6 of 10 days.');

/** "30 cm more than today" */
export function changeText(cm: number, today: number): string {
  const more = cm - today;
  return Math.abs(more) < 1 ? 'as today' : `${Math.abs(more)} cm ${more > 0 ? 'more' : 'less'} than today`;
}

/** What can happen to the boat on this trip. What is likely and bad stands first. */
export function riverTexts(risks: readonly WaterRisk[], { shallow }: Pick<LineWater, 'shallow'>, tripWater: { safeTonnes: number; crossesAt: number } | null, tonnes: number): { text: string; isBad: boolean }[] {
  const texts: { text: string; isBad: boolean }[] = [];
  const find = (kind: WaterRisk['kind']) => risks.find((r) => r.kind === kind);
  const [low, start, engine] = [find('shallow'), find('lowWaterAtStart'), find('engineTrouble')];
  if (low?.chance) {
    const how = low.chance === 100 ? `The water near ${shallow.name} is too low for it` : `In ${low.chance} of 100 cases, the water near ${shallow.name} is too low for it`;
    const safe = tripWater && tripWater.safeTonnes < tonnes ? ` With ${tripWater.safeTonnes.toLocaleString('en-GB')} t, this cannot happen.` : '';
    texts.push({ isBad: low.chance >= 50, text: `${how}. A second boat takes over what is too much. That costs up to ${money(low.costsAtMost)} and takes up to ${duration(low.lateAtMost)} longer.${safe}` });
  } else if (tripWater) {
    texts.push({ isBad: false, text: `It comes past the shallow place near ${shallow.name} at ${clock(tripWater.crossesAt)}, and the water is deep enough there.` });
  }
  if (start?.chance) texts.push({ isBad: start.chance >= 50, text: `${start.chance === 100 ? 'The water is too low when it leaves' : `In ${start.chance} of 100 cases, the water is too low when it leaves`}. Then it stays, and you get all your money back.` });
  if (engine?.chance) texts.push({ isBad: false, text: `On ${engine.chance} of 100 trips, the engine breaks down. You choose what it does, and that costs up to ${money(engine.costsAtMost)}.` });
  return [...texts.filter((t) => t.isBad), ...texts.filter((t) => !t.isBad)];
}

/** How deep a boat lies with so many tonnes, in centimetres of water. */
export const needs = (tonnes: number, { emptyCm, tonnesPerCm }: NonNullable<Line['models'][number]['water']>): number => Math.ceil(emptyCm + tonnes / tonnesPerCm);

/** The server plans a boat for the next two days of the game. How long such a day is, one sees from when the next ones begin. */
export function lastToLeave({ next }: Pick<LineWater, 'next'>, now: number): number {
  const [a, b] = [next[0]?.startsAt, next[1]?.startsAt];
  return a === undefined || b === undefined ? now : now + 2 * (b - a);
}

/** So much a boat of this model can carry on that day, without its own weight. */
export const mostOn = ({ most, mostTonnes }: Pick<Water, 'most' | 'mostTonnes'>, model: string): number => most?.[model] ?? mostTonnes;
