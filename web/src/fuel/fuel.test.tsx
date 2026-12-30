import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { City, FuelOption, FuelPrices, Leg, NextLoad, Quote, Segment, Stop, Trip, TripFuel, Truck } from '../api';
import { Cities } from '../cities';
import { FuelPart, NextFuel } from './FuelPart';
import { byCountry, choiceIn, Fuel, litresAt, offersFor, sortPrices, tankAt } from './fuel';
import { CityFuel, Prices, PricesLink } from './Prices';
import { ReportFuel } from './ReportFuel';
import { TankFact, TankPart } from './Tank';
import { changeText, levelText, planText, refuelText, savesText } from './words';

// The numbers of section 7 in the fuel contract.
const minute = 60_000;
const services: Stop = { id: 'n1026517289', kind: 'services', name: '', near: 'Niemodlin', fuel: true, lon: 17.1, lat: 50.6 };
const trip: TripFuel = { start: 140, burns: 195, end: 405, tank: 600, price: 145, chosen: false, stop: { at: services.id, city: null, stop: services, price: 142, litres: 460, amount: 'full' } };
const options: FuelOption[] = [
  { at: 'city', city: 'prague', stop: null, price: 147, arrivesAt: 10 * minute, isLate: false, full: { litres: 460, saves: 1380 }, needed: { litres: 0, saves: 0 } },
  { at: services.id, city: null, stop: services, price: 142, arrivesAt: 10 * minute, isLate: true, full: { litres: 460, saves: 3680 }, needed: { litres: 115, saves: 920 } },
];
const quote = { departsAt: 0, fuel: { ...trip, options, canSkip: false, suggested: services.id } } as Pick<Quote, 'fuel' | 'departsAt'>;
const prices: FuelPrices = { day: 412, until: 1000 * minute, usual: 150, cities: { prague: { price: 142, before: 144 }, opole: { price: 138, before: 138 }, kiel: { price: 157, before: 155 } }, stations: { n1026517289: 151 } };
const cities = [['prague', 'Prague', 'CZ'], ['opole', 'Opole', 'PL'], ['kiel', 'Kiel', 'DE']].map(([id, name, country]) => ({ id, name, country, places: [{ id: `${id}-1` }] }) as City);
const city = (id: string) => cities.find((c) => c.id === id)!.name;

const page = (content: ReactNode, fuel: FuelPrices | null = prices) => renderToStaticMarkup(<Cities value={new Map(cities.map((c) => [c.id, c]))}><Fuel value={fuel}>{content}</Fuel></Cities>);
const textOf = (html: string) => html.replace(/<svg.*?<\/svg>/gs, '').replace(/<[^>]+>/g, ' ').replace(/[\s\u00a0]+/g, ' ');
const nothing = () => {};
const part = (q: Pick<Quote, 'fuel' | 'departsAt'>, chosen: Parameters<typeof FuelPart>[0]['chosen'] = null, lost: string | null = null) => page(<FuelPart quote={q} chosen={chosen} isBusy={false} lost={lost} onChoose={nothing} />);

const legs: Leg[] = [{ fromPlace: 'prague-1', toPlace: 'a', routeId: 'r1', meters: 100_000, loaded: false }, { fromPlace: 'a', toPlace: 'b', routeId: 'r2', meters: 300_000, loaded: true }];
const stage = (kind: Segment['kind'], leg: number, from: number, to: number, driveFrom = 0, driveTo = driveFrom, more: Partial<Segment> = {}): Segment => ({ kind, leg, startsAt: from * minute, endsAt: to * minute, driveFrom, driveTo, ...more });
const segments = [
  stage('drive', 0, 0, 20, 0, 100), stage('load', 1, 20, 30), stage('drive', 1, 30, 45, 0, 150), stage('refuel', 1, 45, 49, 150, 150, { stop: services }),
  stage('break', 1, 49, 60, 150, 150, { stop: services }), stage('drive', 1, 60, 75, 150, 300), stage('unload', 1, 75, 80, 300),
];
const running = { segments, legs, meters: 400_000, arrivesAt: 80 * minute, departedAt: 0, fuel: trip } as Trip;

describe('the tank on the way', () => {
  const at = (m: number) => Math.round(litresAt(running, trip, m * minute));

  it('loses fuel only while the truck drives, and gets some at the pump', () => {
    expect(at(-5)).toBe(140);
    expect(at(20)).toBe(91); // a quarter of the way
    expect(at(29)).toBe(91);
    expect(at(45)).toBe(18);
    expect(at(47)).toBe(248);
    expect([at(49), at(60)]).toEqual([478, 478]);
    expect(at(76)).toBe(405);
    expect(at(80)).toBe(trip.end);
  });

  it('never has less than nothing or more than there is room, also on a detour', () => {
    const thirsty = { ...trip, start: 10, stop: null };
    expect(litresAt(running, thirsty, 70 * minute)).toBe(0);
    expect(litresAt(running, { ...trip, start: 600 }, 49 * minute)).toBe(600);
    const aside = [stage('drive', 0, 0, 10, 0, 50), stage('drive', 0, 10, 12, 0, 900, { detour: 0 }), stage('break', 0, 12, 20, 900, 900, { detour: 0 }), stage('drive', 0, 20, 30, 50, 100)];
    const way = { segments: aside, legs: [legs[0]!], meters: 100_000, arrivesAt: 30 * minute };
    expect([11, 15].map((m) => Math.round(litresAt(way, { ...trip, start: 200, burns: 40, stop: null }, m * minute)))).toEqual([180, 180]);
  });

  it('is known only for the own vehicles', () => {
    expect(tankAt({ trip: running, fuel: { litres: 140, tank: 600, price: 146 } }, 20 * minute)).toEqual({ litres: 91, tank: 600 });
    expect(tankAt({ trip: null, fuel: { litres: 340, tank: 600, price: 146 } }, 0)).toEqual({ litres: 340, tank: 600 });
    // A trip from before fuel burns nothing of the new tank.
    expect(tankAt({ trip: { ...running, fuel: null }, fuel: { litres: 600, tank: 600, price: 150 } }, 20 * minute)).toEqual({ litres: 600, tank: 600 });
    expect([tankAt({ trip: running && { ...running, fuel: null }, fuel: null }, 0), tankAt({ trip: null }, 0)]).toEqual([null, null]);
  });
});

describe('the own fuel station', () => {
  const stop = { at: 'yard', city: 'prague', stop: null, price: 131, litres: 300, amount: 'full' } as const;

  it('has another name than the station of the city, before and after the trip', () => {
    const own = { ...options[0]!, at: 'yard', price: 131 };
    const plan = textOf(part({ ...quote, fuel: { ...quote.fuel!, stop, options: [options[0]!, own], suggested: 'yard' } }));
    expect(plan).toContain('Fills up at your fuel station: 300 l for €1.31/l');
    expect(plan).toContain('Your fuel station Suggested €1.31/l');
    expect(plan).toContain('The station in Prague €1.47/l');
    expect(textOf(refuelText(stop, undefined, 0, city))).toBe('Fills up at your fuel station: 300 l for €1.31/l.');
    expect(textOf(page(<ReportFuel fuel={{ ...trip, stop }} />))).toContain('Filled up at Your fuel station');
  });

  it('can also be left for that of the city with a load that is booked', () => {
    expect(offersFor({ ...trip, stop }, 'prague', prices).options.map((o) => [o.at, o.price])).toEqual([['city', 142], ['yard', 131]]);
  });
});

describe('the fuel in a plan', () => {
  it('is one line for somebody who does not care', () => {
    expect(textOf(planText(trip, options[1]!.full, city))).toBe('Fills up at motorway services near Niemodlin: 460 l for €1.42/l, saves €37.');
    const calm = { ...trip, stop: null, start: 599, end: 404 };
    expect(textOf(planText(calm, undefined, city))).toBe('No fuel stop. The tank is enough: 599 l before and 404 l after this trip.');
    // Below the reserve, the player should see the tank.
    expect(planText({ ...calm, end: 40 }, undefined, city)).toBe('No fuel stop. The tank is enough for this trip.');
    const bars = (end: number) => part({ ...quote, fuel: { ...quote.fuel!, ...calm, end } }).split('<details')[0]!.includes('gauge-bar');
    expect([bars(404), bars(40), part(quote).split('<details')[0]!.includes('gauge-bar')]).toEqual([false, true, true]);
    expect([780, 20, -1200].map(savesText)).toEqual(['saves €8', 'the usual price', 'costs €12 more than usual']);
    const html = part(quote);
    expect(html).not.toMatch(/<details[^>]* open/);
    expect(textOf(html)).toMatch(/saves €37\. Before 140 l After 405 l/);
  });

  it('does not promise too much when even a full tank is not enough', () => {
    // Košice, Hamburg and back, as the server answers it.
    const far = { ...quote, fuel: { ...quote.fuel!, start: 600, burns: 760, end: 0, stop: null, extra: { litres: 160, price: 173 } } };
    const text = textOf(part(far));
    expect(text).toContain('No fuel stop. The fuel is not enough for the whole way. The driver has to buy 160 l more on the road, for €1.73/l.');
    expect(text).not.toContain('The tank is enough for this trip');
    expect(textOf(part(quote))).not.toContain('the whole way');
  });

  it('has all places, with the suggestion, and says which one is too late', () => {
    const html = part(quote);
    const text = textOf(html);
    expect(text).toContain('Not on this trip The tank is not enough for this trip.');
    expect(text).toContain('The station in Prague €1.47/l Saves €14');
    expect(text).toMatch(/Motorway services near Niemodlin Suggested €1\.42\/l Saves €37 Delivery gets late/);
    expect(text).toContain('Fill it up 460 l Only what this trip needs 115 l');
    expect(text).not.toContain('Let the driver decide');
    expect(html.match(/<input[^>]*checked[^>]*>/g)).toHaveLength(2);
    expect(html.match(/<input[^>]*disabled[^>]*>/g)).toHaveLength(1);
  });

  it('shows what the player wants before the plan has followed, and a way back', () => {
    const html = part(quote, { at: 'city', amount: 'full' });
    expect(textOf(html)).toContain('Only what this trip needs Nothing');
    expect(textOf(html)).toContain('Let the driver decide again');
    expect(textOf(part(quote, null, 'This fuel station is closed now.'))).toContain('This fuel station is closed now. The plan has chosen again.');
  });

  it('warns that a later day has other prices', () => {
    expect(textOf(part({ ...quote, departsAt: 2000 * minute }))).toContain('These are the prices of today.');
    expect(textOf(part(quote))).not.toContain('These are the prices of today.');
  });

  it('is not there with an older server', () => {
    expect([part({ departsAt: 0 }), part({ departsAt: 0, fuel: null })]).toEqual(['', '']);
    // Without anything to choose, only the line is left.
    expect(part({ departsAt: 0, fuel: trip as Quote['fuel'] })).not.toContain('<details');
  });
});

describe('the fuel of a load that is booked', () => {
  it('can be changed to the city, to nowhere, or stay', () => {
    const { options, canSkip, suggested } = offersFor(trip, 'prague', prices);
    expect(options.map((o) => [o.at, o.price, o.full])).toEqual([['city', 142, { litres: 460, saves: 3680 }], [services.id, 142, { litres: 460, saves: 3680 }]]);
    expect([canSkip, suggested]).toEqual([false, services.id]);
    expect(offersFor({ ...trip, stop: null, chosen: true, start: 300 }, 'prague', prices)).toMatchObject({ options: [{ at: 'city' }], canSkip: true });
    expect(offersFor({ ...trip, chosen: true }, null, null)).not.toHaveProperty('suggested');
    expect(offersFor({ ...trip, stop: null }, 'prague', null).options).toEqual([]);
  });

  it('has the saving in its line before anybody has opened the places', () => {
    const load = { freightId: 812, legs, departsAt: 0, fuel: trip } as unknown as NextLoad;
    const html = page(<NextFuel truck={{ id: 7 }} load={load} />);
    expect(textOf(html)).toContain('460 l for €1.42/l, saves €37.');
    expect(html).not.toContain('<details open');
    // Also if the planned place is not among those that the server offers.
    expect(textOf(part({ ...quote, fuel: { ...quote.fuel!, options: [options[0]!] } }))).toContain('460 l for €1.42/l, saves €37.');
  });

  it('knows what is chosen', () => {
    expect([choiceIn(trip, null), choiceIn({ ...trip, stop: null }, null), choiceIn(trip, { at: 'none', amount: 'full' })].map((c) => c.at)).toEqual([services.id, 'none', 'none']);
    const load = { freightId: 812, legs, departsAt: 0, fuel: { ...trip, chosen: true } } as unknown as NextLoad;
    expect(textOf(page(<NextFuel truck={{ id: 7 }} load={load} />))).toContain('Let the driver decide again');
    expect(page(<NextFuel truck={{ id: 7 }} load={{ ...load, fuel: null }} />)).toBe('');
    expect(page(<NextFuel truck={{ id: 7 }} load={{ ...load, fuel: undefined }} />)).toBe('');
  });
});

describe('a vehicle', () => {
  const parked = { id: 7, name: 'Božena', trip: null, fuel: { litres: 340, tank: 600, price: 146 } } as unknown as Truck;
  it('says what is in its tank', () => {
    expect(textOf(page(<TankPart truck={parked} now={0} />))).toContain('Now 340 l A full tank is 600 l. The fuel in it has cost €1.46/l, 3 % below the usual price.');
    expect(textOf(page(<TankFact truck={parked} now={0} />))).toBe(' Tank 340 l of 600 l ');
    expect(textOf(page(<TankPart truck={{ ...parked, trip: running }} now={10 * minute} />))).toContain('Fills up at motorway services near Niemodlin, ');
    expect([page(<TankPart truck={{ ...parked, fuel: undefined }} now={0} />), page(<TankFact truck={{ trip: null, fuel: null }} now={0} />)]).toEqual(['', '']);
  });

  it('fills up in time', () => {
    const pump = segments[3]!;
    expect([46, 60].map((m) => refuelText(trip.stop!, pump, m * minute, city).split(' at ')[0])).toEqual(['Fills up now', 'Filled up']);
  });
});

describe('the report of a trip', () => {
  it('has what was burned, and where the driver has filled up for how much', () => {
    const text = textOf(page(<ReportFuel fuel={trip} />));
    expect(text).toContain('Burned 195 l Average price €1.45/l Filled up at Motorway services near Niemodlin There 460 l for €1.42/l, €653');
    expect(text).toContain('The rest is still in the tank.');
    expect(textOf(page(<ReportFuel fuel={{ ...trip, start: 100, burns: 112, end: 0, stop: null, extra: { litres: 12, price: 173 } }} />))).toMatch(/Bought on the way 12 l for €1\.73\/l, €21 .*expensive/);
    expect(textOf(page(<ReportFuel fuel={{ ...trip, extra: null }} />))).not.toContain('Bought on the way');
  });
});

describe('the prices of the cities', () => {
  const list = cities.map(({ id, name, country }) => ({ id, name, country, price: prices.cities[id]!.price, change: prices.cities[id]!.price - prices.cities[id]!.before }));

  it('can be sorted, and have an average for each country', () => {
    expect((['price', 'change', 'name'] as const).map((by) => sortPrices(list, by).map((c) => c.id))).toEqual([['opole', 'prague', 'kiel'], ['prague', 'opole', 'kiel'], ['kiel', 'opole', 'prague']]);
    expect(byCountry([...list, { id: 'x', name: 'X', country: 'PL', price: 141, change: 3 }])).toEqual([{ country: 'PL', price: 140, change: 2 }, { country: 'CZ', price: 142, change: -2 }, { country: 'DE', price: 157, change: 2 }]);
  });

  it('go up or down with a sign and with words', () => {
    expect([2, -1, 0].map(changeText).map((c) => [c.sign, c.long])).toEqual([['▲', '2 cents more than yesterday'], ['▼', '1 cent less than yesterday'], ['=', 'the same as yesterday']]);
    expect([142, 150, 157].map((p) => levelText(p, 150))).toEqual(['5 % below the usual price', 'about the usual price', '5 % above the usual price']);
  });

  it('are on their page, on the card of a city, and behind a link', () => {
    const truck = { id: 7, name: 'Božena', cityId: 'opole', placeId: null, trip: null, next: null } as unknown as Truck;
    expect(textOf(page(<Prices fleet={[truck]} />))).toMatch(/Opole PL Božena is here = same the same as yesterday €1\.38\/l Prague/);
    expect(textOf(page(<CityFuel city="prague" />))).toContain('€1.42/l , 5 % below the usual price');
    expect(textOf(page(<PricesLink isOpen={false} />))).toContain('Fuel prices today Opole €1.38/l');
  });

  it('do not break a page with an older server', () => {
    expect([page(<CityFuel city="prague" />, null), page(<CityFuel city="nowhere" />), page(<PricesLink isOpen={false} />, null)]).toEqual(['', '', '']);
    expect(textOf(page(<Prices fleet={[]} />, null))).toContain('Nobody has told the fuel prices yet.');
  });
});
