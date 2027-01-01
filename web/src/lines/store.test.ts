import { describe, expect, it } from 'vitest';
import type { Carrier, CarrierTrip, Emergency, Line, LineLoad, LineOrder } from './api';
import { lineName, whatText } from '../panels/Bank';
import { chosenLoads, countBy, fill, loadsBy, pilesAt, rowsOf } from './store';
import { countsOf, lastAt, lineNews, questions } from './words';

const load = (id: number, state: LineLoad['state'], more: Partial<LineLoad> = {}): LineLoad => ({ id, state, by: null, freightId: null, carrier: null, arrivesAt: null, ...more });
const order = (id: number, dueAt: number, items: LineLoad[], more: Partial<LineOrder> = {}): LineOrder => ({ id, from: 'a', to: 'b', fromPlace: 'x', toPlace: 'y', cargo: 'paper', loads: items.length, tonnes: 20, pay: 500_000, expiresAt: 0, dueMs: 0, dueAt, state: 'taken', hire: { first: { price: 1, meters: 1, lasts: 1 }, last: { price: 1, meters: 1, lasts: 1 } }, giveBackFee: 0, items, paid: null, penalty: null, ...more });
const orders = [
  order(1, 900, [load(11, 'inStore'), load(12, 'toStop', { arrivesAt: 50 }), load(13, 'toStop', { arrivesAt: 20 }), load(14, 'atCustomer')]),
  order(2, 500, [load(21, 'inStore'), load(22, 'inStore'), load(23, 'toStop', { arrivesAt: 10, carrier: 7 }), load(24, 'onCarrier', { carrier: 7 })]),
  order(3, 100, [load(31, 'inFarStore')]),
  order(4, 100, [load(41, 'inStore')], { from: 'b' }),
  order(5, 100, [load(51, 'delivered')], { state: 'done' }),
];

describe('the loads for a train', () => {
  const piles = pilesAt({ orders }, 'a');

  it('are those of this stop that no other train has, the most urgent first', () => {
    expect(piles.map((p) => [p.order.id, p.ready, p.coming.map((c) => c.id), p.waiting])).toEqual([[2, [21, 22], [], 0], [1, [11], [13, 12], 1]]);
  });

  it('are more for a later train', () => {
    expect([10, 20, 50].map((at) => countBy(piles, at))).toEqual([3, 4, 5]);
    expect(loadsBy(piles[1]!, 20)).toEqual([11, 13]);
  });

  it('go along as the player says, and never one that is too late', () => {
    const choice = new Map([[1, 3], [2, 1]]);
    expect(chosenLoads(piles, choice, 50)).toEqual([21, 11, 13, 12]);
    expect(chosenLoads(piles, choice, 0)).toEqual([21, 11]);
  });

  it('fill the wagons', () => {
    const filled = (maxLoads: number, maxTonnes: number) => chosenLoads(piles, fill(piles, { maxLoads, maxTonnes, emptyTonnes: 18 }, 50), 50);
    expect(filled(3, 720)).toEqual([21, 22, 11]);
    expect(filled(20, 720)).toHaveLength(5);
    // Each load has 38 t with its wagon.
    expect(filled(20, 100)).toEqual([21, 22]);
  });
});

describe('the offers of a stop', () => {
  const offer = (id: number, from = 'a') => order(id, 0, [], { state: 'open', from });
  const line = (offers: LineOrder[], mine: LineOrder[] = []) => ({ offers, orders: mine });
  const first = rowsOf([], line([offer(7), offer(8), offer(9), offer(5, 'b')]), 'a');

  it('stay in their places when one is taken and another one comes', () => {
    expect(first.map((o) => o.id)).toEqual([7, 8, 9]);
    const after = rowsOf(first, line([offer(6), offer(8), offer(9)], [{ ...offer(7), state: 'taken' }]), 'a');
    expect(after.map((o) => o.id)).toEqual([7, 8, 9, 6]);
  });

  it('go when they are over, or when somebody else has them', () => {
    expect(rowsOf(first, line([offer(9)]), 'a').map((o) => o.id)).toEqual([9]);
  });

  it('are the same list if nothing is new', () => {
    const same = [offer(7), offer(8)];
    const rows = rowsOf([], line(same), 'a');
    expect(rowsOf(rows, line(same), 'a')).toBe(rows);
  });
});

describe('what the page says about an order', () => {
  it('counts the loads at each stage, and knows the last truck', () => {
    expect(countsOf(orders[0]!)).toEqual([1, 2, 1, 0, 0, 0, 0]);
    expect([lastAt(orders[0]!, 'toStop'), lastAt(orders[0]!, 'toCustomer')]).toEqual([50, null]);
  });
});

describe('the news of the trains', () => {
  const emergency: Emergency = { kind: 'locomotive', at: 1, decideUntil: 9, meters: 1, choices: [], safe: 'wait', chosen: null, goesOnAt: null };
  const trip = (e: Emergency | null = null) => ({ id: 1, from: 'a', to: 'b', state: 'underway', loads: [1, 2], emergency: e }) as unknown as CarrierTrip;
  const line = (carrier: Partial<Carrier>, list = orders) => [{ id: 'rail', kind: 'train', stops: [{ id: 'a', name: 'Here' }, { id: 'b', name: 'There' }], carriers: [{ id: 3, number: 1, model: 'm', stop: null, trip: null, ...carrier }], orders: list }] as unknown as Line[];

  it('tell once that it has broken down, and count it until the player has decided', () => {
    expect(lineNews(line({ trip: trip() }), line({ trip: trip(emergency) }))).toMatchObject([{ title: 'Train 1 has broken down', isBad: true }]);
    expect(lineNews(line({ trip: trip(emergency) }), line({ trip: trip(emergency) }))).toEqual([]);
    expect(questions(line({ trip: trip(emergency) }))).toHaveLength(1);
    expect(questions(line({ trip: trip({ ...emergency, chosen: 'hire' }) }))).toEqual([]);
  });

  it('tell that it is there, but not when a trip was cancelled', () => {
    expect(lineNews(line({ trip: trip() }), line({ stop: 'b' }))).toMatchObject([{ title: 'Train 1 has arrived', detail: '2 loads are in the store at There now.' }]);
    expect(lineNews(line({ trip: trip() }), line({ stop: 'a' }))).toEqual([]);
  });

  it('tell where a plane has landed, and why it did not take off', () => {
    const plane = (c: Partial<Carrier>) => line(c).map((l) => ({ ...l, kind: 'plane' as const, alternate: { id: 'c', place: 'c', city: 'c', name: 'Elsewhere', at: [0, 0] as [number, number] } }));
    const flying = trip();
    const planned = { ...flying, state: 'planned' as const };
    const last = (endsAt: string, why: NonNullable<Carrier['last']>['why']) => ({ stop: endsAt, last: { from: 'a', to: 'b', endsAt, why, at: 5 } });
    const say = (before: Partial<Carrier>, after: Partial<Carrier>) => lineNews(plane(before), plane(after)).map((n) => `${n.title}: ${n.detail}`);
    expect(say({ trip: flying }, last('c', 'fog'))).toEqual(['Plane 1 has landed at Elsewhere: It could not land at There because of the fog. 2 loads are in the store there now.']);
    expect(say({ trip: flying }, last('a', 'engineFire'))).toEqual(['Plane 1 has landed at Here: One of its engines was on fire on the way. 2 loads are in the store there now.']);
    expect(say({ trip: flying }, last('b', null))).toEqual(['Plane 1 has arrived: 2 loads are in the store at There now.']);
    expect(say({ trip: planned }, last('a', 'stormAtStart'))).toEqual(['Plane 1 could not take off: There is a thunderstorm at Here. You got all your money back, and 2 loads are in the store again.']);
    // The player has cancelled it, and what stands there is about the trip before.
    expect(say({ trip: planned, last: last('a', 'fog').last }, last('a', 'fog'))).toEqual([]);
    expect(say({ trip: flying }, { trip: { ...flying, hold: { kind: 'fog', since: 1, until: 2 } } })[0]).toMatch(/^Plane 1 waits over its goal: There is fog at There\./);
  });

  it('tell what an order has paid', () => {
    const done = orders.map((o) => (o.id === 3 ? { ...o, state: 'done' as const, paid: 480_000 } : o));
    expect(lineNews(line({}), line({}, done))).toMatchObject([{ title: 'An order is done', detail: 'Paper: €4,800' }]);
    expect(lineNews([], line({}, done))).toEqual([]);
  });
});

describe('the bank', () => {
  const name = (kind: string, more: object = {}) => lineName({ kind: kind as 'carrier', amount: -1, ...more });

  it('knows trains from planes', () => {
    expect([name('carrier', { what: 'Air 1' }), name('carrier', { what: 'Rail 1' }), name('line_emergency', { what: 'fog' }), name('line_emergency', { what: 'wait' })]).toEqual(['Plane', 'Locomotive', 'Emergency of the plane', 'Repair or help for the train']);
    expect([name('line_trip', { line: 'air' }), name('hired_truck', { line: 'air' }), name('line_trip', { line: 'rail' }), name('line_trip')]).toEqual(['Flight', 'Hired vans', 'Train trip', 'Trip of your train or plane']);
  });
});

it('says in the bank what an order was about, in words', () => {
  expect(whatText({ kind: 'line_order', what: '10 x building_material' })).toBe('Building material, 10 loads');
  expect(whatText({ kind: 'line_fee', what: '1 x spare_parts' })).toBe('Spare parts, 1 load');
  expect([whatText({ kind: 'school', what: 'Jana: engineDriver' }), whatText({ kind: 'school', what: 'Jana' })]).toEqual(['Jana, engine driver', 'Jana']);
  expect([whatText({ kind: 'line_trip', what: '1 loads' }), whatText({ kind: 'line_trip', what: '3 loads' }), whatText({ kind: 'line_emergency', what: 'unknown' })]).toEqual(['1 load', '3 loads', 'unknown']);
});
