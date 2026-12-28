import { describe, expect, it } from 'vitest';
import type { Dispatcher, Leg, NextLoad, Trip, Truck } from '../api';
import type { Names } from '../names';
import { blocksOf } from './blocks';
import { blockText, freeText, planState, ruleText } from './words';

const names: Names = { city: (id) => ({ prague: 'Prague', kiel: 'Kiel', brno: 'Brno' })[id]!, place: () => undefined };
const legs = [{ fromPlace: 'a', toPlace: 'b', loaded: true }] as Leg[];
const noon = new Date().setHours(12, 0, 0, 0);
const hour = 3_600_000;
const trip = { from: 'prague', to: 'kiel', legs, segments: [], cargo: 'steel', tonnes: 24, departedAt: noon, arrivesAt: noon + hour, dueAt: noon + 2 * hour } as unknown as Trip;
const next = { freightId: 5, from: 'kiel', to: 'brno', legs, cargo: 'bread', tonnes: 2, departsAt: noon + hour, arrivesAt: noon + 3 * hour, dueAt: noon + 2.5 * hour, byDispatcher: true } as NextLoad;
const parked = { cityId: 'prague', placeId: null, trip: null, next: null, own: {}, driver: { id: 1, name: 'You', readyAt: 0 } } as unknown as Truck;

describe('a trip on the board', () => {
  it('says everything in words', () => {
    expect(blocksOf({ ...parked, cityId: null, trip, next }).map((b) => blockText(b, names))).toEqual([
      'Now to Kiel, Steel, 24 t, 12:00 to 13:00',
      'Next load to Brno, Bread, 2 t, 13:00 to 15:00, 30 min late, booked by the dispatcher',
    ]);
  });
});

describe('free time', () => {
  it('starts where and when the plan ends', () => {
    expect(freeText({ ...parked, cityId: null, trip }, names, noon)).toEqual({ at: noon + hour, text: 'Waits in Kiel from 13:00', isBad: false });
    expect(freeText({ ...parked, cityId: null, trip, next }, names, noon).text).toBe('Waits in Brno from 15:00');
  });

  it('starts now for a parked vehicle, which may need a driver first', () => {
    expect(freeText(parked, names, noon)).toEqual({ at: noon, text: 'Ready in Prague', isBad: false });
    expect(freeText({ ...parked, driver: { id: 1, name: 'Marta', readyAt: noon + hour } }, names, noon).text).toBe('Waits in Prague, ready from 13:00');
    expect(freeText({ ...parked, driver: null }, names, noon)).toMatchObject({ text: 'Nobody drives it. It waits in Prague', isBad: true });
  });
});

describe('what the dispatcher does with a truck', () => {
  const jana = { name: 'Jana', state: 'works' } as NonNullable<Dispatcher['person']>;
  const state = (own: Partial<NonNullable<Truck['own']>>, person: Dispatcher['person'] = jana, load: NextLoad | null = null) =>
    planState({ ...parked, next: load, own: { ...parked.own!, isPlanned: true, ...own } }, person, noon);

  it('is nothing without the switch, and without a dispatcher', () => {
    expect(state({ isPlanned: false })).toBeNull();
    expect(state({}, null)).toBeNull();
    expect(planState(parked, jana, noon)).toBeNull();
  });

  it('is told with its reason', () => {
    expect(state({})?.text).toBe('Jana looks for a next load.');
    expect(state({}, jana, next)?.text).toBe('Jana has booked the next load.');
    expect(state({}, jana, { ...next, byDispatcher: false })?.text).toMatch(/^The next load is yours\./);
    expect(state({ planNote: 'noLoad' })).toMatchObject({ short: 'No load fits', isBad: true });
    expect(state({ planPausedUntil: noon + hour })).toMatchObject({ short: 'Paused', text: 'You cancelled a load, so Jana leaves this truck to you until 13:00.' });
    expect(state({ planPausedUntil: noon - hour })?.short).toBe('Planned');
  });

  it('is nothing while the wage is missing or the player was away, whatever the truck does', () => {
    expect(state({ planNote: 'noLoad' }, { ...jana, state: 'unpaid' })?.short).toBe('Not paid');
    expect(state({ planPausedUntil: noon + hour }, { ...jana, state: 'waits' })?.short).toBe('Waits');
  });
});

it('the rules have words for zero', () => {
  expect([ruleText.minPerKm(110), ruleText.minPerKm(0), ruleText.maxEmptyKm(100), ruleText.maxEmptyKm(0)]).toEqual(['€1.10/km', 'Any pay', '100 km', 'Never']);
});
