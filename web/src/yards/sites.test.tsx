import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { City, Site, Yard, YardOnMap } from '../api';
import { Cities } from '../cities';
import { SiteChoice } from './SitePanel';
import { type Wish, obstacleOf, sorted, wayOf } from './sites';
import { VisitPanel } from './VisitPanel';
import { YardCard } from './YardCard';
import { YardSign } from './YardSign';

const site = (id: string, name: string, motorwayMinutes: number): Site => ({ id, name, lon: 10, lat: 54, motorwayMinutes });
const [quay, mill, park] = [site('kiel-1', 'Quay Road', 9), site('kiel-2', 'Mill Lane', 2), site('kiel-3', 'Park Street', 2)];
const yard = (more: Partial<Yard> = {}): Yard => ({ id: 1, city: 'prague', size: 'small', isHome: true, site: site('prague-1', 'Old Road', 4), movePrice: 0, back: null, growsSince: null, growsUntil: null, isAsleep: false, look: {}, owned: {}, plots: [], fuel: null, books: { earns: 0, costs: 0, nextAt: 0 }, ...more });
const cities = new Map(['kiel', 'prague'].map((id) => [id, { id, name: id === 'kiel' ? 'Kiel' : 'Prague' } as City]));
const kiel: Wish = { city: 'kiel', yard: null };

describe('a place for a yard', () => {
  it('is in a list with those near a motorway first', () => {
    expect(sorted([quay, park, mill]).map((s) => s.id)).toEqual(['kiel-2', 'kiel-3', 'kiel-1']);
    expect([wayOf(quay), wayOf({ motorwayMinutes: 0 })]).toEqual(['9 min to the motorway', '1 min to the motorway']);
  });

  it('can be taken by somebody else, or be the last one', () => {
    expect(obstacleOf(kiel, [quay, mill], undefined, [yard()])).toBeNull();
    expect(obstacleOf(kiel, [quay, mill], quay.id, [yard()])).toBeNull();
    expect(obstacleOf(kiel, [mill], quay.id, [yard()])).toBe('taken');
    expect(obstacleOf(kiel, [], undefined, [yard()])).toBe('full');
    expect(obstacleOf(kiel, [], quay.id, [yard()])).toBe('full');
  });

  it('is not lost to somebody else when the own yard stands there now', () => {
    const bought = yard({ id: 2, city: 'kiel', isHome: false, site: quay });
    expect(obstacleOf(kiel, [mill], quay.id, [yard(), bought])).toBe('has');
    expect(obstacleOf(kiel, [mill], undefined, [yard(), bought])).toBe('has');
    expect(obstacleOf({ city: 'kiel', yard: bought }, [mill], quay.id, [bought])).toBe('has');
    expect(obstacleOf({ city: 'kiel', yard: bought }, [mill], undefined, [bought])).toBeNull();
  });
});

describe('the choice', () => {
  const html = (sites: Site[] | null, chosen?: string, wish = kiel, error: Error | null = null) => renderToStaticMarkup(
    <Cities value={cities}><SiteChoice {...{ wish, sites, error, chosen }} onReload={() => {}} onChoose={() => {}} yards={[yard()]} balance={0} onDone={() => {}} /></Cities>);

  it('names every place with its way to the motorway', () => {
    const list = html([quay, mill]);
    expect(list).toContain('2 free places');
    expect(list).toContain('Quay Road</span><span class="when">9 min');
    expect(list).toContain('You have not chosen a place yet.');
    expect(html([quay, mill], mill.id)).toContain('<b>Mill Lane</b><span>2 min to the motorway</span>');
  });

  it('says clearly why something does not work', () => {
    expect(html([mill], 'kiel-1')).toContain('Somebody else has this place by now.</b> Choose another one.');
    expect(html([])).toContain('There is no land left in Kiel.');
    expect(html(null)).toContain('Looking for free places');
    expect(html(null, undefined, kiel, new Error('No connection.'))).toContain('No connection.');
  });
});

it('shows on the panels of a yard where it stands, and leads to the map', () => {
  const own = renderToStaticMarkup(<YardCard now={0} count={1} trucks={2} balance={0} yard={yard()} />);
  expect(own).toContain('Old Road, 4 min to the motorway');
  expect(own).toContain('href="/map?yard=1"');
  expect(renderToStaticMarkup(<YardCard now={0} count={1} trucks={2} balance={0} yard={yard({ site: null })} />)).not.toContain('/map');
  const other = { id: 30, city: 'kiel', size: 'small' as const, isHome: true, site: quay, look: {}, plots: [], growth: null };
  expect(renderToStaticMarkup(<VisitPanel name="Kiel Express" yards={[other]} yard={other} vehicles={[]} onYard={() => {}} />)).toContain('href="/map?yard=30"');
});

it('has one hall more for each size, and a crane while something is built', () => {
  const sign = (size: YardOnMap['size'], isBuilding = false) => renderToStaticMarkup(<YardSign size={size} colours={['#5fa23f', '#f3e6c3']} isBuilding={isBuilding} />);
  expect((['small', 'medium', 'large'] as const).map((s) => sign(s).match(/class="gate"/g)!.length)).toEqual([1, 2, 3]);
  expect(sign('small')).not.toContain('crane');
  expect(sign('small', true)).toContain('crane');
  expect(sign('small')).toContain('#5fa23f');
});
