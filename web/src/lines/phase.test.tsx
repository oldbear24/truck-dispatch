import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { clock } from '../format';
import type { Carrier, Line, LineQuote } from './api';
import { stagesOf } from './BoardRow';
import { busyText, hoursAt, isIn, leavesAt, seen } from './busy';
import { tripText } from './CarrierTrip';
import { doingOf, signText } from './doing';
import { LossNote } from './LossNote';
import { NextTime } from './NextTime';
import { comesAt, goesOnAt, hasCome, isInAir } from './phase';
import { rideFacts } from './rideWords';
import { modeWhat, ordinal, stayLine, whyItStands } from './stayWords';
import type { LinePart } from './way';

// What the tests say about the time of day holds only on this day: on every other one, the page writes the weekday, too.
vi.useFakeTimers({ toFake: ['Date'], now: new Date(2027, 0, 1, 12) });
const t0 = new Date(2027, 0, 1, 12, 0).getTime();
const min = 60_000;
const stay = { kind: 'queue', where: 'Prague Airport' };
const part = (phase: string, from: number, to: number, more: Partial<LinePart> = {}): LinePart => ({ phase, startsAt: t0 + from * min, endsAt: t0 + to * min, fromMeters: 0, toMeters: 0, ...more });
const parts = [
  part('boarding', -8, -2), part('taxiOut', -2, 0), part('queue', 0, 1, { before: 2, stay }), part('queue', 1, 3, { before: 1, stay }),
  part('takeOff', 3, 4), part('climb', 4, 6), part('cruise', 6, 20, { toMeters: 210_000 }), part('descent', 20, 22), part('holding', 22, 24, { stay: { kind: 'holding', where: 'Vienna Airport' } }),
  part('approach', 24, 25), part('landing', 25, 26), part('taxiIn', 26, 28), part('unloading', 28, 34),
];
const line = { id: 'air', kind: 'plane', meters: 250_000, stops: [{ id: 'a', name: 'Prague Airport', city: 'prague' }, { id: 'b', name: 'Vienna Airport', city: 'vienna' }], orders: [], offers: [], carriers: [], models: [] } as unknown as Line;
const plane = (p: readonly LinePart[] = parts) => ({ id: 1, number: 1, model: 'air_0', stop: null, trip: { id: 1, from: 'a', to: 'b', departsAt: t0, arrivesAt: t0 + 34 * min, state: 'underway', loads: [7], cost: 1, parts: p, emergency: null } }) as unknown as Carrier;
const at = (m: number) => doingOf(line, plane(), t0 + m * min).state;

describe('the phases of a flight', () => {
  it('say in a few words what it does, from the loading to the unloading', () => {
    expect([-5, -1, 0.5, 2, 3.5, 5, 10, 21, 23, 24.5, 25.5, 27, 30].map(at)).toEqual([
      'Is loaded at Prague Airport', 'Drives to the runway', 'Third in line for the take-off', 'Second in line for the take-off', 'Takes off at Prague Airport',
      'Climbs, on its way to Vienna Airport', 'Flies to Vienna Airport', 'Comes down to Vienna Airport', 'Flies in circles before Vienna Airport until the runway is free',
      'Will land soon at Vienna Airport', 'Lands at Vienna Airport', 'Drives to its place at Vienna Airport', 'Is unloaded at Vienna Airport',
    ]);
  });

  it('tell when a wait is over, also if the queue moves in between', () => {
    expect(goesOnAt(parts, t0 + 0.5 * min)).toBe(t0 + 3 * min);
    expect(tripText(line, plane(), t0 + 0.5 * min)).toBe(`It takes off at ${clock(t0 + 3 * min)}.`);
    expect(tripText(line, plane(), t0 + 10 * min)).toBeUndefined();
    expect(tripText(line, plane(), t0 + 27 * min)).toMatch(/^It is at Vienna Airport and is being unloaded/);
  });

  it('are said in the ride, too, and while it flies the distance', () => {
    const way = (m: number) => rideFacts(plane(), line, t0 + m * min, 4, null).way;
    expect([-1, 0.5, 5].map(way)).toEqual(['Drives to the runway', `Third in line for the take-off, until ${clock(t0 + 3 * min)}`, 'Climbs, on its way to Vienna Airport']);
    expect(way(10)).toMatch(/^\d+ km to Vienna Airport, there at/);
  });

  it('say that a plane with an engine fire lands first, until it is on the ground, and why the others wait', () => {
    const fire = plane([part('cruise', 0, 5), part('landsFirst', 5, 7), part('approach', 7, 8), part('landing', 8, 9), part('taxiIn', 9, 10), part('unloading', 10, 20)]);
    const say = (m: number) => doingOf(line, fire, t0 + m * min).state;
    expect([6, 7.5, 8.5].map(say)).toEqual(Array(3).fill('Lands first, because of the engine fire'));
    expect([say(9.5), rideFacts(fire, line, t0 + 6 * min, 4, null).way, isInAir(fire.trip!.parts, t0 + 6 * min)]).toEqual(['Drives to its place at Vienna Airport', 'Lands first, because of the engine fire', true]);
    const waits = (kind: string, by: object) => doingOf(line, plane([part(kind, 0, 5, { before: 1, stay: { kind, where: 'Vienna Airport', by: { id: 'trip-4', kind: 'plane', isPlayer: true, ...by } } })]), t0 + min).state;
    expect([waits('queue', { landsFirst: true }), waits('queue', {}), waits('holding', { landsFirst: true }), waits('holding', {})]).toEqual([
      'Waits, because a plane with an engine fire lands first', 'Second in line for the take-off', 'Flies in circles, because a plane with an engine fire lands first', 'Flies in circles before Vienna Airport until the runway is free',
    ]);
  });

  it('never show an empty line or a name from the code for something that the page does not know', () => {
    const odd = (more: Partial<LinePart> = {}) => plane([part('somethingNew', -5, 20, { toMeters: 100_000, ...more })]);
    const train = { ...line, kind: 'train' } as Line;
    const rows = [[line, odd()], [train, odd()], [line, odd({ stay: { kind: 'somethingNew', where: '' } })], [train, odd({ stay: { kind: 'somethingNew', where: 'Riesa' } })], [line, odd({ toMeters: 0 })]] as const;
    const all = rows.flatMap(([l, c]) => [-1, 5].flatMap((m) => [doingOf(l, c, t0 + m * min).state, rideFacts(c, l, t0 + m * min, 4, null).way, signText(l, c, t0 + m * min)]));
    for (const text of all) { expect(text).toMatch(/^[A-Z0-9].{7,}/); expect(text).not.toMatch(/somethingNew|undefined|null|\s$/); }
    expect(rows.map(([l, c]) => doingOf(l, c, t0 + 5 * min).state)).toEqual(['Flies to Vienna Airport', 'On its way to Vienna Airport', 'Waits for a moment', 'Waits near Riesa', 'Flies to Vienna Airport']);
  });

  it('say the same in the ride when it waits for a decision: a plane never stands in the air', () => {
    const waits = plane([part('emergency', 0, 9, { fromMeters: 100_000, toMeters: 100_000 })]);
    waits.trip!.emergency = { kind: 'engineFire', at: t0, chosen: null, choices: [], goesOnAt: null } as unknown as NonNullable<Carrier['trip']>['emergency'];
    expect(rideFacts(waits, line, t0 + min, 4, null).way).toBe('Flies in circles on its way to Vienna Airport');
    expect(rideFacts(waits, line, t0 + min, 4, null).way).toBe(doingOf(line, waits, t0 + min).state);
  });

  it('look for the moment when it really moves, also if a night at anchor comes in between', () => {
    const wait = { stay: { kind: 'oncoming', where: 'Coswig' } };
    const night = [part('drive', 0, 5), part('oncoming', 5, 7, wait), part('anchor', 7, 15), part('oncoming', 15, 16, wait), part('drive', 16, 30), part('oncoming', 30, 31, wait), part('drive', 31, 40)];
    expect([6, 10, 15.5, 30.5].map((m) => goesOnAt(night, t0 + m * min))).toEqual([16, 16, 16, 31].map((m) => t0 + m * min));
    const boat = { ...line, kind: 'boat' } as Line;
    expect([6, 10].map((m) => [doingOf(boat, plane(night), t0 + m * min).state, tripText(boat, plane(night), t0 + m * min)])).toEqual([
      ['Lets another boat pass in the narrow bend near Coswig', `It goes on at ${clock(t0 + 16 * min)}.`], ['Lies at anchor for the night', `It goes on at ${clock(t0 + 16 * min)}.`],
    ]);
  });

  it('know that a plane in the queue is not in the air, and that it has come before it is unloaded', () => {
    expect([comesAt(parts), hasCome(parts, t0 + 25.5 * min), hasCome(parts, t0 + 26 * min)]).toEqual([t0 + 26 * min, false, true]);
    expect([0.5, 3.5, 23, 27].map((m) => isInAir(parts, t0 + m * min))).toEqual([false, true, true, false]);
    expect(stagesOf({ parts, departsAt: t0, arrivesAt: t0 + 34 * min, loads: [7] }).at(-1)).toEqual({ look: 'work', startsAt: t0 + 26 * min, endsAt: t0 + 34 * min });
  });

  it('are not there with an older server, and nothing is promised', () => {
    const old = [{ startsAt: t0, endsAt: t0 + 26 * min, fromMeters: 0, toMeters: 250_000 }];
    const say = (m: number) => [doingOf(line, plane(old), t0 + m * min).state, tripText(line, plane(old), t0 + m * min)];
    expect(say(5)).toEqual(['Flies to Vienna Airport', undefined]);
    expect(say(30)[0]).toBe('Is unloaded at Vienna Airport');
    expect(doingOf(line, plane(old), t0 - min).state).toBe(`Leaves Prague Airport at ${clock(t0)}`);
    expect([isInAir(old, t0 + min), isInAir(old, t0 + 27 * min)]).toEqual([true, false]);
  });
});

describe('a wait for others', () => {
  it('says for whom', () => {
    const by = (kind: string, isPlayer = false) => ({ id: 'x', kind, isPlayer });
    expect(whyItStands({ kind: 'passing', where: 'Dresden', by: by('passenger') })).toBe('Lets a passenger train pass near Dresden');
    expect(whyItStands({ kind: 'passing', where: 'Dresden', by: by('train', true) })).toBe('Lets a train of another company pass near Dresden');
    expect(whyItStands({ kind: 'ahead', where: 'Riesa', by: by('freight') })).toBe('Waits near Riesa, because a slower freight train is in front of it');
    expect(whyItStands({ kind: 'ahead', where: 'Riesa' })).toBe('Waits near Riesa, because a slower train is in front of it');
    expect(whyItStands({ kind: 'oncoming', where: 'Coswig', by: by('boat', true) })).toBe('Lets a boat of another company pass in the narrow bend near Coswig');
    expect([0, 1, 4, undefined].map((before) => whyItStands({ kind: 'queue', where: '', before }))).toEqual(['Waits until the runway is free', 'Waits until another plane has taken off', 'Waits until 4 other planes have taken off', 'Waits in the queue for the take-off']);
    expect(stayLine({ kind: 'berth', where: 'Děčín port', meters: 0, lasts: 2 * min, price: 0, startsAt: t0, by: null })).toBe('Waits for a free crane at Děčín port: 2 min from 12:00');
    expect([ordinal(3), ordinal(11)]).toEqual(['Third', 'Number 11']);
  });

  it('changes what a slot of a train means only with the server that knows the others', () => {
    expect([modeWhat('train', 'express', false), modeWhat('train', 'express', true)]).toEqual(['No other train passes it.', 'Faster trains pass it while both drive.']);
    expect(modeWhat('plane', 'usual', true)).toBe(modeWhat('plane', 'usual', false));
  });
});

describe('the busy hours', () => {
  const hours = [0.2, 0.7, 0.05].map((share, i) => ({ startsAt: t0 + i * 15 * min, where: 'a', share }));
  it('name the best and the worst one', () => {
    expect(busyText(hours)).toBe('Busiest from 12:15, quietest from 12:30.');
    expect(busyText(hours.map((h) => ({ ...h, share: h.share / 10 })))).toBe('It is quiet all the time.');
    expect(busyText(hours.map((h, i) => ({ ...h, share: 0.5 + i / 50 })))).toBe('It is the same all the time.');
    expect(hoursAt([...hours.toReversed(), { ...hours[0]!, where: 'b' }], 'a')).toEqual(hours);
    expect([0, 1, 2].map((i) => isIn(hours, i, t0 + 15 * min))).toEqual([false, true, false]);
  });

  it('say when it really leaves, after the ice and the queue', () => {
    const wait = (kind: string, from: number, lasts: number) => ({ kind, where: 'x', meters: 0, price: 0, startsAt: t0 + from * min, lasts: lasts * min });
    const quote = (stays: object[]) => ({ departsAt: t0, way: { stays } }) as unknown as LineQuote;
    expect(leavesAt(quote([wait('ice', 0, 2), wait('queue', 2, 1), wait('holding', 20, 3)]))).toBe(t0 + 3 * min);
    expect([leavesAt(quote([wait('passing', 20, 3)])), leavesAt({ departsAt: t0 } as LineQuote), leavesAt(quote([{ kind: 'queue', where: 'x', meters: 0, lasts: min, price: 0 }]))]).toEqual([t0, t0, t0]);
  });

  it('send and offer nothing that an older server does not know', () => {
    expect([seen({ arrivesAt: 5 }), seen({ arrivesAt: 5, nextAt: null })]).toEqual([{}, { arrivesAt: 5 }]);
    const html = (nextAt?: number | null) => renderToStaticMarkup(<NextTime quote={{ nextAt } as LineQuote} onChoose={() => {}} />);
    expect([html(), html(null), html(t0)]).toEqual(['', '', expect.stringContaining('Leave at 12:00')]);
  });
});

describe('a trip that loses money', () => {
  const say = (result?: LineQuote['result'], why: string | null = null) => renderToStaticMarkup(<LossNote quote={{ result, why } as LineQuote} />);
  it('says so before one leaves, and what would help', () => {
    expect(say({ earns: -42_000, wear: 40_000, moreLoads: 5 })).toContain('This trip loses €420. With 5 more loads, it would earn something.');
    expect(say({ earns: -42_000, wear: 40_000, moreLoads: 1 })).toContain('With 1 more load,');
    expect(say({ earns: -42_000, wear: 40_000, moreLoads: null })).toContain('There is no room for enough loads like these.');
  });
  it('says nothing if it earns something, without a load, beside another problem, or with an older server', () => {
    expect([say({ earns: 0, wear: 1, moreLoads: null }), say(null), say(undefined), say({ earns: -1, wear: 1, moreLoads: 2 }, 'it is full')]).toEqual(['', '', '', '']);
  });
});
