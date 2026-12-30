import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { LevelTerms, Plot, Quote, Yard, YardCatalogue } from '../api';
import { type BuildingKind, buildingKinds, plotText, stepAt } from '../yard/plots';
import { newsOf, remember } from './useYardNews';
import { factsOf, growthOf, newsText, offersFor, paysBackText, plotLine, siteText, viewOf } from './words';
import { SecondTruckText } from './PlotPanel';
import { ServiceChoice } from './ServicePart';
import { YardCard } from './YardCard';

const terms = (price: number, does: Record<string, number> = {}): LevelTerms => ({ price, hours: 16, costs: 12_000, does });
const allows = (level: 1 | 2 | 3) => Object.fromEntries(buildingKinds.map((kind) => [kind, { level, count: kind === 'warehouse' ? 2 : 1 }])) as YardCatalogue['sizes']['small']['allows'];
const catalogue: YardCatalogue = {
  sizes: { small: { plots: 3, truckPlaces: 4, sites: 1, allows: allows(1), grow: { price: 6_000_000, hours: 48 } }, medium: { plots: 6, truckPlaces: 12, sites: 1, allows: allows(3), grow: { price: 18_000_000, hours: 96 } }, large: { plots: 10, truckPlaces: 30, sites: 2, allows: allows(3), grow: null } },
  buildings: Object.fromEntries(buildingKinds.map((kind) => [kind, [terms(1_000_000), terms(2_000_000), terms(3_000_000)]])) as Record<BuildingKind, LevelTerms[]>,
  billDays: 7, land: { price: 2_500_000, percentBack: 40, move: 500_000 },
};
const yard = (id: number, more: Partial<Yard> = {}): Yard => ({ id, city: 'prague', size: 'small', isHome: id === 1, site: null, movePrice: 0, back: null, growsSince: null, growsUntil: null, isAsleep: false, look: {}, owned: {}, plots: [free(1), free(2), free(3)], fuel: null, books: { earns: 0, costs: 0, nextAt: 0 }, ...more });
const free = (plot: number): Plot => ({ plot, kind: null, level: 0, site: null, back: null });
const built = (plot: number, kind: BuildingKind, level: 1 | 2 | 3 = 1): Plot => ({ plot, kind, level, site: null, back: [{ amount: 400_000, until: null }] });
const site = { level: 1 as const, startedAt: 0, endsAt: 900, back: [{ amount: 1_000_000, until: null }] };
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
    expect(why(free(1), [...plots, { plot: 4, kind: 'wash', level: 0, site, back: null }]).fuel).toBe('The workers are busy with another building.');
    expect(why(free(1), plots, 400_000).fuel).toBe('You need €6,000 more.');
    expect(why(built(2, 'office'), plots, 9_000_000, 'small').office).toBe('This needs a larger yard.');
  });
});

it('goes through three equal steps, and tells them apart for a building that works on', () => {
  expect([0, 299, 301, 599, 601, 5000].map((now) => stepAt(site, now))).toEqual([1, 1, 2, 2, 3, 3]);
  const plot: Plot = { plot: 1, kind: 'fuel', level: 0, site, back: null };
  expect(viewOf(plot, 400)).toEqual({ kind: 'fuel', level: 0, site: { level: 1, step: 2 } });
  expect(siteText(plot, 0)).not.toBe(siteText({ ...plot, level: 1 }, 0));
});

it('leaves out what the server does not say', () => {
  expect(factsOf('warehouse', 1, terms(1), 7)).toEqual([]);
  expect(factsOf('warehouse', 2, terms(1, { loads: 2, earns: 56_000 }), 7)).toEqual(['2 more loads that only you see', 'Brings about €560 every 7 game days']);
  expect(factsOf('office', 1, terms(1), 7)).toEqual([]);
});

it('says in words what is on a plot', () => {
  expect(plotLine(free(1)).title).toBe('Free');
  expect(plotLine({ ...built(1, 'wash'), site: { ...site, level: 2 } }).state).toBe('Level 1, level 2 is being built');
  expect(plotText(1, { kind: 'workshop', level: 0, site: { level: 1, step: 1 } })).toBe('Plot 2, Workshop, building site');
});

it('lists every plot as a link, also without the picture', () => {
  const html = renderToStaticMarkup(<YardCard now={450} count={1} trucks={2} balance={0} yard={yard(1, { plots: [built(1, 'office'), { plot: 2, kind: 'wash', level: 0, site, back: null }, free(3)] })} />);
  expect(html.match(/href="\/\?plot=\d"/g)).toEqual(['href="/?plot=1"', 'href="/?plot=2"', 'href="/?plot=3"']);
  expect(html).toContain('scaleX(0.5000)');
});

it('talks about building only when there is money for it, and nothing stands there yet', () => {
  const text = (balance: number, more?: Partial<Yard>) => renderToStaticMarkup(<YardCard now={0} count={1} trucks={2} balance={balance} yard={yard(1, more)} />);
  expect(text(1_499_999)).not.toContain('first building');
  expect(text(1_500_000)).toContain('first building');
  expect(text(9_000_000, { plots: [built(1, 'wash'), free(2), free(3)] })).not.toContain('first building');
});

it('tells a player with one truck to get a second one before a building', () => {
  const card = (trucks: number, balance: number) => renderToStaticMarkup(<YardCard now={0} count={1} trucks={trucks} balance={balance} yard={yard(1)} />);
  expect(card(1, 9_000_000)).toContain('A second truck brings more, so get that one first.');
  expect(card(1, 9_000_000)).not.toContain('enough money for a first building');
  expect(card(2, 9_000_000)).not.toContain('second truck');
  const text = (price: number | null, balance: number, brings: number | null = null) => renderToStaticMarkup(<SecondTruckText price={price} brings={brings} billDays={7} balance={balance} />);
  expect(text(1_160_000, 1_000_000)).toContain('You can lease one with €11,600, so you need €1,600 more.');
  expect(text(1_160_000, 1_200_000)).toContain('You can lease one with €11,600.');
  expect(text(null, 0)).not.toContain('€');
  expect(text(1_160_000, 0, 379_400)).toContain('It brings you about €3,794 every 7 game days, which is much more than a building.');
});

describe('news', () => {
  const [before, after] = [yard(1), yard(1, { plots: [built(1, 'wash'), free(2), free(3)] })];

  it('come once, and not for a yard that nobody knew', () => {
    expect(newsOf([after], {})).toEqual([]);
    const seen = remember([before], {}, []);
    const news = newsOf([after], seen);
    expect(news.map(newsText)).toEqual(['The truck wash is ready']);
    // They stay until somebody has looked.
    expect(newsOf([after], remember([after], seen, []))).toEqual(news);
    expect(newsOf([after], remember([after], seen, [1]))).toEqual([]);
  });

  it('come again for a building that was torn down and built again, and for a larger yard', () => {
    const torn = remember([before], remember([after], {}, []), []);
    expect(newsOf([after], torn)).toHaveLength(1);
    expect(newsOf([yard(1, { size: 'medium' })], torn).map((n) => n.what)).toEqual(['land']);
  });
});

it('shows the new land in three steps', () => {
  const at = (now: number) => growthOf({ growsSince: 0, growsUntil: 900 }, now);
  expect([at(0), at(400), at(899), at(900)]).toEqual([1, 2, 3, null]);
  expect(growthOf(yard(1), 0)).toBeNull();
  expect([paysBackText(4, 4), paysBackText(28, 4), paysBackText(140, 4)]).toEqual(['about a day', 'about 7 days', 'about 5 weeks']);
});

describe('a service in the plan of a trip', () => {
  const nothing = () => {};
  const line = (service: Quote['service'], more: Partial<Parameters<typeof ServiceChoice>[0]> = {}) => renderToStaticMarkup(
    <ServiceChoice quote={{ service }} truck={{ name: 'Božena', service: { isOn: true, kmLeft: 0 } }} speed={4} isIn={service?.isIn ?? false} isChosen={false} isBusy={false} onChoose={nothing} {...more} />);

  it('is there only when one is due', () => {
    expect([line(null), line(undefined)]).toEqual(['', '']);
    expect(line({ minutes: 60, isIn: true })).toMatch(/aria-checked="true".*Service in your workshop, 60 min.*That is 15 min for you/);
  });

  it('says why it is left out', () => {
    const out = { minutes: 60, isIn: false };
    expect(line(out)).toContain('Left out, because the load would be late with it.');
    expect(line(out, { isChosen: true })).toContain('Not on this trip.');
    expect(line(out, { truck: { name: 'Božena', service: { isOn: false, kmLeft: 0 } } })).toContain('Switched off for Božena.');
  });
});
