import type { LevelTerms, Plot, YardCatalogue } from '../api';
import { money, plural } from '../format';
import type { YardSize } from '../yard/plan';
import { type BuildingKind, type BuildingLevel, buildingKinds, buildingNames, type PlotView, type SiteStep, stepAt } from '../yard/plots';

/** What each building is good for, in one sentence. */
export const purposes: Record<BuildingKind, string> = {
  workshop: 'Your trucks break down less often, and a service truck of your own helps on the road.',
  warehouse: 'Customers pay rent, and you get loads that nobody else sees.',
  office: 'You always see the loads of this city, also without a truck there.',
  fuel: 'You fill up at home for less than in the city, and sell fuel to others.',
  wash: 'Others pay for a wash, and your own trucks shine.',
};

/** What a level does, as short lines. A number that the server does not send is left out. */
export function factsOf(kind: BuildingKind, level: BuildingLevel, { does }: LevelTerms, billDays: number): string[] {
  const lines: Record<BuildingKind, (string | undefined | 0)[]> = {
    workshop: [does.fewerBreakdowns && `${does.fewerBreakdowns}% fewer breakdowns after a service of ${does.minutes} min`, does.serviceTrucks && plural(does.serviceTrucks, 'service truck')],
    warehouse: [does.loads && plural(does.loads, 'load of your own', 'loads of your own')],
    office: [level > 1 && 'A second dispatcher can work for you', does.cities && `You also see the loads of the ${does.cities} nearest cities`, does.perLoad && `A dispatcher costs ${money(does.perLoad)} for a load`].filter((l) => l !== false),
    fuel: [does.litres && `A tank of ${does.litres.toLocaleString('en-GB')} l, for ${does.percentOff}% less than in the city`],
    wash: ['Your vehicles shine after they leave from here'],
  };
  return [...lines[kind], does.earns && `Brings about ${money(does.earns)} every ${billDays} game days`].filter((line): line is string => !!line);
}

/** What the picture shows of a plot. */
export const viewOf = ({ kind, level, site }: Plot, now: number): PlotView => ({ kind, level, site: site && { level: site.level, step: stepAt(site, now) } });

const workFor: Record<SiteStep, string> = { 1: 'The workers dig and lay the ground.', 2: 'The walls grow.', 3: 'It stands. Now it gets its roof and its paint.' };
const changes: Record<SiteStep, string> = { 1: 'The scaffold is up. The old building works on.', 2: 'The new frame grows around the old building, which works on.', 3: 'It stands. Now it gets its roof and its paint.' };
export const siteText = (plot: Plot, now: number): string => (plot.level ? changes : workFor)[stepAt(plot.site!, now)];

export interface Offer { kind: BuildingKind; level: BuildingLevel; terms: LevelTerms; /** Why it cannot be built now. */ why: string | null }

/** What can be built on a plot next. A free plot offers one of each kind, and a building its next level. */
export function offersFor(plot: Plot, plots: readonly Plot[], size: YardSize, { sizes, buildings }: YardCatalogue, balance: number | null): Offer[] {
  const { sites, allows } = sizes[size];
  const isBusy = plots.filter((p) => p.site).length >= sites;
  return buildingKinds.flatMap((kind): Offer[] => {
    if (plot.site || (plot.kind && plot.kind !== kind)) return [];
    const level = (plot.level + 1) as BuildingLevel;
    const terms = buildings[kind][level - 1];
    if (!terms) return [];
    const { level: most, count } = allows[kind];
    const has = plots.filter((p) => p.kind === kind).length;
    const missing = terms.price - (balance ?? 0);
    const why = level > most ? 'This needs a larger yard.'
      : !plot.kind && has >= count ? (count === 1 ? 'You have one here already.' : `Only ${count} fit into this yard.`)
      : isBusy ? 'The workers are busy with another building.'
      : missing > 0 ? `You need ${money(missing)} more.` : null;
    return [{ kind, level, terms, why }];
  });
}

/** Such as "Workshop, level 2" for the list, with what happens there. */
export function plotLine({ kind, level, site }: Plot): { title: string; state: string } {
  if (!kind) return { title: 'Free', state: 'Choose a building' };
  const name = buildingNames[kind];
  return { title: name, state: site ? (level ? `Level ${level}, level ${site.level} is being built` : 'Is being built') : `Level ${level}` };
}
