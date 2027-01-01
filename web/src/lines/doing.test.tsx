import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { clock } from '../format';
import type { Carrier, CarrierTrip, Line, LineOrder } from './api';
import { axisFor } from '../board/axis';
import { BoardRow, freeAt, stagesOf } from './BoardRow';
import { CarrierRow } from './CarrierRow';
import { doingOf, signText } from './doing';

const now = new Date('2027-01-01T12:00:00').getTime();
const min = 60_000;
const order = (state: LineOrder['items'][number]['state']): LineOrder => ({
  id: 1, from: 'a', to: 'b', fromPlace: 'x', toPlace: 'y', cargo: 'paper', loads: 2, tonnes: 16, pay: 444_000, expiresAt: now + 50 * min, dueMs: 120 * min, dueAt: now + 90 * min, state: 'taken', giveBackFee: 1, paid: null, penalty: null,
  hire: { first: { price: 1, meters: 1, lasts: 1 }, last: { price: 1, meters: 1, lasts: 1 } }, items: [1, 2].map((id) => ({ id, state, by: null, freightId: null, carrier: null, arrivesAt: state === 'toStop' ? now + 5 * min : null })),
}) as unknown as LineOrder;
const line = (more: Partial<Line> = {}): Line => ({ id: 'rail', kind: 'train', meters: 695_000, points: [], closesMs: 0, departures: [], models: [], carriers: [], offers: [], orders: [], stops: [{ id: 'a', place: 'a', city: 'prague', name: 'East terminal', at: [0, 0] }, { id: 'b', place: 'b', city: 'hamburg', name: 'West terminal', at: [1, 1] }], ...more });
const carrier = (trip: Partial<CarrierTrip> | null, more: Partial<Carrier> = {}): Carrier => ({ id: 7, number: 2, model: 'm', name: null, stop: trip ? null : 'a', busyUntil: null, trip: trip && { id: 9, from: 'a', to: 'b', state: 'underway', departsAt: now - 30 * min, arrivesAt: now + 30 * min, loads: [1, 2], tonnes: 32, cost: 1, emergency: null, parts: [{ startsAt: now - 30 * min, endsAt: now + 30 * min, fromMeters: 0, toMeters: 695_000 }], ...trip }, ...more }) as Carrier;

describe('what a train, a plane or a boat does', () => {
  it('is said as for a truck while it is on its way', () => {
    expect(doingOf(line(), carrier({}), now)).toMatchObject({ when: clock(now + 30 * min), state: 'On its way to West terminal', cargo: '2 loads', share: 0.5, next: null });
    expect(doingOf(line({ kind: 'plane' }), carrier({ loads: [] }), now)).toMatchObject({ state: 'Flies to West terminal', cargo: 'Empty' });
    expect(doingOf(line(), carrier({ departsAt: now + 10 * min }), now)).toMatchObject({ when: clock(now + 10 * min), share: null });
  });
  it('is the same on the map, also away from its line', () => {
    const air = line({ kind: 'plane', alternate: { id: 'c', place: 'c', city: 'brno', name: 'Brno Airport', at: [0, 1] } });
    const waits = { kind: 'locomotive', at: now, chosen: null, choices: [], goesOnAt: null } as unknown as CarrierTrip['emergency'];
    const say = (l: Line, trip: Partial<CarrierTrip> | null, more: Partial<Carrier> = {}) => signText(l, carrier(trip, more), now);
    expect([say(line(), null), say(line(), {}), say(line(), {}, { name: 'Klara' })]).toEqual(['Train 2: Stands at East terminal', 'Train 2: On its way to West terminal', 'Klara: On its way to West terminal']);
    expect([say(air, { endsAt: 'c' }), say(air, null, { stop: 'c' }), say(air, { hold: { kind: 'fog', since: now, until: now + min } })]).toEqual(['Plane 2: Flies to Brno Airport', 'Plane 2: Stands at Brno Airport', 'Plane 2: Waits before West terminal']);
    expect([say(line(), { emergency: waits }), say(air, { emergency: waits })]).toEqual(['Train 2: Stands on its way to West terminal', 'Plane 2: Flies in circles on its way to West terminal']);
  });
  it('has one next step while it stands: first what waits beside it, then the loads at the customer, then a new order', () => {
    const c = carrier(null);
    expect(doingOf(line({ orders: [order('inStore')] }), c, now)).toMatchObject({ when: 'Ready', cargo: '2 loads wait beside it', next: { text: 'Load this train', to: { panel: 'trucks', carrier: 7, isLoad: true } } });
    expect(doingOf(line({ orders: [order('atCustomer')] }), c, now).next).toMatchObject({ text: 'Bring the loads', to: { panel: 'freight', line: 'rail' } });
    expect(doingOf(line({ offers: [order('atCustomer')] }), c, now).next).toMatchObject({ text: 'Choose from 1 train order', isMain: false });
    expect(doingOf(line({ orders: [order('toStop')] }), c, now)).toMatchObject({ cargo: '2 loads are on the way to it', next: null });
  });
  it('asks nothing while it is unloaded', () => expect(doingOf(line({ orders: [order('inStore')] }), carrier(null, { busyUntil: now + 8 * min }), now)).toMatchObject({ when: clock(now + 8 * min), state: 'Is unloaded at East terminal', next: null }));
  it('comes first when it waits for a decision', () => {
    const broken = carrier({ emergency: { kind: 'locomotive', at: now, chosen: null, choices: [], goesOnAt: null } as unknown as CarrierTrip['emergency'] });
    expect(doingOf(line(), broken, now)).toMatchObject({ when: 'Needs you', isBad: true, rank: 0, next: { text: 'Decide what to do' } });
    const html = renderToStaticMarkup(<ul><CarrierRow line={line()} carrier={broken} now={now} /></ul>);
    expect(html).toContain('when is-bad');
    expect(html).toContain('Train 2');
  });
});

describe('a row on the board', () => {
  const trip = { loads: [1], departsAt: 0, arrivesAt: 110, parts: [{ startsAt: 0, endsAt: 40, fromMeters: 0, toMeters: 10 }, { startsAt: 40, endsAt: 60, fromMeters: 10, toMeters: 10 }, { startsAt: 60, endsAt: 100, fromMeters: 10, toMeters: 30 }] } as unknown as CarrierTrip;
  it('has the trip with its stops, and the time in which the loads come off', () => {
    expect(stagesOf(trip).map((p) => [p.look, p.startsAt, p.endsAt])).toEqual([['drive', 0, 40], ['break', 40, 60], ['drive', 60, 100], ['work', 100, 110]]);
    expect(stagesOf({ ...trip, loads: [] })[0]!.look).toBe('empty');
  });
  it('reaches until it is free again', () => {
    expect(freeAt(carrier({}))).toBe(now + 30 * min);
    expect(freeAt(carrier(null, { busyUntil: now + 5 }))).toBe(now + 5);
  });
  it('leads to its page, and says what is next', () => {
    const html = renderToStaticMarkup(<ul><BoardRow line={line({ orders: [order('inStore')] })} carrier={carrier(null)} axis={axisFor([now], now, 60)} now={now} /></ul>);
    expect(html).toContain('Hired crew');
    expect(html).toContain('Load this train');
    expect(renderToStaticMarkup(<ul><BoardRow line={line()} carrier={carrier({})} axis={axisFor([now + 90 * min], now, 90)} now={now} /></ul>)).toContain('West terminal');
  });
});
