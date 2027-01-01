import type { LevelTerms, Plot, Yard } from '../api';
import { money, plural } from '../format';
import type { YardSize } from '../yard/plan';
import type { YardNews } from './useYardNews';
import { type BuildingKind, type BuildingLevel, buildingKinds, buildingNames, type PlotView, type SiteStep, stepAt } from '../yard/plots';

/** What each building is good for, in one sentence. */
export const purposes: Record<BuildingKind, string> = {
  workshop: 'Your trucks break down less often, and a service truck of your own helps on the road.',
  warehouse: 'Customers pay rent, and you get loads that nobody else sees.',
  office: 'You always see the loads of this city, also without a truck there.',
  fuel: 'You fill up at home for less than in the city, and sell fuel to others.',
  wash: 'Others pay for a wash, and your own trucks shine.',
  museum: 'Old friends that do not drive any more get a place of honour, and visitors pay to see them.',
};

/** What a level does, as short lines. A number that the server does not send is left out. */
export function factsOf(kind: BuildingKind, level: BuildingLevel, { does }: LevelTerms, billDays: number): string[] {
  const lines: Record<BuildingKind, (string | undefined | 0)[]> = {
    workshop: [does.fewerBreakdowns && `${does.fewerBreakdowns}% fewer breakdowns for trucks that get a service here. It takes ${does.minutes} min in the game`, does.serviceTrucks && plural(does.serviceTrucks, 'service truck')],
    warehouse: [does.loads && plural(does.loads, 'more load that only you see', 'more loads that only you see')],
    office: [level > 1 && 'A second dispatcher can work for you', does.cities && `You also see the loads of the ${does.cities} nearest cities`, does.perLoad && `A dispatcher costs ${money(does.perLoad)} for a load`].filter((l) => l !== false),
    fuel: [does.litres && `A tank of ${does.litres.toLocaleString('en-GB')} l, for ${does.percentOff}% less than in the city`],
    wash: ['Your vehicles shine after they leave from here'],
    museum: [does.stands && `Room for ${plural(does.stands, 'vehicle')}`],
  };
  return [...lines[kind], does.earns && `Brings about ${money(does.earns)} every ${billDays} game days`].filter((line): line is string => !!line);
}

export const sizeNames: Record<YardSize, string> = { small: 'Small yard', medium: 'Medium yard', large: 'Large yard' };

/** How far the new land of a yard is, or null when it does not grow. */
export const growthOf = ({ growsSince, growsUntil }: Pick<Yard, 'growsSince' | 'growsUntil'>, now: number): SiteStep | null =>
  (growsUntil !== null && growsUntil > now ? stepAt({ startedAt: growsSince ?? now, endsAt: growsUntil }, now) : null);

/** Such as "3 weeks". Nobody can know it better than that. */
export function paysBackText(gameDays: number, speed: number): string {
  const days = (gameDays * 24) / speed / 24;
  return days < 1.5 ? 'about a day' : days < 11 ? `about ${Math.round(days)} days` : `about ${plural(Math.round(days / 7), 'week')}`;
}

/** What the picture shows of a plot. */
export const viewOf = ({ kind, level, site }: Plot, now: number): PlotView => ({ kind, level, site: site && { level: site.level, step: stepAt(site, now) } });

const workFor: Record<SiteStep, string> = { 1: 'The workers dig and lay the ground.', 2: 'The walls grow.', 3: 'It stands. Now it gets its roof and its paint.' };
const changes: Record<SiteStep, string> = { 1: 'The scaffold is up. The old building works on.', 2: 'The new frame grows around the old building, which works on.', 3: 'It stands. Now it gets its roof and its paint.' };
/** A crane has neither walls nor a roof. */
const workForCrane: Record<SiteStep, string> = { 1: workFor[1], 2: 'Its frame of steel grows.', 3: 'It stands. Now it gets its motors and its paint.' };
export const siteText = (plot: Pick<Plot, 'level' | 'site'> & { kind?: string | null }, now: number): string => (plot.level ? changes : plot.kind === 'crane' ? workForCrane : workFor)[stepAt(plot.site!, now)];

export interface Offer<K extends string = BuildingKind> { kind: K; level: BuildingLevel; terms: LevelTerms; /** Why it cannot be built now. */ why: string | null; /** Only a larger yard helps, whatever the player has. */ needsLand: boolean }
/** What counts of a plot here, in a yard or anywhere else. */
type Spot<K extends string> = Pick<Plot, 'level' | 'site'> & { kind: K | null };
interface Terms<K extends string> { sizes: Record<YardSize, { sites: number; allows: Record<K, { level: BuildingLevel; count: number }> }>; buildings: Record<K, LevelTerms[]> }

/** What can be built on a plot next. A free plot offers one of each kind, and a building its next level. */
export function offersFor<K extends string = BuildingKind>(plot: Spot<K>, plots: readonly Spot<K>[], size: YardSize, { sizes, buildings }: Terms<K>, balance: number | null, kinds: readonly K[] = buildingKinds as readonly string[] as readonly K[], { larger, here } = { larger: 'a larger yard', here: 'into this yard' }): Offer<K>[] {
  const { sites, allows } = sizes[size];
  const isBusy = plots.filter((p) => p.site).length >= sites;
  return kinds.flatMap((kind): Offer<K>[] => {
    if (plot.site || (plot.kind && plot.kind !== kind)) return [];
    const level = (plot.level + 1) as BuildingLevel;
    // An older server does not know every kind.
    const terms = buildings[kind]?.[level - 1];
    if (!terms) return [];
    const { level: most, count } = allows[kind];
    const has = plots.filter((p) => p.kind === kind).length;
    const missing = terms.price - (balance ?? 0);
    const why = level > most ? `This needs ${larger}.`
      : !plot.kind && has >= count ? (count === 1 ? 'You have one here already.' : `Only ${count} fit ${here}.`)
      : isBusy ? 'The workers are busy with another building.'
      : missing > 0 ? `You need ${money(missing)} more.` : null;
    return [{ kind, level, terms, why, needsLand: level > most }];
  });
}

/** Such as "Workshop, level 2" for the list, with what happens there. */
export function plotLine({ kind, level, site }: Spot<string>, nameOf = (k: string) => buildingNames[k as BuildingKind]): { title: string; state: string } {
  if (!kind) return { title: 'Free', state: 'Choose a building' };
  const name = nameOf(kind);
  return { title: name, state: site ? (level ? `Level ${level}, level ${site.level} is being built` : 'Is being built') : `Level ${level}` };
}

/** Such as "The workshop is ready". */
export const newsText = (n: YardNews): string => (n.what === 'land' ? (n.place ? `Your land at ${n.place} is larger now` : `Your yard is larger now: ${sizeNames[n.size].toLowerCase()}`) : `The ${n.name.toLowerCase()} ${n.name.endsWith('works') ? 'are' : 'is'} ready${n.level > 1 ? `, level ${n.level}` : ''}`);
