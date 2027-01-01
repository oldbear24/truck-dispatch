import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { above, choiceOf, formatAddress, parseAddress } from '../address';
import type { Segment } from '../api';
import type { Car, CarJob, CarQuote, CarTrip, OwnerCar } from './api';
import { isCarOffer } from './CarDeal';
import { CarPage, CarRow } from './CarPage';
import { DrivePanel } from './DrivePanel';
import { carOnLand } from './onLand';
import { SeenLink } from './Seen';
import { breaksOf, breakText, carOnCard, carState, endText, fromAddress, inAddress, jobName, nextOf, sightKinds, toPlace } from './words';

// What the tests say about the time of day holds only on this day: on every other one, the page writes the weekday, too.
vi.useFakeTimers({ toFake: ['Date'], now: new Date(2027, 0, 1, 12) });
vi.mock('../garage/view/VehicleView', () => ({ VehicleView: () => null }));
const [now, min] = [new Date(2027, 0, 1, 12).getTime(), 60_000];
const prague = { lon: 14.5, lat: 50.1, name: 'Malešice industrial area' };
const louny = { lon: 13.8, lat: 50.35, name: 'near Louny' };
const segment = (kind: Segment['kind'], from: number, to: number, more: Partial<Segment> = {}) => ({ kind, leg: 0, startsAt: now + from * min, endsAt: now + to * min, driveFrom: 0, driveTo: 0, detour: null, stop: null, cause: null, ...more }) as Segment;
const segments = [segment('drive', -5, 2), segment('break', 2, 4, { stop: { id: 'n1', kind: 'fuel', name: '', near: 'Kladno' } as Segment['stop'] }), segment('drive', 4, 9)];
const trip: CarTrip = { id: 1, from: prague, to: louny, legs: [], segments, meters: 64_000, departedAt: now - 5 * min, arrivesAt: now + 9 * min, cost: 832, isBack: false };
const car: Car = { id: 1, model: 'ladybird', name: 'Rosie', plate: { country: 'CZ', text: '9A7 7930' }, look: { main: '#c9402f', second: '#f3ead6' }, meters: 64_000, since: 0, value: 465_000, at: prague, trip: null };
const job = (more: Partial<CarJob> = {}): CarJob => ({ id: 'papers-1', kind: 'papers', state: 'open', from: prague, to: louny, pays: 1000, until: now + 30 * min, ad: null, site: null, tells: null, ...more });
const own = (more: Partial<OwnerCar & { car: Car }> = {}) => ({ car, offers: null, lookPrice: 25_000, jobs: [], job: null, lastJob: null, cities: [], ...more });
const quote = (more: Partial<CarQuote> = {}): CarQuote => ({ id: 'q', to: louny, meters: 64_000, arrivesAt: now + 9 * min, legs: [], segments, cost: { fuel: 512, wear: 320, sum: 832 }, litres: 3.46, seen: [], why: null, until: now + 10 * min, ...more });
const page = (o: ReturnType<typeof own>) => renderToStaticMarkup(<CarPage own={o} balance={100_000} now={now} onSay={() => {}} />);
const panel = (q: CarQuote | null, more: Partial<Parameters<typeof DrivePanel>[0]> = {}) => renderToStaticMarkup(<DrivePanel own={own()} to="13.80000,50.35000" quote={q} error={null} onAskAgain={() => {}} balance={100_000} now={now} isFollowing={false} onFollow={() => {}} onLook={() => {}} {...more} />);

describe('the small car of the owner', () => {
  it('has addresses of its own', () => {
    for (const path of ['/trucks/car', '/trucks/car/look', '/map?car', '/map?car&to=13.80000,50.35000', '/notebook/seen']) expect(formatAddress(parseAddress(path))).toBe(path);
    expect(parseAddress('/map?car&to=everywhere')).toEqual({ panel: 'map', isCar: true });
    expect(choiceOf(parseAddress('/trucks/car/look'))).toBe('look-car');
    expect(formatAddress(above(parseAddress('/trucks/car/look')))).toBe('/trucks/car');
    expect(formatAddress(above(parseAddress('/trucks/car')))).toBe('/trucks');
    expect(fromAddress(inAddress(louny))).toEqual([13.8, 50.35]);
    expect([fromAddress(undefined), fromAddress('a,b')]).toEqual([undefined, undefined]);
  });
  it('can be followed while it drives, and one can look around where it stands', () => {
    const drives = { own: { ...own(), car: { ...car, at: null, trip } } };
    expect(panel(null, { ...drives, to: undefined })).toContain('>Follow</button>');
    expect(panel(null, { ...drives, to: undefined, isFollowing: true })).toContain('>Stop following</button>');
    expect(panel(null, { to: undefined })).toContain('>Look around here</button>');
  });
  it('says where it is and what it does', () => {
    expect(carState(car, now)).toBe('Stands at Malešice industrial area');
    expect(carState({ at: louny, trip: null }, now)).toBe('Stands near Louny');
    expect(carState({ at: null, trip }, now)).toBe('Drives to a place near Louny');
    expect(carState({ at: null, trip }, now + 3 * min)).toMatch(/^You have a break until 12:04$/);
    expect(carState({ at: null, trip: { ...trip, to: prague, isBack: true } }, now)).toBe('Drives back to Malešice industrial area');
    expect(renderToStaticMarkup(<CarRow car={{ ...car, at: null, trip }} now={now} />)).toMatch(/Rosie.*12:09.*Drives to a place near Louny/);
  });
  it('tells its breaks before one drives, also at a stop without a name', () => {
    expect(breaksOf(trip).map(breakText)).toEqual(['2 min near Kladno']);
    expect(breakText({ ...segments[1]!, stop: { ...segments[1]!.stop!, name: 'Rozvadov' } })).toBe('2 min at Rozvadov');
  });
  it('can turn around, and is sold only while it stands', () => {
    expect(page(own({ car: { ...car, at: null, trip } }))).toMatch(/Turn around.*drives back to Malešice industrial area/);
    expect(page(own({ car: { ...car, at: null, trip } }))).not.toContain('Sell it');
    expect(page(own({ car: { ...car, at: null, trip: { ...trip, isBack: true } } }))).not.toContain('Turn around');
    expect(page(own())).toContain('Sell it');
  });
  it('is known to the dealer by its model or its number', () => expect(['ladybird', 'small-car-7', 'bozena', undefined].map(isCarOffer)).toEqual([true, true, false, false]));
});

describe('the small jobs', () => {
  it('lead first to the start and then to the goal, or only to a goal', () => {
    expect([nextOf(job({ state: 'toStart' })), nextOf(job({ state: 'toGoal' })), nextOf(job({ from: null, state: 'toGoal' }))]).toEqual([prague, louny, louny]);
    expect(page(own({ job: job({ state: 'toStart' }) }))).toMatch(/Your small job.*€10.*First to Malešice industrial area, and then to a place near Louny\./);
    expect(page(own({ job: job({ state: 'toGoal' }) }))).toMatch(/Now to a place near Louny\./);
  });
  it('can be taken one at a time', () => {
    expect(page(own({ jobs: [job(), job({ id: 'b', kind: 'land', from: null, pays: 0 })] })).split('Take it').length - 1).toBe(2);
    expect(page(own({ jobs: [job()], job: job({ state: 'toStart' }) }))).not.toContain('Take it');
  });
  it('say how they have ended', () => {
    expect(endText(job({ kind: 'truck', state: 'gone' }))).toMatch(/^Somebody else has bought/);
    const html = page(own({ lastJob: job({ kind: 'land', state: 'done', tells: ['The motorway is 4 minutes away.'] }) }));
    expect(html).toContain('The motorway is 4 minutes away.');
    expect(page(own({ lastJob: job({ kind: 'truck', state: 'done', ad: 12 }) }))).toContain('/trucks/used/12');
    expect(jobName(job({ kind: 'new' as CarJob['kind'] }))).toBe('A small job');
  });
});

describe('the way to a place on the map', () => {
  it('says everything before one pays', () => {
    const html = panel(quote({ seen: [{ id: 'x', name: 'Krakovec', kind: 'castle', lon: 1, lat: 1, at: null }] }));
    expect(html).toMatch(/A place near Louny.*64 km.*12:09.*2 min near Kladno.*3\.5 l, €5\.12.*€3\.20.*You see Krakovec there for the first time.*Drive there, €8\.32/);
  });
  it('tells why it cannot go there', () => {
    const html = panel(quote({ id: '', why: 'there is no road near this place' }));
    expect(html).toContain('There is no road near this place. Choose another place.');
    expect(html).not.toContain('Drive there');
  });
  it('asks again when the answer is too old, and says what is missing in the bank', () => {
    expect(panel(quote({ until: now }))).toContain('Ask for the way again');
    expect(panel(quote(), { balance: 100 })).toContain('You need €8 more.');
    expect(panel(null)).toContain('Looking for the way');
    expect(panel(null, { to: undefined })).toContain('Tap any place on the map');
  });
  it('has a word for every kind of sight', () => expect(new Set(sightKinds.map((k) => k.kind)).size).toBe(6));
  it('names a place in a sentence', () => expect([toPlace('near Louny'), toPlace('Louny')]).toEqual(['to a place near Louny', 'to Louny']));
});

describe('the car for the land in 3D', () => {
  // Driving time in milliseconds stands behind each point of a road, as the server sends it.
  const roads = new Map([['r', [[14, 50, 0], [15, 50, 600_000]] as [number, number, number][]]]);
  const going = { ...car, at: null, trip: { ...trip, legs: [{ routeId: 'r', meters: 1, fromPlace: null, toPlace: null, loaded: false }], segments: [segment('drive', 0, 5, { driveTo: 300_000 }), segment('break', 5, 7, { driveFrom: 300_000, driveTo: 300_000 }), segment('drive', 7, 12, { driveFrom: 300_000, driveTo: 600_000 })] } };
  it('has its road, its place now and a little later, and whether it drives', () => {
    const on = carOnLand(going, roads, now + 2.5 * min);
    expect([on.at(0), on.at(2.5 * min), on.isDriving, on.road.length]).toEqual([[14.25, 50], [14.5, 50], true, 2]);
    expect(carOnLand(going, roads, now + 6 * min)).toMatchObject({ isDriving: false });
    expect(carOnLand(going, new Map(), now).at(0)).toBeNull();
  });
  it('goes back on the same road after it has turned around', () => {
    const back = { ...going, trip: { ...going.trip, isBack: true, segments: [segment('drive', 0, 5, { driveTo: 300_000 }), segment('drive', 5, 10, { driveFrom: 300_000, driveTo: 0 })] } };
    const on = carOnLand(back, roads, now + 7.5 * min);
    expect([on.at(0), on.at(2.5 * min), on.isDriving]).toEqual([[14.25, 50], [14, 50], true]);
  });
  it('stands where it is, with its look', () => {
    const on = carOnLand(car, roads, now);
    expect([on.at(0), on.at(9999), on.road, on.isDriving, on.car().main]).toEqual([[14.5, 50.1], [14.5, 50.1], [], false, '#c9402f']);
    expect(carOnLand({ ...car, look: { main: '#000000', second: '#000000' } }, roads, now).look).not.toBe(on.look);
  });
});

describe('a player without a small car', () => {
  const sights = (at: number | null) => ({ data: [{ id: 'x', name: 'Trosky', kind: 'castle', lon: 1, lat: 1, at }], error: null, reload: () => {} }) as Parameters<typeof SeenLink>[0]['sights'];
  it('hears nothing of the sights in the notebook, but keeps what he has seen', () => {
    expect(renderToStaticMarkup(<SeenLink isOpen={false} sights={sights(null)} />)).toBe('');
    expect(renderToStaticMarkup(<SeenLink isOpen={false} sights={sights(now)} />)).toContain('1 of 1');
  });
});

describe('a postcard of the small car', () => {
  const van = (look: object) => ({ model: 'sparrow', look, plate: car.plate }) as unknown as Parameters<typeof carOnCard>[0];
  it('shows it in its own colours, or in the usual ones if the server has forgotten them', () => {
    expect(carOnCard(van({ main: '#111111', second: '#222222' }))).toMatchObject({ model: 'sparrow', main: '#111111', second: '#222222' });
    expect(carOnCard(van({ parts: {}, paint: {}, sign: '' }))).toMatchObject({ main: '#2f6fb8', second: '#2f6fb8' });
  });
});
