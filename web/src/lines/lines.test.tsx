import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Truck } from '../api';
import type { Carrier, CarrierTrip, Line, LineOrder, LineQuote } from './api';
import { firstStep } from './FirstTrip';
import { CarrierDetails } from './CarrierDetails';
import { CarrierPanel, isWhole } from './CarrierPanel';
import { GoOnPart } from './GoOnPart';
import { LineFreight } from './LineFreight';
import { TrainPicture } from './TrainPicture';

// What the tests say about the time of day holds only on this day: on every other one, the page writes the weekday, too.
vi.useFakeTimers({ toFake: ['Date'], now: new Date(2027, 0, 1, 12) });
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
const plain = (html: string) => html.replace(/<svg.*?<\/svg>/gs, '');
const company = { name: 'Novák Trans', main: '#00ff00', second: '#ffffff' };
/** The orders of a line in Freight. */
const freight = (l: Line, chosen?: number) => plain(renderToStaticMarkup(<LineFreight lines={{ lines: [l] }} line={l} chosen={chosen} fleet={[] as Truck[]} now={now} tabs={null} />));
/** One carrier in Vehicles, and the page where it is loaded. */
const own = (l: Line, c = l.carriers[0]!) => plain(renderToStaticMarkup(<CarrierDetails line={l} carrier={c} company={company} balance={1} now={now} onSay={() => {}} />));
const load = (l: Line) => plain(renderToStaticMarkup(<CarrierPanel address={{ panel: 'trucks', carrier: 3, isLoad: true }} line={l} carrier={l.carriers[0]!} company={company} balance={1} now={now} hourAt={() => 12} />));

describe('the orders of a line', () => {
  it('hires trucks for the loads that wait, at both ends', () => {
    const html = freight(line({ carriers: [carrier(null)], orders: [order(1, 'atCustomer'), order(2, 'inFarStore')] }));
    for (const text of ['Hire 2 trucks for €210', 'Only one, €105', 'to go to East terminal', 'Hire 2 trucks for €400', 'Give this order back']) expect(html).toContain(text);
    // Only an order without any moving load can go back.
    expect(html.match(/Give this order back/g)).toHaveLength(1);
  });

  it('shows what an order has paid', () => {
    expect(freight(line({ orders: [order(1, 'delivered', { state: 'done', paid: 355_000, penalty: 89_000 })] }))).toMatch(/1 finished order.*€3,550.*€890 less because it was late/s);
  });
});

describe('a train in Vehicles', () => {
  it('has the name, the state and the next step on top, as a truck', () => {
    const at = (...orders: LineOrder[]) => own(line({ carriers: [carrier(null)], orders, offers: [order(9, 'atCustomer', { state: 'open', items: [] })] }));
    expect(at()).toMatch(/Train 1 <small>Locomotive.*Stands at East terminal\. Nothing waits at the terminal\..*Show on the map.*Ride along/s);
    // Without loads: first an order, and an empty trip is small.
    expect(at()).toMatch(/class="action"[^>]*href="\/freight\/train"[^>]*>Choose from 1 train order/);
    expect(at()).toMatch(/class="quiet"[^>]*>Drive empty/);
    expect(at(order(1, 'atCustomer'))).toMatch(/class="action"[^>]*>Bring the loads/);
    // With something in the store it can be loaded, and with something on its way, too.
    expect(at(order(1, 'inStore'))).toMatch(/class="action"[^>]*href="\/trucks\/train-3\/load"[^>]*>Load this train/);
    expect(at(order(1, 'inStore'))).not.toContain('Drive empty');
    expect(at(order(1, 'toStop'))).toMatch(/class="plain"[^>]*href="\/trucks\/train-3\/load"[^>]*>Load train 1/);
  });

  it('shows its trip, what is on board, and what it can do', () => {
    const html = own(line({ carriers: [carrier({ loads: [11, 12] })], orders: [order(1, 'onCarrier'), order(2, 'inStore')] }));
    for (const text of ['West terminal', 'from East terminal, with 2 loads', '33 percent', 'Paper, 2 loads of 16 t', '12:20, in 20 min', '€2,240', '60 to 90 km/h', '20 wagons']) expect(html).toContain(text);
    expect(html).not.toContain('Cancel this trip');
    expect(html).not.toMatch(/class="(action|quiet)"/);
  });

  it('gives the money back before the departure', () => {
    const html = own(line({ carriers: [carrier({ state: 'planned', departsAt: now + 5 * min })], orders: [order(1, 'toStop')] }));
    expect(html).toMatch(/Leaves by itself.*12:05, in 5 min.*Cancel this trip, €2,240 back/s);
    expect(html).toContain('2 of the loads are still on their way to the train.');
  });

  it('says from when it can be loaded again while it is unloaded', () => {
    expect(own(line({ carriers: [carrier({ parts: [{ startsAt: now - 10 * min, endsAt: now - min, fromMeters: 0, toMeters: 695_000 }] })] }))).toContain('It is at West terminal and is being unloaded. You can load it again from 12:20.');
  });

  it('asks what to do after a breakdown', () => {
    const emergency = { kind: 'locomotive', at: now - min, decideUntil: now + 4 * min, meters: 200_000, choices: [{ id: 'wait', price: 40_000, lasts: 8 * min }, { id: 'hire', price: 180_000, lasts: 2 * min }], safe: 'wait', chosen: null, goesOnAt: null };
    const l = line({ carriers: [carrier({ emergency })] });
    for (const html of [own(l), freight(l)]) {
      for (const text of ['Train 1 has broken down', '200 km from East terminal', 'Wait for the repair', 'It goes on in 2 min', '€1,800', 'You have 4 min to decide', 'Without an answer, it waits for the repair, and that costs €400.']) expect(html).toContain(text);
    }
    expect(own(line({ carriers: [carrier({ emergency: { ...emergency, chosen: 'hire', goesOnAt: now + min } })] }))).not.toContain('What shall it do?');
  });
});

describe('a plane', () => {
  const air = (more: Partial<Line> = {}): Line => line({
    id: 'air', kind: 'plane', vehicle: 'van', departures: [], alternate: { id: 'brno-airport', place: 'brno-airport', city: 'brno', name: 'Brno airport', at: [0, 0] },
    models: [{ id: 'm', name: 'Plane', price: 18_000_000, maxLoads: 8, maxTonnes: 8.6, emptyTonnes: 0, fastKmh: 370, slowKmh: 370, air: { emptyTonnes: 5, tankKg: 1600, kgPerMinute: 20 } }], ...more,
  });
  const inBrno = (o: LineOrder) => ({ ...o, hire: { ...o.hire, brno: { price: 20_300, meters: 1, lasts: 48 * min } }, items: o.items.map((l) => ({ ...l, stop: 'brno-airport' })) });

  it('speaks of vans and flights', () => {
    const l = air({ carriers: [carrier(null)], orders: [order(1, 'atCustomer'), order(2, 'inStore')] });
    for (const text of ['Hire 2 vans for €210', 'On a van', 'On the plane', 'Plan a flight']) expect(freight(l)).toContain(text);
    expect(own(l)).toMatch(/class="action"[^>]*>Plan a flight/);
    for (const html of [freight(l), own(l)]) expect(html).not.toMatch(/ truck/);
  });

  it('says where it circles, and where it goes then', () => {
    expect(own(air({ carriers: [carrier({ hold: { kind: 'fog', since: now, until: now + 15 * min } })] }))).toContain('It circles over West terminal, because there is fog. Its fuel for waiting lasts until 12:15. If the weather is not better by then, it lands at Brno airport.');
    expect(own(air({ carriers: [carrier({ endsAt: 'brno-airport' })] }))).toContain('It goes to Brno airport, and not to West terminal.');
  });

  it('brings loads from the other airport, by van or with the next flight', () => {
    const l = air({ carriers: [carrier(null, 'brno-airport')], orders: [inBrno(order(1, 'inStore'))] });
    expect(own(l)).toContain('Stands at Brno airport. 2 loads wait beside it.');
    for (const text of ['The plane has landed at Brno airport. 2 loads have to go from there to', 'Hire 2 vans for €406', 'Or take them along when the plane flies on.']) expect(freight(l)).toContain(text);
    expect(load(l)).toMatch(/Where shall it fly\?.*Loads at Brno airport/s);
    // They are not in Prague, where they began.
    expect(own({ ...l, carriers: [carrier(null)] })).toContain('Nothing waits at the airport.');
    expect(firstStep(l)).toBe(5);
  });

  it('cannot leave while it is repaired', () => {
    const html = own(air({ carriers: [{ ...carrier(null), busyUntil: now + 45 * min }] }));
    expect(html).toContain('It is being repaired until 12:45.');
    expect(html).not.toMatch(/Plan a flight|Fly empty/);
  });

  it('asks what to do when an engine is on fire', () => {
    const emergency = { kind: 'engineFire', at: now, decideUntil: now + 2 * min, meters: 100, choices: [{ id: 'back', price: 90_000, lasts: 5 * min, endsAt: 'a' }, { id: 'brno', price: 90_000, lasts: 8 * min, endsAt: 'brno-airport' }, { id: 'goOn', price: 250_000, lasts: 14 * min, endsAt: 'b' }], safe: 'back', chosen: null, goesOnAt: null };
    const html = own(air({ carriers: [carrier({ emergency })] }));
    for (const text of ['An engine of plane 1 is on fire', 'Nobody is hurt', 'Fly back to East terminal', 'Land at Brno airport', 'Go on with one engine', '€2,500', 'Without an answer, it does this: Fly back to East terminal, €900']) expect(html).toContain(text);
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

  it('stands above the orders', () => {
    expect(freight(line())).toMatch(/aria-current="step"><b>1<\/b>Buy a train/);
    expect(freight(line({ carriers: [carrier(null)], orders: [order(1, 'delivered', { state: 'done', paid: 1 })] }))).not.toContain('first-trip');
  });
});

describe('loading a train', () => {
  const l = line({ carriers: [carrier(null)], orders: [order(1, 'inStore'), order(2, 'toStop'), order(3, 'atCustomer')] });

  it('shows four trains that one can still catch, and what is there by then', () => {
    const html = load(l);
    expect(html.match(/type="radio"/g)).toHaveLength(4);
    // The first departure is closed already.
    expect(html).toContain('Plan it within 13 min');
    expect(html).toContain('4 loads here by then');
    expect(html).toMatch(/2 still on a truck, here by .*2 still at the customer.*Not here yet/s);
  });

  it('is not possible while the train is away', () => {
    expect([carrier({}), carrier(null)].map((c) => isWhole({ panel: 'trucks', isLoad: true }, c))).toEqual([false, true]);
  });

  it('lets hired trucks go on at the goal, and says what that costs beside the price', () => {
    const html = (goOn: LineQuote['goOn'], kind: Line['kind'] = 'train') => renderToStaticMarkup(<GoOnPart line={line({ kind, vehicle: kind === 'plane' ? 'van' : 'truck' })} quote={{ goOn } as LineQuote} onChange={() => {}} />);
    expect(html({ isOn: true, loads: 12, price: 96_000 })).toMatch(/aria-checked="true".*Hired trucks go on by themselves.*They bring 12 loads to the customers.*€960 then, and it is not in the price of this trip/s);
    expect(html({ isOn: false, loads: 1, price: 8_000 }, 'plane')).toMatch(/aria-checked="false".*Hired vans.*1 load waits in the store there until you send vans\. Hired ones would cost €80/s);
    expect([html({ isOn: true, loads: 0, price: 0 }), html(undefined)]).toEqual(['', '']);
  });

  it('draws a wagon for each load, and a dashed one for what is still on a truck', () => {
    const html = renderToStaticMarkup(<TrainPicture paint={{ main: '#0f0', second: '#fff' }} loads={[{ cargo: 'paper', isComing: false }, { cargo: 'paper', isComing: true }]} wagons={5} />);
    expect(html.match(/class="wagon"/g)).toHaveLength(2);
    expect(html.match(/class="wagon is-free"/g)).toHaveLength(3);
    expect(html).toContain('It is still on a truck.');
    expect(html).not.toContain('Click to take it off');
  });
});
