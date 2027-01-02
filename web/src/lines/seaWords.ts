import type { WeatherKind } from '../api';
import { clock, duration, money } from '../format';
import type { SeaDay, SeaLine, SeaQuote, Storm, StormOption } from './seaApi';

// What the pages say about the sea: how high the waves are, what a storm means for one ship, and what it can do.

const waterName: Record<string, string> = { south: 'Southern Baltic Sea', middle: 'Middle of the Baltic Sea', gulf: 'Gulf of Finland' };
export const seaName = (id: string): string => waterName[id] ?? 'The sea';

/** The highest waves of a day, and where they are. */
export function highest({ waters }: Pick<SeaDay, 'waters'>): SeaDay['waters'][number] | undefined {
  return waters.reduce<SeaDay['waters'][number] | undefined>((best, w) => (!best || w.waves > best.waves ? w : best), undefined);
}
/** One number behind the point, as the server sends it: "2.9 m". */
export const metres = (waves: number): string => `${waves.toFixed(1)} m`;

const steps = [[0.5, 'Calm sea'], [1.25, 'Small waves'], [2.5, 'Waves'], [4, 'High waves']] as const;
/** The sea in two words, for somebody who does not know how high 2 m are. */
export const seaText = (waves: number): string => steps.find(([below]) => waves < below)?.[1] ?? 'Very high waves';
/** Whether a ship would rather not meet it. */
export const isStormFor = (waves: number, mostWaves: number): boolean => waves >= mostWaves;
/** For the sign of the weather. A kind that the page does not know is only cloudy. */
export const skyOf = (sky: string): WeatherKind => (['clear', 'clouds', 'rain', 'storm', 'heat', 'fog', 'frost', 'snow'] as const).find((k) => k === sky) ?? 'clouds';

const points = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'] as const;
/** "from the north-west" */
export const windText = (from: number): string => `from the ${points[Math.round((((from % 360) + 360) % 360) / 45) % 8]!}`;

/** The three answers to a storm, in the order in which they are shown: the one that counts without an answer stands first. */
const answers: Record<Storm, { name: string; what: string }> = {
  behind: { name: 'Behind the islands', what: 'The waves are only half as high there. It is a little longer, and a pilot goes along.' },
  wait: { name: 'Wait in the port', what: 'It leaves when nobody expects a storm any more, two days of the game later at most.' },
  slow: { name: 'Slowly through it', what: 'It goes on at half speed, with its bow in the waves.' },
};
export const stormName = (id: Storm): string => answers[id].name;
const order: readonly string[] = ['behind', 'wait', 'slow'];
export const inStormOrder = (options: readonly StormOption[]): StormOption[] => options.filter((o) => o.id in answers).toSorted((a, b) => order.indexOf(a.id) - order.indexOf(b.id));

/** How late it can get, and what that costs, in one sentence. Undefined if nothing can happen. */
function lateText({ chance, lateAtMost, costsAtMost }: Pick<StormOption, 'chance' | 'lateAtMost' | 'costsAtMost'>): string | undefined {
  const late = lateAtMost >= 60_000 ? `up to ${duration(lateAtMost)} later` : undefined;
  const dear = costsAtMost > 0 ? `up to ${money(costsAtMost)} dearer` : undefined;
  const what = [late, dear].filter(Boolean).join(' and ');
  if (!what) return undefined;
  return chance > 0 ? `In ${chance} of 100 cases, a storm comes that nobody has foretold. Then it is ${what}.` : `Other wind and fog can make it ${what}.`;
}
export function optionText(o: StormOption): string {
  const leaves = o.id === 'wait' ? ` It leaves at ${clock(o.departsAt)}, and arrives at ${clock(o.arrivesAt)}.` : ` It arrives at ${clock(o.arrivesAt)}.`;
  return [`${answers[o.id].what}${leaves}`, lateText(o)].filter(Boolean).join(' ');
}

/** What a storm is for this ship, as the heading of the question. */
export function stormText({ waves, most, days }: Pick<SeaQuote, 'waves' | 'most' | 'days'>): string {
  const worst = Math.max(waves, ...days.map((d) => highest(d)?.waves ?? 0));
  return `A storm is on its way, with waves of up to ${metres(worst)}. Your ship likes them below ${metres(most)}.`;
}

export interface SeaRisk { kind: string; chance: number; costsAtMost: number; lateAtMost: number }
/** What can happen on this trip. What the player can do nothing about stands last. */
export function seaRisks(risks: readonly SeaRisk[] | null | undefined): { text: string; isBad: boolean }[] {
  return (risks ?? []).flatMap((r) => {
    const often = `On ${r.chance} of 100 trips, `;
    const costs = `You choose what it does, and that costs up to ${money(r.costsAtMost)}.`;
    switch (r.kind) {
      case 'unexpectedStorm': { const text = lateText(r); return text ? [{ text, isBad: r.chance >= 50 }] : []; }
      case 'shipEngine': return r.chance ? [{ text: `${often}the engine stops at sea. ${costs}`, isBad: false }] : [];
      case 'looseLoad': return r.chance ? [{ text: `${often}some containers come loose in the waves. ${costs}`, isBad: r.chance >= 20 }] : [];
      case 'illPerson': return r.chance ? [{ text: `${often}somebody on board gets ill. ${costs} Everybody gets well again.`, isBad: false }] : [];
      default: return [];
    }
  });
}

/** In the Gulf of Finland, in winter. Undefined without ice. */
export function iceText(ice: SeaQuote['ice']): string | undefined {
  if (!ice) return undefined;
  const thick = `There are ${ice.cm} cm of ice in the Gulf of Finland.`;
  return ice.isBehindBreaker ? `${thick} That is too much for this ship alone, so it waits${ice.waitMs >= 60_000 ? ` about ${duration(ice.waitMs)}` : ''} for the icebreaker and follows it.` : `${thick} It breaks its own way, and is a little slower there.`;
}

/** The weather in the water where it is now, for the ride and the page of a trip. */
export function weatherAt({ today, next, waters, sheltered }: SeaLine, meters: number, now: number, isSheltered: boolean): SeaDay['waters'][number] | undefined {
  const day = [today, ...next].findLast((d) => d.startsAt <= now) ?? today;
  const stretches = isSheltered ? sheltered.waters : waters;
  const id = (stretches.find((w) => w.from <= meters && meters < w.to) ?? stretches.at(-1))?.id;
  const found = day.waters.find((w) => w.id === id);
  return found && (isSheltered ? { ...found, waves: found.waves / 2 } : found);
}
