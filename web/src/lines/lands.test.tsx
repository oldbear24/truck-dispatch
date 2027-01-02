import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { formatAddress, parseAddress } from '../address';
import type { LevelTerms } from '../api';
import { lineName, whatText } from '../panels/Bank';
import { BooksPart } from '../yards/Books';
import { newsOf, remember } from '../yards/useYardNews';
import { newsText, offersFor, siteText } from '../yards/words';
import { landSlots } from '../yard/decor/landSpots';
import { carrierSize, landOrder, landPlans, landYards, sitesOf, standsFor } from '../yard/landPlan';
import type { Line } from './api';
import { spotText } from './LandView';
import { CraneNote } from './CraneNote';
import type { Land, LandPlace } from './landApi';
import { LandCard } from './LandCard';
import { everyLand, landsOnMap } from './landMap';
import { freeStops, NewLineLand } from './LandPart';
import { InWorks, Saved } from './LandPlot';
import { craneText, grownOf, landBuilding, landFacts, landGround, officeText, ownLands, spotName, worksAt } from './landWords';

const place = (name: string, kind: string | null = null, more: Partial<LandPlace> = {}): LandPlace => ({ place: name, kind, level: kind ? 1 : 0, site: null, back: kind ? [{ amount: 100, until: null }] : null, ...more });
const land = (more: Partial<Land> = {}): Land => ({ id: 3, stop: 'a', size: 'small', growsSince: null, growsUntil: null, isAsleep: false, look: {}, owned: {}, tank: null, books: { earns: 90_000, costs: 24_000, nextAt: 0 }, back: [{ amount: 1_600_000, until: null }], places: [place('crane'), place('works'), place('1'), place('2'), place('3')], ...more });
const line = (more: Partial<Line> = {}) => ({ id: 'rail', kind: 'train', energy: { unit: 'kWh' }, stops: [{ id: 'a', name: 'East terminal', city: 'prague' }, { id: 'b', name: 'West terminal', city: 'hamburg' }], carriers: [{ id: 1, number: 1, stop: 'a' }], orders: [], lands: [], ...more }) as unknown as Line;
const terms = (does: Record<string, number>): LevelTerms => ({ price: 3_200_000, hours: 16, costs: 24_000, does });
const ownOf = (l: Land, more: Partial<Line> = {}) => ownLands([line({ lands: [l], ...more })])[0]!;

describe('the land of a line', () => {
  it('has an address beside the yards', () => {
    for (const url of ['/?stop=prague-airport', '/?stop=prague-airport&spot=crane', '/?stop=prague-airport&spot=2', '/?stop=prague-airport&decor', '/?decor=tree-1&stop=prague-airport']) {
      const at = parseAddress(url);
      expect(at).toMatchObject({ panel: 'home', stop: 'prague-airport' });
      expect(parseAddress(formatAddress(at))).toEqual(at);
    }
    // A visit to another company is never the own land.
    expect(parseAddress('/?visit=3&stop=prague-airport')).toEqual({ panel: 'home', visit: 3 });
  });

  it('calls its buildings as their line does', () => {
    expect(['train', 'plane', 'boat'].map((k) => landBuilding(k as Line['kind'], 'works'))).toEqual(['Locomotive works', 'Hangar', 'Slipway']);
    expect([landBuilding('train', 'new'), spotName('boat', 'crane'), spotName('boat', '2')]).toEqual(['Building', 'Place for the quay crane', 'Plot 2']);
  });

  it('says what a level does with the numbers of the server, and leaves out the rest', () => {
    expect(landFacts(line(), 'crane', terms({ percentLess: 25, earns: 90_000 }), 7)).toEqual(['Loading and unloading take 25% less time', 'A track only for you, so no wait for a free one', 'Brings about €900 every 7 game days, from others who use it']);
    expect(landFacts(line(), 'works', terms({ partsPercentOff: 35, percentLess: 70, carriers: 2, saves: 99_000 }), 7)).toEqual(['New parts cost 35% less here', 'The work takes 70% less time', 'Room for 2 trains at once', 'Saves you about €990 every 7 game days']);
    expect(landFacts(line(), 'store', terms({ loads: 2, percentMore: 3, isCooled: 1 }), 7)).toEqual(['2 more orders that only you see', 'They pay 3% more than usual', 'Also for cooled goods']);
    expect(landFacts(line(), 'tank', terms({ size: 2_000, percentOff: 4 }), 7)).toEqual(['Room for 2,000 kWh', 'Current for 4% less than the average price of the day']);
    expect(landFacts(line({ kind: 'plane', energy: { unit: 'kg' } as Line['energy'] }), 'tank', terms({ percentOff: 4 }), 7)).toEqual(['Fuel for 4% less than on that day at the airport']);
    // An estimate from the last days of the company: with it, and as long as there is nothing but rent
    expect(landFacts(line(), 'office', terms({ trucksPercentOff: 1, earns: 6000, saves: 4100 }), 7)).toEqual(['Hired trucks cost 1% less here', 'Saves you about €41 every 7 game days', 'Brings about €60 every 7 game days']);
    expect(landFacts(line(), 'office', terms({ trucksPercentOff: 1, earns: 6000 }), 7).at(-1)).toBe('This is only rent from others. From your own trains, there is nothing yet');
    expect(landFacts(line(), 'store', terms({ loads: 1, earns: 12_000, saves: 40_000 }), 7)).toEqual(['1 more order that only you see', 'Its orders bring you about €400 more every 7 game days', 'Brings about €120 every 7 game days']);
    // Nothing is quicker at the crane of a boat, so nobody says so.
    const boat = line({ kind: 'boat' });
    expect(landFacts(boat, 'crane', terms({ earns: 34_000 }), 7)).toEqual(['A berth only for you, so no wait for a free one', 'Brings about €340 every 7 game days, from others who use it']);
    expect(landGround(boat, land()).purpose('crane')).toBe('Your boats have a berth of their own here. So they never wait for a free one. While they are away, others use the crane and pay for it.');
    expect(landGround(line(), land()).purpose('crane')).toContain('a track of their own here, and load and unload quicker.');
    expect(landFacts(line({ vehicle: 'van' }), 'office', terms({ trucksPercentOff: 2 }), 7)).toEqual(['Hired vans cost 2% less here']);
    expect([landFacts(line(), 'office', terms({}), 7), landFacts(line(), 'new', terms({ earns: 100 }), 7)]).toEqual([[], ['Brings about €1 every 7 game days']]);
  });

  it('offers only a crane and works at the front, and everything else on the plots', () => {
    const ground = landGround(line(), land());
    const all = { sizes: { small: { sites: 1, allows: Object.fromEntries(['crane', 'works', 'store', 'tank', 'office'].map((k) => [k, { level: 1 as const, count: 1 }])) } }, buildings: Object.fromEntries(['crane', 'works', 'store', 'tank'].map((k) => [k, [terms({}), terms({})]])) };
    const kinds = (i: number) => offersFor(ground.plots[i]!, ground.plots, 'small', { ...all, sizes: { ...all.sizes, medium: all.sizes.small, large: all.sizes.small } }, 9_000_000, ground.kinds(ground.plots[i]!), ground).map((o) => o.kind);
    // The server has no office yet, so nobody can choose it.
    expect([kinds(0), kinds(1), kinds(2)]).toEqual([['crane'], ['works'], ['store', 'tank']]);
    const built = { plot: 'crane', kind: 'crane', level: 1 as const, site: null, back: null };
    expect(offersFor(built, [built], 'small', { ...all, sizes: { ...all.sizes, medium: all.sizes.small, large: all.sizes.small } }, 9_000_000, ['crane'], ground)[0]).toMatchObject({ level: 2, why: 'This needs larger land.', needsLand: true });
  });

  it('is a card as that of a yard, with a link for each place', () => {
    const html = renderToStaticMarkup(<LandCard own={ownOf(land({ places: [place('crane', 'crane'), place('works'), place('1', 'store', { level: 0, site: { level: 1, startedAt: 0, endsAt: 600_000, back: [] } }), place('2')] }))} now={0} />);
    expect(html).toMatch(/Your land at East terminal.*Small land for your trains.*Gantry crane.*Level 1.*Place for the locomotive works.*Goods shed.*10 min.*Is being built.*Free/s);
    expect(html).toContain('href="/?stop=a&amp;line=rail&amp;spot=crane"');
  });

  it('shows who is in the works, and what the office has saved', () => {
    const inside = (c: object) => renderToStaticMarkup(<InWorks line={line({ carriers: [{ id: 1, number: 1, stop: 'a', name: 'Ingrida', ...c }] as Line['carriers'] })} stop="a" now={0} />);
    expect(inside({ inWorks: true, busyUntil: 600_000 })).toMatch(/Ingrida.*for 10 min more/s);
    const full = (room: number) => renderToStaticMarkup(<InWorks line={line({ carriers: [{ id: 1, number: 1, stop: 'a', inWorks: true }] as Line['carriers'] })} stop="a" room={room} now={0} />).includes('It is full.');
    expect([full(1), full(2)]).toEqual([true, false]);
    expect([inside({}), inside({ inWorks: true, stop: 'b' })].map((h) => h.includes('Nobody.'))).toEqual([true, true]);
    expect(renderToStaticMarkup(<Saved saved={{ amount: 41_200, days: 28 }} speed={4} van="truck" />)).toMatch(/€412<\/b> in the last 28 game days.*So much less have hired trucks cost you here/s);
    expect(renderToStaticMarkup(<Saved saved={{ amount: 600, days: 1 }} speed={4} van="truck" />)).toContain('€6</b> since yesterday in the game');
    expect(renderToStaticMarkup(<Saved saved={{ amount: 0, days: 2 }} speed={4} van="van" />)).toContain('It saves with each van that you hire here.');
    expect(officeText(line({ lands: [land({ places: [place('1', 'office', { does: { trucksPercentOff: 3 } })] })] }), 'a')).toBe('3% less, because of your office');
    expect([officeText(line(), 'a'), officeText(line({ lands: undefined }), 'a'), officeText(line({ lands: [land({ isAsleep: true, places: [place('1', 'office', { does: { trucksPercentOff: 3 } })] })] }), 'a')]).toEqual([undefined, undefined, undefined]);
  });

  it('can be bought where the company has a carrier and no land yet', () => {
    expect(freeStops([line({ lands: [land()] }), line({ carriers: [] }), line({ lands: undefined })]).map((f) => f.stop.id)).toEqual(['b']);
    expect(renderToStaticMarkup(<NewLineLand lines={[line({ lands: undefined })]} balance={0} />)).toBe('');
  });

  it('has no gate and nothing at a street', () => {
    expect(landSlots('small')).toEqual(['wall', 'sign', 'flags', 'lamps', 'large-1', 'small-1', 'tree-1', 'tree-2']);
    expect(landSlots('large').some((s) => s.startsWith('front'))).toBe(false);
  });
});

describe('the own crane on a trip', () => {
  const does = { percentLess: 25 };
  const at = line({ lands: [land({ places: [place('crane', 'crane', { does })] })] });
  it('is named where it counts, and only the server knows that', () => {
    expect(craneText(at, 'a', { from: true, to: false })).toBe('Your own gantry crane at East terminal, so no wait for a track there. Loading takes 25% less time.');
    expect(craneText(at, 'b', { from: false, to: true })).toBe('Your own gantry crane at East terminal, so no wait for a track there. Unloading takes 25% less time.');
    expect(craneText(at, 'a', { from: true, to: true })).toMatch(/^Your own gantry crane at East terminal and West terminal,/);
    expect([craneText(at, 'a', undefined), craneText(at, 'a', { from: false, to: false })]).toEqual([undefined, undefined]);
    expect(renderToStaticMarkup(<CraneNote line={at} from="a" own={undefined} />)).toBe('');
  });
  it('does nothing while the land sleeps or the first level is built', () => {
    expect(worksAt(at, 'a', 'crane')).not.toBeNull();
    expect([worksAt(at, 'b', 'crane'), worksAt(at, null, 'crane'), worksAt(line({ lands: [land({ isAsleep: true, places: [place('crane', 'crane')] })] }), 'a', 'crane'), worksAt(line({ lands: [land({ places: [place('crane', 'crane', { level: 0 })] })] }), 'a', 'crane')]).toEqual([null, null, null, null]);
  });
});

it('tells the news of a land as that of a yard', () => {
  const before = grownOf(ownOf(land()));
  const now = grownOf(ownOf(land({ size: 'medium', places: [place('crane', 'crane'), place('works', 'works')] })));
  const news = newsOf([now], remember([before], {}, []));
  expect(news.map(newsText)).toEqual(['Your land at East terminal is larger now', 'The gantry crane is ready', 'The locomotive works are ready']);
  expect(news[1]).toMatchObject({ yard: 'land-3', place: 'East terminal' });
});

it('is on one bill with the yards, and has names in the bank', () => {
  const html = renderToStaticMarkup(<BooksPart yards={[]} lands={[ownOf(land({ places: [place('crane', 'crane')] }))]} billDays={7} />);
  expect(html).toMatch(/Yard or land.*East terminal.*€900.*€240.*\+€660/s);
  const name = (kind: 'land' | 'building' | 'decoration', amount: number) => lineName({ kind, amount, land: 'East terminal' });
  expect([name('land', -1), name('land', 1), name('building', -1), name('building', 1), name('decoration', -1)]).toEqual(['Land for your trains, planes and boats', 'Money back for land', 'Building on your land', 'Money back for a building', 'Decoration of your land']);
  expect(lineName({ kind: 'land', amount: 1 })).toBe('Money back for a yard');
  expect([whatText({ kind: 'building', what: 'Crane, level 1', land: 'East terminal', line: 'rail' }), whatText({ kind: 'building', what: 'Energy store, level 2', land: 'Prague Airport', line: 'air' }), whatText({ kind: 'building', what: 'Workshop, level 2' }), whatText({ kind: 'land', what: 'Small land', land: 'East terminal', line: 'rail' })]).toEqual(['Gantry crane, level 1', 'Fuel farm, level 2', 'Workshop, level 2', 'Small land']);
  // The server also says for which line it is.
  expect(lineName({ kind: 'building', amount: -1, land: 'East terminal', line: 'rail' })).toBe('Building on your land');
});

describe('the picture of a land', () => {
  const spot = (place: string, kind: string | null = null, level: 0 | 1 | 2 | 3 = 0) => ({ place, kind, level, site: null });
  it('names each place once', () => {
    expect([spotText('train', spot('crane')), spotText('train', spot('crane', 'crane', 2)), spotText('boat', spot('2', 'store', 1)), spotText('boat', { ...spot('2', 'store'), site: { level: 1, step: 2 } })])
      .toEqual(['Place for the gantry crane, free', 'Gantry crane, level 2', 'Plot 2, Port warehouse, level 1', 'Plot 2, Port warehouse, building site']);
  });
  it('has a place for everything that the server sends, and nobody stands in somebody else', () => {
    for (const size of ['small', 'medium', 'large'] as const) {
      expect(landOrder(landPlans[size].plots.length)).toHaveLength(landYards[size].plots.length);
      for (const kind of ['train', 'plane', 'boat'] as const) {
        const stands = standsFor(kind, size, [{ isInside: true }, { isInside: false }, { isInside: false }, { isInside: false }]);
        expect(new Set(stands.map((s) => `${Math.round(s.x)} ${Math.round(s.z)}`)).size).toBe(4);
        const { x: half, z: wide } = carrierSize[kind];
        for (const [i, a] of stands.slice(1).entries()) for (const b of stands.slice(i + 2)) expect(Math.abs(a.x - b.x) >= half * 2 || Math.abs(a.z - b.z) >= wide * 2).toBe(true);
      }
    }
  });
  it('tells the workers only about the plots', () => {
    const empty = { kind: null, level: 0 as const, site: null };
    const views = sitesOf({ crane: { kind: 'crane', level: 1, site: null }, works: empty, plots: [{ kind: 'tank', level: 0, site: { level: 1, step: 1 } }, empty] });
    expect(views.map((v) => v.kind)).toEqual([null, null, 'fuel', null]);
  });
});

describe('the land on the 3D map', () => {
  const company = { name: 'Ours', main: '#112233', second: '#445566' };
  const way = { points: [[14, 50], [14.2, 50.1]], meters: 18_000 } as unknown as Partial<Line>;
  const other = { id: 9, stop: 'b', companyId: 5, name: 'Others', colours: ['#000000', '#ffffff'] as [string, string], size: 'small' as const, places: [{ place: 'crane', kind: 'crane', level: 2 as const, site: null }] };
  const ours = line({ ...way, lands: [land({ places: [place('crane'), place('works'), place('1', 'store', { level: 0, site: { level: 1, startedAt: 0, endsAt: 900, back: [] } })] })] });

  it('has the own land as it is now, and that of others from the server', () => {
    const at = (now: number) => everyLand([ours], [other, { ...other, id: 3, stop: 'a' }], company, now);
    expect(at(0).map((l) => [l.id, l.name])).toEqual([[3, 'Ours'], [9, 'Others']]);
    expect([at(0), at(700)].map((all) => all[0]!.places[2]!.site!.step)).toEqual([1, 3]);
  });
  it('is made again only when it looks different, and is left out at a stop without a line', () => {
    const on = (now: number) => landsOnMap([ours], everyLand([ours], [other, { ...other, id: 10, stop: 'nowhere' }], company, now));
    expect(on(0).map((l) => [l.id, l.kind, l.size])).toEqual([['3', 'train', 'small'], ['9', 'train', 'small']]);
    expect([on(0)[0]!.key === on(100)[0]!.key, on(0)[0]!.key === on(700)[0]!.key]).toEqual([true, false]);
    expect(on(0)[1]!.make()).toMatchObject({ company: { name: 'Others' }, places: { crane: { kind: 'crane', level: 2 }, works: { kind: null }, plots: [{ kind: null }, { kind: null }, { kind: null }] } });
  });
});

it('builds a crane without walls and a roof', () => {
  const site = { level: 1 as const, startedAt: 0, endsAt: 900, back: [] };
  expect([100, 400, 800].map((now) => siteText({ kind: 'crane', level: 0, site }, now))).toEqual(['The workers dig and lay the ground.', 'Its frame of steel grows.', 'It stands. Now it gets its motors and its paint.']);
  expect(siteText({ kind: 'works', level: 0, site }, 400)).toBe('The walls grow.');
});
