import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { formatAddress, parseAddress } from '../address';
import type { Life, Truck } from '../api';
import { Badge } from './Badge';
import { vehicleOf } from '../shop/vehicle';
import { feastOf, newBadges } from './BadgeCard';
import { Pages } from './Diary';
import { Flag } from './Flag';
import { bestText, farText, troubleText } from './words';

const life: Life = {
  id: 1, number: 1, type: 'truck', model: 'bozena', name: 'Božena', look: { parts: {}, paint: {}, sign: '' }, plate: { country: 'CZ', text: 'BOZENA7' }, since: 0, goneAt: null, soldFor: null, meters: 61_000_000, isInherited: true,
  trips: 90, income: 4_000_000, profit: 1_200_000, first: { id: 4, from: 'prague', to: 'usti', cargo: 'boxes', meters: 88_000, arrivedAt: 1 }, longest: { id: 9, from: 'kiel', to: 'graz', cargo: null, meters: 1_100_000, arrivedAt: 2 },
  bestMonth: { day: 140, profit: 420_000, trips: 31 }, countries: [{ where: 'CZ', trips: 80, firstAt: 1 }, { where: 'DE', trips: 40, firstAt: 2 }], cities: [{ where: 'prague', trips: 50, firstAt: 1 }],
  breakdowns: 2, workshopMs: 5 * 3_600_000, badges: [{ km: 10_000, at: 5 }, { km: 50_000, at: 6 }], nextBadge: { km: 100_000, kmLeft: 39_000 }, showsFlags: false,
};
const page = (more: Partial<Life> = {}, isHere = true) => renderToStaticMarkup(<Pages life={{ ...life, ...more }} isHere={isHere} />);

describe('the diary of a vehicle', () => {
  it('tells its life, with links to the trips', () => {
    const html = page();
    expect(html).toContain('61,000 km');
    expect(html).toContain('Once around the world.');
    expect(html).toContain('href="/trips/4"');
    expect(html).toMatch(/Badge for 50,000 km".*Badge for 100,000 km, not reached yet.*39,000 km left/);
    expect(html).toContain('role="switch"');
  });

  it('stays after a sale, but then nobody can change anything', () => {
    const html = page({ goneAt: 5, soldFor: 900_000 }, false);
    expect(html).toContain('Sold for €9,000');
    expect(html).not.toContain('role="switch"');
    expect(page({ goneAt: 5 }, false)).toContain('It went back to the dealer');
  });

  it('knows what a used vehicle had done before', () => {
    expect(page({ before: { meters: 412_000_000, years: 9 } })).toMatch(/Before you, it had 412,000 km in 9 years\. Together, that is 473,000 km\./);
    expect(page({})).not.toContain('Before you');
  });

  it('is empty before the first trip, and has no last badge to reach at some point', () => {
    expect(page({ trips: 0, meters: 0, first: null, longest: null, bestMonth: null, countries: [], cities: [], badges: [] })).toContain('The first trip is the first line.');
    expect(page({ nextBadge: null })).not.toContain('not reached yet');
  });

  it('has words for its best time, its troubles and its distance', () => {
    expect(bestText(life.bestMonth!)).toBe('Summer of year 2, €4,200 with 31 trips');
    expect(troubleText(life)).toBe('Božena has broken down 2 times. It has spent 5 h of game time in the workshop.');
    expect(troubleText({ name: 'Flea', breakdowns: 0, workshopMs: 0 })).toBe('Flea has never broken down.');
    expect([1, 3000, 90_000, 400_000, 800_000].map((km) => farText(km * 1000))).toEqual([null, 'Like from Kiel to Athens.', '2 times around the world.', 'As far as the moon.', 'To the moon and back.']);
  });

  it('has an address of its own', () => {
    expect(parseAddress('/trucks/7/diary')).toEqual({ panel: 'trucks', truck: 7, isDiary: true });
    expect(formatAddress({ panel: 'trucks', truck: 7, isDiary: true })).toBe('/trucks/7/diary');
  });
});

describe('badges and flags', () => {
  it('have a feast for one day, and only until somebody has seen it', () => {
    const day = 24 * 3_600_000;
    const truck = (id: number, at: number | null) => ({ id, badge: at === null ? null : { km: 10_000, at } }) as unknown as Truck;
    const fleet = [truck(1, null), truck(2, 0), truck(3, day), truck(4, day)];
    expect(newBadges(fleet, ['4/10000'], day + 1).map((t) => t.id)).toEqual([3]);
  });

  it('exist for all distances and all countries of the server', () => {
    for (const km of [10_000, 50_000, 100_000, 250_000, 500_000, 1_000_000]) expect(renderToStaticMarkup(<Badge km={km} />)).toMatch(/is-(bronze|silver|gold)/);
    const flags = ['DE', 'AT', 'CZ', 'FI', 'HU', 'PL', 'SK'].map((country) => renderToStaticMarkup(<Flag country={country} />));
    expect(new Set(flags).size).toBe(7);
    for (const flag of flags) expect(flag).not.toContain('<text');
    expect(renderToStaticMarkup(<Flag country="XX" />)).toContain('XX');
  });
});

it('puts the flags on the vehicle, and leaves out what the page cannot draw', () => {
  const truck = { model: 'bozena', type: 'truck', look: life.look, name: 'Božena' } as const;
  expect(vehicleOf({ ...truck, flags: ['CZ', 'XX', 'DE'] }).flags).toEqual(['CZ', 'DE']);
  expect(vehicleOf({ ...truck, flags: [] })).not.toHaveProperty('flags');
  expect(feastOf({ badge: { km: 50_000, at: 0 } }, 1000)).toBe(50_000);
  expect([feastOf({ badge: { km: 50_000, at: 0 } }, 25 * 3_600_000), feastOf({ badge: null }, 0)]).toEqual([undefined, undefined]);
});
