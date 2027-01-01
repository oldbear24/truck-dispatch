import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Truck } from '../api';
import type { Carrier, CarrierTrip, Line, LineOrder, Lines } from './api';
import { firstStep } from './FirstTrip';
import { LinesPanel } from './LinesPanel';
import { TrainPicture } from './TrainPicture';

const now = new Date('2027-01-01T12:00:00').getTime();
const min = 60_000;
const order = (id: number, state: LineOrder['items'][number]['state'], more: Partial<LineOrder> = {}): LineOrder => ({
  id, from: 'a', to: 'b', fromPlace: 'x', toPlace: 'y', cargo: 'paper', loads: 2, tonnes: 16, pay: 444_000, expiresAt: now + 50 * min, dueMs: 120 * min, dueAt: now + 90 * min, state: 'taken',
  hire: { first: { price: 10_500, meters: 1, lasts: 6 * min }, last: { price: 20_000, meters: 1, lasts: 9 * min } }, giveBackFee: 44_400,
  items: [1, 2].map((n) => ({ id: id * 10 + n, state, by: null, freightId: state === 'atCustomer' ? id * 100 + n : null, carrier: null, arrivesAt: state === 'toStop' ? now + 5 * min : null })), paid: null, penalty: null, ...more,
});
const line = (more: Partial<Line> = {}): Line => ({
  id: 'rail', kind: 'train', meters: 695_000, points: [], closesMs: 2 * min, departures: [now + min, now + 15 * min, now + 30 * min, now + 45 * min, now + 60 * min],
  stops: [{ id: 'a', place: 'a', city: 'prague', name: 'East terminal', at: [0, 0] }, { id: 'b', place: 'b', city: 'hamburg', name: 'West terminal', at: [1, 1] }],
  models: [{ id: 'm', name: 'Locomotive', price: 12_000_000, maxLoads: 20, maxTonnes: 720, emptyTonnes: 18, fastKmh: 90, slowKmh: 60 }], carriers: [], offers: [], orders: [], ...more,
});
const carrier = (trip: Partial<CarrierTrip> | null, stop: string | null = trip ? null : 'a'): Carrier => ({ id: 3, number: 1, model: 'm', stop, trip: trip && { id: 9, from: 'a', to: 'b', state: 'underway', departsAt: now - 10 * min, arrivesAt: now + 20 * min, loads: [11, 12], tonnes: 68, cost: 224_000, emergency: null, parts: [{ startsAt: now - 10 * min, endsAt: now + 10 * min, fromMeters: 0, toMeters: 695_000 }], ...trip } });
const page = (l: Line | Lines, { balance = 20_000_000, open }: { balance?: number; open?: number } = {}) => renderToStaticMarkup(
  <LinesPanel company={{ name: 'Novák Trans', main: '#00ff00', second: '#ffffff' }} address={{ panel: open === undefined ? 'freight' : 'trucks', carrier: open, isLoad: open !== undefined || undefined }} lines={'lines' in l ? l : { lines: [l] }} fleet={[] as Truck[]} balance={balance} now={now} hourAt={() => 12} onSay={() => {}} />).replace(/<svg.*?<\/svg>/gs, '');

describe('the page of a line', () => {
  it('begins with a locomotive, and only for somebody who can pay it', () => {
    expect(page(line())).toMatch(/aria-disabled="false"[^>]*>Buy it for €120,000/);
    const poor = page(line(), { balance: 1_000_000 });
    expect(poor).toMatch(/aria-disabled="true"[^>]*>Buy it for €120,000/);
    expect(poor).toContain('There is not enough money in the bank for that.');
  });

  it('shows the orders of each stop, and takes them', () => {
    const html = page(line({ offers: [order(1, 'atCustomer', { state: 'open', items: [] }), order(2, 'atCustomer', { state: 'open', items: [], from: 'b', to: 'a' })] }));
    expect(html).toMatch(/2 h to deliver it\. Open for 50 min/);
    expect(html.match(/>Take it</g)).toHaveLength(2);
  });

  it('hires trucks for the loads that wait, at both ends', () => {
    const html = page(line({ carriers: [carrier(null)], orders: [order(1, 'atCustomer'), order(2, 'inFarStore')] }));
    for (const text of ['Hire 2 trucks for €210', 'Only one, €105', 'to go to East terminal', 'Hire 2 trucks for €400', 'Give this order back']) expect(html).toContain(text);
    // Only an order without any moving load can go back.
    expect(html.match(/Give this order back/g)).toHaveLength(1);
  });

  it('says what waits for a train that stands, and what still comes', () => {
    const at = (...orders: LineOrder[]) => page(line({ carriers: [carrier(null)], orders }));
    expect(at()).toContain('The store there is empty.');
    expect(at()).toContain('Drive empty');
    expect(at(order(1, 'inStore'), order(2, 'toStop'))).toMatch(/2 loads wait there, and 2 loads come until .*Load train 1/s);
  });

  it('gives the money back before the departure, and not after it', () => {
    const at = (trip: Partial<CarrierTrip>) => page(line({ carriers: [carrier(trip)], orders: [order(1, 'onCarrier')] }));
    expect(at({ state: 'planned', departsAt: now + 5 * min })).toContain('Cancel this trip, €2,240 back');
    expect(at({})).not.toContain('Cancel this trip');
    expect(at({})).toContain('It has driven 348 km of 695 km');
  });

  it('says from when a train can be loaded again while it is unloaded', () => {
    const html = page(line({ carriers: [carrier({ parts: [{ startsAt: now - 10 * min, endsAt: now - min, fromMeters: 0, toMeters: 695_000 }] })] }));
    expect(html).toMatch(/Is at West terminal and is being unloaded\. You can load it again from <b>12:20/);
    expect(html).toContain('href="/map?carrier=3"');
  });

  it('leads to the orders first, and keeps an empty trip small', () => {
    const none = page(line({ carriers: [carrier(null)] }));
    expect(none).toMatch(/class="action"[^>]*>Take an order/);
    expect(none).toMatch(/class="quiet"[^>]*>Drive empty/);
    const some = page(line({ carriers: [carrier(null)], orders: [order(1, 'atCustomer')] }));
    expect(some).not.toContain('Take an order</button>');
    expect(some).toMatch(/class="quiet"[^>]*>Drive empty/);
    const ready = page(line({ carriers: [carrier(null)], orders: [order(1, 'inStore')] }));
    expect(ready).toMatch(/class="action"[^>]*>Load train 1/);
    expect(ready).not.toContain('Drive empty');
  });

  it('asks what to do after a breakdown, also while another train is loaded', () => {
    const emergency = { kind: 'locomotive', at: now - min, decideUntil: now + 4 * min, meters: 200_000, choices: [{ id: 'wait', price: 40_000, lasts: 8 * min }, { id: 'hire', price: 180_000, lasts: 2 * min }], safe: 'wait', chosen: null, goesOnAt: null };
    const l = line({ carriers: [carrier({ emergency }), { ...carrier(null), id: 4, number: 2 }] });
    for (const html of [page(l), page(l, { open: 4 })]) {
      for (const text of ['Train 1 has broken down', '200 km from East terminal', 'Wait for the repair', 'It goes on in 2 min', '€1,800', 'You have 4 min to decide', 'Without an answer, it waits for the repair, and that costs €400.']) expect(html).toContain(text);
    }
    expect(page(line({ carriers: [carrier({ emergency: { ...emergency, chosen: 'hire', goesOnAt: now + min } })] }))).not.toContain('What shall it do?');
  });

  it('shows what an order has paid', () => {
    expect(page(line({ orders: [order(1, 'delivered', { state: 'done', paid: 355_000, penalty: 89_000 })] }))).toMatch(/1 finished order.*€3,550.*€890 less because it was late/s);
  });
});

describe('the own page of a train', () => {
  const own = (l: Line) => renderToStaticMarkup(<LinesPanel company={{ name: 'Novák Trans', main: '#00ff00', second: '#ffffff' }} address={{ panel: 'trucks', carrier: 3 }} lines={{ lines: [l] }} fleet={[]} balance={1} now={now} hourAt={() => 12} onSay={() => {}} />).replace(/<svg.*?<\/svg>/gs, '');

  it('tells what it carries and what it can do, and leads to loading', () => {
    const html = own(line({ carriers: [carrier({ loads: [11, 12] })], orders: [order(1, 'onCarrier'), order(2, 'inStore')] }));
    for (const text of ['Train 1 <small>Locomotive', 'Paper, 2 loads of 16 t', '60 to 90 km/h', '20 wagons', 'Back to the line']) expect(html).toContain(text);
    expect(html).not.toContain('Your orders');
    expect(own(line({ carriers: [carrier(null)], orders: [order(1, 'inStore')] }))).toContain('href="/trucks/train-3/load"');
  });

  it('opens from the page of the line', () => {
    expect(page(line({ carriers: [carrier(null)] }))).toContain('href="/trucks/train-3"');
  });
});

describe('the page of a plane', () => {
  const air = (more: Partial<Line> = {}): Line => line({
    id: 'air', kind: 'plane', vehicle: 'van', departures: [], alternate: { id: 'brno-airport', place: 'brno-airport', city: 'brno', name: 'Brno airport', at: [0, 0] },
    models: [{ id: 'm', name: 'Plane', price: 18_000_000, maxLoads: 8, maxTonnes: 8.6, emptyTonnes: 0, fastKmh: 370, slowKmh: 370, air: { emptyTonnes: 5, tankKg: 1600, kgPerMinute: 20 } }], ...more,
  });
  const inBrno = (o: LineOrder) => ({ ...o, hire: { ...o.hire, brno: { price: 20_300, meters: 1, lasts: 48 * min } }, items: o.items.map((l) => ({ ...l, stop: 'brno-airport' })) });

  it('speaks of vans and flights', () => {
    expect(page(air())).toMatch(/Buy your first plane.*Loads and fuel together can have 3\.6 t.*let vans bring its loads/s);
    const html = page(air({ carriers: [carrier(null)], orders: [order(1, 'atCustomer'), order(2, 'toStop')] }));
    for (const text of ['Plan a flight', 'Hire 2 vans for €210', 'On a van', 'On the plane']) expect(html).toContain(text);
    expect(html).not.toMatch(/ truck/);
  });

  it('says where it circles, and where it goes then', () => {
    expect(page(air({ carriers: [carrier({ hold: { kind: 'fog', since: now, until: now + 15 * min } })] }))).toMatch(/Circles over West terminal with 2 loads, because there is fog\. Its fuel for waiting lasts until <b>12:15<\/b>\. If the weather is not better by then, it lands at Brno airport/);
    expect(page(air({ carriers: [carrier({ endsAt: 'brno-airport' })] }))).toMatch(/Flies to Brno airport with 2 loads, and not to West terminal/);
  });

  it('brings loads from the other airport, by van or with the next flight', () => {
    const l = air({ carriers: [carrier(null, 'brno-airport')], orders: [inBrno(order(1, 'inStore'))] });
    const html = page(l);
    for (const text of ['Stands at Brno airport. 2 loads wait there', 'The plane has landed at Brno airport. 2 loads have to go from there to', 'Hire 2 vans for €406', 'Or take them along when the plane flies on.']) expect(html).toContain(text);
    expect(page(l, { open: 3 })).toMatch(/Where shall it fly\?.*Loads at Brno airport/s);
    // They are not in Prague, where they began.
    expect(page({ ...l, carriers: [carrier(null)] })).toContain('The store there is empty.');
    expect(firstStep(l)).toBe(5);
  });

  it('cannot leave while it is repaired', () => {
    const html = page(air({ carriers: [{ ...carrier(null), busyUntil: now + 45 * min }] }));
    expect(html).toContain('It is being repaired until 12:45.');
    expect(html).not.toContain('Plan a flight');
  });

  it('asks what to do when an engine is on fire', () => {
    const emergency = { kind: 'engineFire', at: now, decideUntil: now + 2 * min, meters: 100, choices: [{ id: 'back', price: 90_000, lasts: 5 * min, endsAt: 'a' }, { id: 'brno', price: 90_000, lasts: 8 * min, endsAt: 'brno-airport' }, { id: 'goOn', price: 250_000, lasts: 14 * min, endsAt: 'b' }], safe: 'back', chosen: null, goesOnAt: null };
    const html = page(air({ carriers: [carrier({ emergency })] }));
    for (const text of ['An engine of plane 1 is on fire', 'Nobody is hurt', 'Fly back to East terminal', 'Land at Brno airport', 'Go on with one engine', '€2,500', 'Without an answer, it does this: Fly back to East terminal, €900']) expect(html).toContain(text);
  });

  it('has a tab beside the train', () => {
    expect(page({ lines: [line({ carriers: [carrier({})] }), air()] })).toMatch(/aria-current="page"[^>]*>.*Train.*1 train, 1 on the way.*Plane.*no plane yet/s);
  });
});

describe('the way to the first money', () => {
  const at = (carriers: Carrier[], ...orders: LineOrder[]) => firstStep({ carriers, orders });

  it('is lit step by step, and gone after the first order', () => {
    const train = [carrier(null)];
    expect([at([]), at([], order(1, 'inStore')), at(train), at(train, order(1, 'atCustomer')), at(train, order(1, 'toStop')), at(train, order(1, 'atCustomer'), order(2, 'inStore'))]).toEqual([0, 0, 1, 2, 3, 3]);
    expect([at([carrier({})], order(1, 'onCarrier')), at(train, order(1, 'inFarStore')), at(train, order(1, 'toCustomer'))]).toEqual([4, 5, 5]);
    expect(at(train, order(1, 'delivered', { state: 'done' }), order(2, 'atCustomer'))).toBeNull();
    // Giving an order back teaches nothing.
    expect(at(train, order(1, 'atCustomer', { state: 'givenBack', items: [] }))).toBe(1);
  });

  it('stands on the page', () => {
    expect(page(line())).toMatch(/aria-current="step"><b>1<\/b>Buy a train/);
    expect(page(line({ carriers: [carrier(null)], orders: [order(1, 'delivered', { state: 'done', paid: 1 })] }))).not.toContain('first-trip');
  });
});

describe('loading a train', () => {
  const l = line({ carriers: [carrier(null)], orders: [order(1, 'inStore'), order(2, 'toStop'), order(3, 'atCustomer')] });

  it('shows four trains that one can still catch, and what is there by then', () => {
    const html = page(l, { open: 3 });
    expect(html.match(/type="radio"/g)).toHaveLength(4);
    // The first departure is closed already.
    expect(html).toContain('Plan it within 13 min');
    expect(html).toContain('4 loads here by then');
    expect(html).toMatch(/2 still on a truck, here by .*2 still at the customer.*Not here yet/s);
  });

  it('is not possible while the train is away', () => {
    expect(page(line({ carriers: [carrier({})] }), { open: 3 })).not.toContain('When does it leave?');
  });

  it('draws a wagon for each load, and a dashed one for what is still on a truck', () => {
    const html = renderToStaticMarkup(<TrainPicture paint={{ main: '#0f0', second: '#fff' }} loads={[{ cargo: 'paper', isComing: false }, { cargo: 'paper', isComing: true }]} wagons={5} />);
    expect(html.match(/class="wagon"/g)).toHaveLength(2);
    expect(html.match(/class="wagon is-free"/g)).toHaveLength(3);
    expect(html).toContain('It is still on a truck.');
    expect(html).not.toContain('Click to take it off');
  });
});
