import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { LevelTerms, Plot, YardCatalogue } from '../api';
import { type BuildingKind, buildingKinds, plotText, stepAt } from '../yard/plots';
import { factsOf, offersFor, plotLine, siteText, viewOf } from './words';
import { YardCard } from './YardCard';

const terms = (price: number, does: Record<string, number> = {}): LevelTerms => ({ price, hours: 16, costs: 12_000, does });
const allows = (level: 1 | 2 | 3) => Object.fromEntries(buildingKinds.map((kind) => [kind, { level, count: kind === 'warehouse' ? 2 : 1 }])) as YardCatalogue['sizes']['small']['allows'];
const catalogue: YardCatalogue = {
  sizes: { small: { plots: 3, truckPlaces: 4, sites: 1, allows: allows(1) }, medium: { plots: 6, truckPlaces: 12, sites: 1, allows: allows(3) }, large: { plots: 10, truckPlaces: 30, sites: 2, allows: allows(3) } },
  buildings: Object.fromEntries(buildingKinds.map((kind) => [kind, [terms(1_000_000), terms(2_000_000), terms(3_000_000)]])) as Record<BuildingKind, LevelTerms[]>,
  billDays: 7, stop: { freeMinutes: 10, percentLater: 50 },
};
const free = (plot: number): Plot => ({ plot, kind: null, level: 0, site: null });
const built = (plot: number, kind: BuildingKind, level: 1 | 2 | 3 = 1): Plot => ({ plot, kind, level, site: null });
const site = { level: 1 as const, startedAt: 0, endsAt: 900 };
const why = (plot: Plot, plots: Plot[], balance = 9_000_000, size: 'small' | 'medium' = 'medium') => Object.fromEntries(offersFor(plot, plots, size, catalogue, balance).map((o) => [o.kind, o.why]));

describe('what can be built', () => {
  it('is one of each kind on a free plot, and the next level of a building', () => {
    expect(offersFor(free(1), [free(1)], 'medium', catalogue, 0).map((o) => [o.kind, o.level])).toEqual(buildingKinds.map((kind) => [kind, 1]));
    expect(offersFor(built(1, 'office', 2), [built(1, 'office', 2)], 'medium', catalogue, 0).map((o) => [o.kind, o.level])).toEqual([['office', 3]]);
    expect(offersFor(built(1, 'office', 3), [built(1, 'office', 3)], 'medium', catalogue, 0)).toEqual([]);
  });

  it('says why not', () => {
    const plots = [free(1), built(2, 'office'), built(3, 'warehouse')];
    expect(why(free(1), plots)).toMatchObject({ office: 'You have one here already.', warehouse: null, wash: null });
    expect(why(free(1), [...plots, built(4, 'warehouse')]).warehouse).toBe('Only 2 fit into this yard.');
    expect(why(free(1), [...plots, { plot: 4, kind: 'wash', level: 0, site }]).fuel).toBe('The workers are busy with another building.');
    expect(why(free(1), plots, 400_000).fuel).toBe('You need €6,000 more.');
    expect(why(built(2, 'office'), plots, 9_000_000, 'small').office).toBe('This needs a larger yard.');
  });
});

it('goes through three equal steps, and tells them apart for a building that works on', () => {
  expect([0, 299, 301, 599, 601, 5000].map((now) => stepAt(site, now))).toEqual([1, 1, 2, 2, 3, 3]);
  const plot: Plot = { plot: 1, kind: 'fuel', level: 0, site };
  expect(viewOf(plot, 400)).toEqual({ kind: 'fuel', level: 0, site: { level: 1, step: 2 } });
  expect(siteText(plot, 0)).not.toBe(siteText({ ...plot, level: 1 }, 0));
});

it('leaves out what the server does not say', () => {
  expect(factsOf('warehouse', 1, terms(1), 7)).toEqual([]);
  expect(factsOf('warehouse', 2, terms(1, { loads: 2, earns: 56_000 }), 7)).toEqual(['2 loads of your own', 'Brings about €560 every 7 game days']);
  expect(factsOf('office', 1, terms(1), 7)).toEqual([]);
});

it('says in words what is on a plot', () => {
  expect(plotLine(free(1)).title).toBe('Free');
  expect(plotLine({ ...built(1, 'wash'), site: { ...site, level: 2 } }).state).toBe('Level 1, level 2 is being built');
  expect(plotText(1, { kind: 'workshop', level: 0, site: { level: 1, step: 1 } })).toBe('Plot 2, Workshop, building site');
});

it('lists every plot as a link, also without the picture', () => {
  const html = renderToStaticMarkup(<YardCard now={450} yard={{ id: 1, city: 'prague', size: 'small', isHome: true, growsUntil: null, isAsleep: false, plots: [built(1, 'office'), { plot: 2, kind: 'wash', level: 0, site }, free(3)] }} />);
  expect(html.match(/href="\/\?plot=\d"/g)).toEqual(['href="/?plot=1"', 'href="/?plot=2"', 'href="/?plot=3"']);
  expect(html).toContain('scaleX(0.5000)');
});
