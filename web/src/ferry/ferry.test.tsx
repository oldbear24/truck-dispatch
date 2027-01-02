import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { above, choiceOf, formatAddress, parseAddress } from '../address';
import type { City, Leg, RoutePoint, Segment, Truck } from '../api';
import { blocksOf } from '../board/blocks';
import { isSameRules } from '../board/words';
import { carState } from '../car/words';
import { Cities } from '../cities';
import { costLines, payPerKm, warnings } from '../freight';
import { optionText } from '../mail/words';
import { placesAround, placesOfOpen } from '../map/start';
import { positionAt, splitTrip, waysOf } from '../progress';
import { onThisSide, planOf } from '../ride/stages';
import { marksOf } from '../road/marks';
import { stopLines } from '../road/stops';
import { stageText, truckState } from '../text';
import { AtSea } from './AtSea';
import { endsOf, type Ferry, type FerryTrip, knowFerries, knowHome, metresBetween, placeOfShip, pointAlong, shipsAt } from './ferries';
import { FerryPart } from './FerryPart';
import { shipsOnLand } from './onLand';
import { onBoard, timetable } from './ships';
import { ferryWarnings, missedCost, riskOf } from './words';

// What the page says about the time of day holds only on this day.
vi.useFakeTimers({ toFake: ['Date'], now: new Date(2027, 0, 1, 12) });
const [now, hour, min] = [new Date(2027, 0, 1, 12).getTime(), 3_600_000, 60_000];
const ferry: Ferry = {
  id: 'travemuende-helsinki', name: 'Travemünde – Helsinki',
  ports: [{ id: 'port-tra', name: 'Skandinavienkai', city: 'luebeck', lon: 10.86, lat: 53.94 }, { id: 'port-hel', name: 'Vuosaari', city: 'helsinki', lon: 25.19, lat: 60.21 }],
  sails: [{ leavesAt: 120, takes: 1860, closes: 60 }, { leavesAt: 840, takes: 1860, closes: 60 }],
  way: [[10.86, 53.94], [14, 54.8], [20, 57.5], [25.19, 60.21]], meters: 1_130_000,
};
beforeAll(() => knowFerries([ferry]));
afterAll(() => knowFerries([]));
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

// A road of 100 s to the port, the sea, and a road of 50 s behind it.
const at = 100_000;
const road: RoutePoint[] = [[10, 53, 0], [10.86, 53.94, at], [14, 54.8, at], [20, 57.5, at], [25.19, 60.21, at + 1], [25.5, 61, at + 50_001]];
const leg: Leg = { fromPlace: 'a', toPlace: 'b', routeId: 'r', meters: 200_000, loaded: true, sea: { ferry: ferry.id, from: 0, atMs: at } };
const port = { id: 'port-tra', kind: 'port' as const, name: 'Skandinavienkai', near: 'Travemünde', fuel: false, lon: 10.86, lat: 53.94 };
const stage = (kind: Segment['kind'], from: number, to: number, driveFrom: number, driveTo = driveFrom, more: Partial<Segment> = {}): Segment => ({ kind, leg: 0, startsAt: now + from * min, endsAt: now + to * min, driveFrom, driveTo, ...more });
const segments = [
  stage('load', -60, -50, 0), stage('drive', -50, -20, 0, at), stage('harbour', -20, 0, at, at, { stop: port }), stage('ferry', 0, 400, at, at + 1),
  stage('repair', 400, 410, at + 1, at + 1, { cause: 'battery' }), stage('drive', 410, 430, at + 1, at + 50_001), stage('unload', 430, 440, at + 50_001),
];
const trip = { legs: [leg], segments };
const roads = new Map([['r', road]]);
const crossing = (more: Partial<FerryTrip> = {}): FerryTrip => ({ ferry: ferry.id, from: 0, leg: 0, inPortAt: now + hour, leavesAt: now + 2 * hour, landsAt: now + 10 * hour, price: 80_000, inHandMs: 50 * min, planned: null, missed: null, ...more });
const missed = { leavesAt: now + 8 * hour, arrivesAt: now + 18 * hour, income: 255_000, profit: 40_000 };

describe('a vehicle on a way over the sea', () => {
  const place = (minutes: number) => positionAt(trip, roads, now + minutes * min)!;
  const near = (a: readonly number[], b: readonly number[]) => expect(metresBetween(a, b)).toBeLessThan(300);
  it('waits in the first port, and not at the other side', () => near(place(-10), ferry.way[0]!));
  it('goes evenly over the sea, by the metres and not by the points', () => {
    near(place(200), pointAlong(ferry.way, 0.5));
    near(place(100), pointAlong(ferry.way, 0.25));
    const step = metresBetween(place(100), place(104));
    expect(metresBetween(place(300), place(304)) / step).toBeCloseTo(1, 1);
  });
  it('is on the other side as soon as it has landed, also when it stands still there', () => { near(place(401), ferry.way[3]!); near(place(405), ferry.way[3]!); });
  it('has a whole way, split where it is', () => {
    expect(waysOf(trip, roads)[0]).toHaveLength(6);
    const [now200] = splitTrip(trip, roads, now + 200 * min)!;
    expect(now200!.behind!.length + now200!.ahead!.length).toBe(8); // the place where it is stands in both
    near(now200!.behind!.at(-1)!, pointAlong(ferry.way, 0.5));
  });
  it('has the road of its own side in a ride, and never one across the sea', () => {
    expect(onThisSide(segments, now - 30 * min).map((s) => s.kind)).toEqual(['load', 'drive', 'harbour']);
    expect(onThisSide(segments, now + 405 * min).map((s) => s.kind)).toEqual(['repair', 'drive', 'unload']);
    for (const minutes of [-30, 415]) {
      const plan = planOf({ ...trip, trailer: null } as never, roads, now + minutes * min, 4, null)!;
      for (let i = 1; i < plan.route.length; i++) expect(metresBetween(plan.route[i - 1]!, plan.route[i]!)).toBeLessThan(150_000);
      expect(metresBetween(plan.route[0]!, minutes < 0 ? road[0]! : ferry.way[3]!)).toBeLessThan(300);
    }
  });
  it('says what it does', () => {
    const names = { city: () => 'Tampere', place: () => null } as unknown as Parameters<typeof truckState>[2];
    const truck = { id: 1, driver: { name: 'Eva' }, own: {}, trip: { ...trip, departedAt: now - 60 * min, arrivesAt: now + 440 * min, from: 'luebeck', to: 'tampere', cargo: 'bread', tonnes: 1, dueAt: null, reward: 1, income: 1 } } as unknown as Truck;
    expect(truckState(truck, now - 10 * min, names)).toBe('Waits in the port for the ferry to Helsinki, which leaves at 12:00, then to Tampere');
    expect(truckState(truck, now + 10 * min, names)).toBe('At sea on the ferry to Helsinki, which lands at 18:40, then to Tampere');
    const stopped = (choice: 'later' | 'giveUp') => ({ ...truck, trip: { ...truck.trip!, stopsAt: { choice, stop: { ...port, name: 'Vuosaari Harbour' }, city: null, at: now + 400 * min } } }) as Truck;
    expect(truckState(stopped('later'), now + 10 * min, names)).toBe('At sea on the ferry to Helsinki, and stops at Vuosaari Harbour after it has landed at 18:40');
    expect(truckState(stopped('giveUp'), now + 10 * min, names)).toBe('At sea on the ferry to Helsinki, and brings its load to Tampere after it has landed at 18:40');
    expect(stageText(segments, 2, [leg], () => null)).toBe('Waiting for the ferry to Helsinki');
    expect(stageText(segments, 3, [{ ...leg, sea: null }], () => null)).toBe('At sea on the ferry');
    expect(blocksOf(truck)[0]!.parts.map((p) => p.look)).toEqual(['work', 'drive', 'rest', 'sea', 'trouble', 'drive', 'work']);
    expect(marksOf(trip, roads).map((m) => m.kind)).toEqual(['port', 'repair']);
    expect(stopLines(port)).toEqual(['Skandinavienkai', 'Port near Travemünde']);
    const car = { at: null, trip: { ...trip, to: { name: 'near Lahti', lon: 1, lat: 1 }, isBack: false } } as unknown as Parameters<typeof carState>[0];
    expect(carState(car, now + 10 * min)).toBe('At sea on the ferry to Helsinki, which lands at 18:40');
  });
});

describe('the danger of missing a ferry', () => {
  it('is real only if it costs something', () => {
    expect(riskOf(crossing(), 300_000, 60_000)).toBe('none');
    expect(riskOf(crossing({ missed: { ...missed, income: 300_000 } }), 300_000, 60_000)).toBe('none');
    expect(riskOf(crossing({ missed }), 300_000, 60_000)).toBe('some');
    expect(riskOf(crossing({ missed, inHandMs: 12 * min }), 300_000, 60_000)).toBe('high');
    expect(riskOf(crossing({ inHandMs: 12 * min }), 300_000, 60_000)).toBe('none');
    // An empty trip has no customer, and it costs money anyway.
    expect(riskOf(crossing({ missed: { ...missed, income: 0, profit: -90_000 } }), 0, -80_000)).toBe('none');
  });
  it('says in money what it costs', () => {
    expect(missedCost(crossing({ missed }), 300_000, 60_000)).toBe('the customer pays €450 less');
    expect(missedCost(crossing({ missed: { ...missed, profit: -8_000 } }), 300_000, 60_000)).toBe('the customer pays €450 less, and the trip loses €80');
    expect(missedCost(crossing({ missed: { ...missed, income: 300_000 } }), 300_000, 60_000)).toBeNull();
  });
  it('stands beside the button that sends the vehicle', () => {
    const quote = { penalty: 0, income: 300_000, profit: 60_000, ferries: [crossing({ missed, inHandMs: 12 * min })] } as Parameters<typeof warnings>[0];
    expect(warnings(quote, false)).toEqual(['There are only 12 min in hand for the ferry. If it misses it, the customer pays €450 less.']);
    expect(ferryWarnings({ ...quote, ferries: [crossing({ missed })] })).toEqual([]);
    expect(warnings({ ...quote, ferries: undefined }, false)).toEqual([]);
  });
  const part = (f: FerryTrip, more: Partial<Parameters<typeof FerryPart>[0]> = {}) => text(renderToStaticMarkup(<FerryPart ferries={[f]} income={300_000} profit={60_000} hasLoad now={now} {...more} />));
  it('is told in a quote with all times', () => {
    expect(part(crossing({ missed }))).toBe('Ferry from Travemünde to Helsinki It leaves at 14:00 and lands at 22:00, after 8 h at sea. There are 50 min in hand before the port closes. If it misses this ferry, the next one leaves at 20:00. Then it arrives at Sat 06:00, and the customer pays €450 less.');
    expect(part(crossing({ missed: { ...missed, income: 300_000 } }))).toContain('and the load is still in time.');
    expect(part(crossing({ missed: { ...missed, income: 0 } }), { income: 0, profit: -5, hasLoad: false })).toContain('Then it arrives at Sat 06:00.');
    expect(part(crossing({ missed, inHandMs: 12 * min }))).toContain('There are only 12 min in hand');
  });
  it('is over in the port, and at sea the words change', () => {
    expect(part(crossing({ inHandMs: 3 * min }), { now: now + 1.5 * hour })).toBe('Ferry from Travemünde to Helsinki It leaves at 14:00 and lands at 22:00, after 8 h at sea. It is in the port already, and waits for it.');
    expect(part(crossing(), { now: now + 3 * hour })).toBe('Ferry from Travemünde to Helsinki It is at sea until 22:00, for 7 h more.');
    expect(part(crossing(), { now: now + 11 * hour })).toContain('It was at sea for 8 h, until 22:00.');
    expect(part(crossing({ planned: now - hour }), { now: now + 3 * hour })).toContain('It missed the ferry at 11:00, and took the next one.');
    expect(part(crossing({ planned: now - hour }), { isOver: true })).toContain('It missed the ferry at 11:00, and took the next one.');
    expect(part(crossing({ planned: now + hour }))).toContain('It misses the ferry at 13:00, and takes the next one.');
  });
  it('does not say that a vehicle is in the port before it has left, also when the trip begins there', () => {
    const beside = crossing({ inPortAt: now - 1, inHandMs: 12 * min, missed });
    expect(part(beside, { isPlan: true })).toContain('There are only 12 min in hand before the port closes. If it misses this ferry');
    expect(part(beside, { isPlan: true })).not.toContain('already');
    expect(renderToStaticMarkup(<FerryPart ferries={[beside]} income={300_000} profit={60_000} hasLoad isPlan now={now} />)).toContain('is-high');
    expect(part(beside)).toContain('It is in the port already, and waits for it.');
  });
  it('tells who goes away with a special trailer that few loads come back', () => {
    const country = { luebeck: 'DE', helsinki: 'FI' } as Record<string, string>;
    const cities = new Map(Object.entries(country).map(([id, c]) => [id, { id, country: c } as City]));
    const quote = (from: 0 | 1, trailer: 'tipper' | 'curtain' | null, isPlan = true) => text(renderToStaticMarkup(<Cities value={cities}><FerryPart ferries={[crossing({ from })]} income={1} hasLoad isPlan={isPlan} trailer={trailer} now={now} /></Cities>));
    const words = 'Only few loads come back over the sea for a tipper, and the next one can be in another city. It may have to wait, or come home empty and pay the ferry again.';
    knowHome({ country: 'CZ', lon: 14.4, lat: 50.1 });
    expect(quote(0, 'tipper')).toContain(words);
    // On the way home it does not matter, and neither does it after the start.
    expect(quote(1, 'tipper')).not.toContain('tipper');
    expect(quote(0, 'tipper', false)).not.toContain('tipper');
    for (const other of ['curtain', null] as const) expect(quote(0, other)).not.toContain('Only few loads');
    knowHome({ country: 'FI', lon: 25, lat: 65 });
    expect([quote(0, 'tipper').includes(words), quote(1, 'tipper').includes(words)]).toEqual([false, true]);
    // Half way between both ports, nobody knows, so it is said in any case.
    knowHome({ country: 'PL', lon: 22.5, lat: 53.8 });
    expect([quote(0, 'tipper').includes(words), quote(1, 'tipper').includes(words)]).toEqual([true, true]);
    knowHome(null);
  });
  it('is not known for the trips of others, and a new ferry has no name here', () => {
    expect(part(crossing({ inHandMs: null, price: null, missed: undefined }), { income: null })).toBe('Ferry from Travemünde to Helsinki It leaves at 14:00 and lands at 22:00, after 8 h at sea.');
    expect(part(crossing({ ferry: 'new' }))).toContain('By ferry It leaves');
    expect(renderToStaticMarkup(<FerryPart ferries={undefined} income={1} hasLoad />)).toBe('');
  });
});

describe('the ships at sea', () => {
  const day = 24 * hour;
  const game = (h: number) => 400 * day + h * hour;
  it('follow from the clock alone, two on each way for some hours', () => {
    const at10 = shipsAt([ferry], game(10));
    expect(at10.map((s) => [s.from, Math.round(s.share * 31 * 10) / 10])).toEqual([[0, 8], [1, 20]]);
    expect(shipsAt([ferry], game(3)).map((s) => s.from)).toEqual([0, 0, 1]);
    expect(shipsAt([ferry], game(1.99)).filter((s) => s.from === 0)).toHaveLength(1);
  });
  it('are on their way, and go back on the same one', () => {
    const [there, back] = shipsAt([ferry], game(10));
    expect(placeOfShip(there!)).toEqual(pointAlong(ferry.way, there!.share));
    expect(placeOfShip(back!)).toEqual(pointAlong(ferry.way, 1 - back!.share));
    expect(placeOfShip({ ferry, from: 1, share: 0 })).toEqual(ferry.way[3]);
  });
  it('have only those on board who land with them', () => {
    const ship = shipsAt([ferry], game(10))[0]!;
    const truck = { id: 1, trip } as unknown as Truck;
    expect(onBoard(ship, [truck], now + 10 * min, 390 * min, 4)).toEqual([truck]);
    expect(onBoard(ship, [truck], now + 10 * min, 30 * min, 4)).toEqual([]);
    expect(onBoard({ ...ship, from: 1 }, [truck], now + 10 * min, 390 * min, 4)).toEqual([]);
    expect(onBoard(ship, [truck], now - 10 * min, 410 * min, 4)).toEqual([]);
    // In a quick world, the next ship lands only some minutes later.
    expect(onBoard(ship, [truck], now + 10 * min, 384 * min, 240)).toEqual([]);
  });
  it('have a timetable in the time of the player', () => expect(timetable(ferry, 4, game(10), now)).toBe('The next ones leave from Travemünde at 16:00, and from Helsinki at 13:00.'));
  it('are on the land in 3D, too, and do not jump', () => {
    const [one] = shipsOnLand((t) => game(10) + (t - now) * 4, now);
    expect(one).toMatchObject({ kind: 'boat', isBack: false, other: { model: 'ferry' } });
    expect(one!.head(1000) - one!.head(0)).toBeCloseTo((ferry.meters / (31 * 3600)) * 4, 0);
  });
  it('have names and an address', () => {
    expect(endsOf({ ferry: ferry.id, from: 1 })).toEqual({ from: 'Helsinki', to: 'Travemünde' });
    expect(endsOf({ ferry: 'new', from: 1 })).toBeNull();
    const path = '/map?ship=travemuende-helsinki.0.29876543';
    expect(formatAddress(parseAddress(path))).toBe(path);
    expect(choiceOf(parseAddress(path))).toBe('ship-travemuende-helsinki.0.29876543');
    expect(formatAddress(above(parseAddress(path)))).toBe('/map');
  });
});

describe('a ferry in other places', () => {
  it('is a cost only where there is one', () => {
    const costs = { fuel: 1, tolls: 2, wages: 3, upkeep: 4, fines: 0, service: 0, dispatcher: 0 };
    expect(costLines(costs).map((c) => c.name)).not.toContain('Ferry');
    expect(costLines({ ...costs, ferry: 80_000 }).map((c) => c.name)).toEqual(['Fuel', 'Tolls', 'Ferry', 'Wages', 'Maintenance']);
  });
  it('is in the pay for each kilometre, so that such a load does not look ten times as good', () => {
    const load = { reward: 235_500, meters: 120_000 } as Parameters<typeof payPerKm>[0];
    expect(Math.round(payPerKm(load))).toBe(1963);
    expect(Math.round(payPerKm({ ...load, ferry: ferry.id }))).toBe(188);
  });
  it('is in the answers to a driver', () => {
    const option = { id: 'quick' as const, price: 1, arrivesAt: now, isLate: false, profit: 1 };
    expect(optionText({ ...option, ferryAt: now + hour }).ferry).toBe('It takes the ferry at 13:00');
    expect(optionText(option)).not.toHaveProperty('ferry');
  });
  it('is a rule of the dispatcher, and an older server has none', () => {
    const rules = { minPerKm: 100, maxEmptyKm: 50 };
    expect(isSameRules(rules, { ...rules, overSea: false })).toBe(true);
    expect(isSameRules({ ...rules, overSea: true }, { ...rules, overSea: false })).toBe(false);
  });
  it('has a picture while one rides along', () => {
    const html = renderToStaticMarkup(<AtSea stage={segments[3]!} sea={leg.sea} vehicle={{ model: 'bozena', name: 'Božena' } as never} trailer={null} day={3} outside={{ season: 'summer', kind: 'clear' }} course={50} name="Božena" state="At sea" now={now + 100 * min} hour={23} onClose={() => {}} />);
    expect(text(html)).toMatch(/Božena is at sea .*5 h until it lands, at 18:40 Travemünde Helsinki The driver rests on board/);
    expect(html).not.toContain('NaN');
  });
});

describe('where the map begins', () => {
  const city = (id: string, lon: number, lat: number, isOpen = true) => ({ id, name: id, lon, lat, isOpen, places: [], country: 'CZ' }) as City;
  const cities = [city('prague', 14.4, 50.1), city('brno', 16.6, 49.2), city('dresden', 13.7, 51), city('kiel', 10.1, 54.3), city('vienna', 16.4, 48.2), city('linz', 14.3, 48.3), city('pilsen', 13.4, 49.7), city('zurich', 8.5, 47.4), city('helsinki', 24.9, 60.2), city('oulu', 25.5, 65, false)];
  it('is around the home, with everything that the company has', () => {
    expect(placesAround(cities, ['prague'])).toHaveLength(6);
    expect(placesAround(cities, ['prague', 'helsinki'])).toContainEqual([24.9, 60.2]);
    expect(placesAround(cities, ['nowhere'])).toBeUndefined();
  });
  it('never counts cities of a land that is still closed', () => {
    expect(placesOfOpen(cities)).toHaveLength(9);
    expect(placesAround(cities, ['prague', 'oulu'])).not.toContainEqual([25.5, 65]);
    expect(placesOfOpen([city('oulu', 25.5, 65, false)])).toHaveLength(1);
  });
});
