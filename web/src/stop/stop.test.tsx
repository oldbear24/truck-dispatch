import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { type Freight, getOnward, keepDriving, type Segment, sendOnward, type Standing, stopTrip, type Trip, type Truck } from '../api';
import { canTake, fitOf } from '../fleet';
import { isGivenUp, metersAhead } from '../legs';
import type { Names } from '../names';
import { standsText, truckState } from '../text';
import { looksLaterText, marketText, stopsEarlyText } from './later';
import { Stopped } from './Stopped';
import { StopTrip } from './StopTrip';

const stop = { id: 'n1', kind: 'services', name: 'Rasthof Dresdner Tor', near: 'Nossen', fuel: true, lon: 13.4, lat: 51 } as const;
const load = { from: 'dresden', to: 'jena', fromPlace: 'a', toPlace: 'b', cargo: 'coal', tonnes: 22, reward: 40_000, dueAt: 5000 };
const truck = (more: Partial<Truck>) => ({ id: 1, name: 'Božena', type: 'truck', number: 1, cityId: null, placeId: null, trip: null, next: null, driver: { id: 1, name: 'Eva', readyAt: 0 }, own: {}, ...more }) as Truck;
const at = (more: Partial<Standing> = {}): Truck => truck({ at: { stop, since: 0, load: null, ...more } });
const names = { city: (id: string) => id, place: () => undefined } as Names;

describe('a vehicle that was stopped', () => {
  it('waits at its stop, with or without a load', () => {
    expect(truckState(at(), 10, names)).toBe('Waits at Rasthof Dresdner Tor');
    expect(truckState(at({ load }), 10, names)).toBe('Waits at Rasthof Dresdner Tor, with a load for jena');
    expect(standsText(at(), () => null)).toBe('Give it something to do');
  });

  it('can take a new order, or drive on and give the load up', () => {
    const page = (t: Truck) => renderToStaticMarkup(<Stopped truck={t} balance={0} speed={4} now={10} />);
    expect(page(at())).toMatch(/Choose a load.*Drive to a city/);
    expect(page(at({ load }))).toMatch(/Coal, 22 t.*Drive on to.*Give the load up/);
    expect(page(truck({}))).toBe('');
  });
});

it('can be stopped only while it is on its way, and only once', () => {
  const button = (more: Partial<Truck>) => renderToStaticMarkup(<StopTrip truck={truck(more)} balance={0} now={10} />);
  const trip = { arrivesAt: 100, segments: [] } as unknown as Trip;
  expect(button({ trip })).toContain('Stop this trip');
  expect([button({}), button({ trip, own: null }), button({ trip: { ...trip, arrivesAt: 5 } }), button({ trip: { ...trip, stopsAt: { choice: 'stop', stop, city: null, at: 50 } } })]).toEqual(['', '', '', '']);
  // Only somebody who waits with the load can still think again.
  expect(button({ trip: { ...trip, stopsAt: { choice: 'later', stop, city: null, at: 50 } } })).toContain('Do not stop');
});

describe('what a stopped vehicle can do next', () => {
  const order = { freight: { vehicle: 'truck', from: 'jena', trailer: 'curtain', fromPlace: 'x' } as Freight };

  it('is nothing else while its load is on it', () => {
    expect(fitOf(at({ load }), order)).toEqual({ kind: 'loaded' });
    expect(fitOf(at({ load }), { to: 'kiel' })).toEqual({ kind: 'loaded' });
  });

  it('is every load and every city without one, but a van has to go to a city first', () => {
    expect(fitOf(at(), { to: 'kiel' })).toEqual({ kind: 'now' });
    expect(canTake(fitOf(at(), order))).toBe(true);
    const van = { ...at(), type: 'van' } as Truck;
    expect(fitOf(van, { to: 'kiel' })).toEqual({ kind: 'now' });
    expect(canTake(fitOf(van, { freight: { ...order.freight, vehicle: 'van', trailer: null } }))).toBe(false);
    expect(renderToStaticMarkup(<Stopped truck={van} balance={0} speed={4} now={10} />)).toMatch(/^(?!.*Choose a load).*Vans take loads only in the city where they stand/);
  });

  it('is sent with the stop and the price that the player has seen', async () => {
    const sent: unknown[] = [];
    vi.stubGlobal('fetch', async (path: string, init: RequestInit) => { sent.push([path, JSON.parse(String(init.body))]); return new Response('{}'); });
    await stopTrip(1, 'giveUp', { stop, city: null }, 9000, 'k');
    await keepDriving(1, { stop: null, city: 'jena' }, 'k');
    await getOnward(1, 'goOn');
    await sendOnward(1, 'giveUp', 9000, 'n1', 'k');
    vi.unstubAllGlobals();
    expect(sent).toEqual([
      ['/api/trucks/1/stop', { choice: 'giveUp', stop: 'n1', city: '', price: 9000, key: 'k' }], ['/api/trucks/1/stop', { choice: 'driveOn', stop: '', city: 'jena', price: 0, key: 'k' }],
      ['/api/quotes', { truckId: 1, goOn: true, next: false }], ['/api/trips', { truckId: 1, giveUp: true, price: 9000, start: 'n1', key: 'k' }],
    ]);
  });
});

describe('a trip that the player has changed on the way', () => {
  const trip = (more: Partial<Trip>) => ({ departedAt: 0, arrivesAt: 100, from: 'jena', to: 'dresden', legs: [], segments: [{ kind: 'drive', leg: 0, startsAt: 0, endsAt: 100, driveFrom: 0, driveTo: 10 }], cargo: 'coal', tonnes: 22, reward: null, income: null, dueAt: null, ...more }) as unknown as Trip;
  const say = (more: Partial<Trip>) => truckState(truck({ trip: trip(more) }), 10, names);

  it('says where it goes now', () => {
    expect(say({ reward: 5, income: 5, stopsAt: { choice: 'later', stop, city: null, at: 50 } })).toBe('Drives to Rasthof Dresdner Tor and stops there');
    expect(say({ income: -900, stopsAt: { choice: 'giveUp', stop, city: null, at: 50 } })).toBe('Turns around at Rasthof Dresdner Tor, and brings its load to dresden');
    expect(say({ income: -900 })).toBe('Brings its load to dresden, because you gave it up');
  });

  it('cannot be stopped again after the load is given up', () => {
    expect(isGivenUp(trip({ income: -900 }))).toBe(true);
    expect([trip({}), trip({ cargo: null }), trip({ reward: 9, income: 9 })].map(isGivenUp)).toEqual([false, false, false]);
    expect(renderToStaticMarkup(<StopTrip truck={truck({ trip: trip({ income: -900 }) })} balance={0} now={10} />)).toBe('');
  });

  it('knows how far it still is from the stop', () => {
    const legs = [{ meters: 200_000 }, { meters: 64_000 }] as Trip['legs'];
    const drive = (leg: number, startsAt: number, driveFrom: number, driveTo: number) => ({ kind: 'drive', leg, startsAt, endsAt: startsAt + 10, driveFrom, driveTo }) as Segment;
    // A quarter of the road is behind it. It drives on, or it goes back to a city.
    expect(metersAhead({ legs, segments: [drive(0, 0, 0, 25), drive(0, 50, 25, 100)] }, 40)).toBe(150_000);
    expect(metersAhead({ legs, segments: [drive(0, 0, 0, 25), drive(1, 50, 0, 30)] }, 40)).toBe(64_000);
  });
});

describe('a vehicle that was stopped right after it left', () => {
  const day = 24 * 3_600_000;

  it('shows the loads of its goals later, and says so before the player decides', () => {
    expect(stopsEarlyText({ until: 2 * day + 10, minutes: 8 }, 10)).toBe('It has only just left. For the next 2 days, you see the loads of its goal about 8 minutes after it leaves.');
    expect(stopsEarlyText({ until: 2 * day, minutes: 1 }, 5 * 60_000)).toContain('2 days, you see the loads of its goal about 1 minute after');
  });

  it('says at its stop how long that lasts, with the speed of the game', () => {
    const page = (looksLaterUntil: number | null) => renderToStaticMarkup(<Stopped truck={{ ...at(), own: { looksLaterUntil } as Truck['own'] }} balance={0} speed={4} now={10} />);
    expect(page(day)).toMatch(/Until .*, you see the loads of its goal about 8 minutes after it leaves/);
    expect([page(null), page(5)].join()).not.toContain('Until');
    expect(looksLaterText(day, 1)).toContain('about 30 minutes');
  });

  it('says on a trip when the loads come, until they are there', () => {
    expect(marketText({ marketAt: 50, arrivesAt: 100 }, 10)).toMatch(/^You see the loads of its goal from .*, because/);
    expect(marketText({ marketAt: 100, arrivesAt: 100 }, 10)).toContain('when it arrives there');
    expect([marketText({ marketAt: 50, arrivesAt: 100 }, 50), marketText({ marketAt: null, arrivesAt: 100 }, 10), marketText({ arrivesAt: 100 }, 10)]).toEqual([null, null, null]);
  });
});
