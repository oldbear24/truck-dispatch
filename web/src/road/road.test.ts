import { describe, expect, it } from 'vitest';
import type { Leg, RoutePoint, Segment, Stop, Trip, TripFuel, Truck } from '../api';
import type { Names } from '../names';
import { stageText, troubleOf, truckState } from '../text';
import type { DriverMessage } from '../api';
import { withChecks } from './avoided';
import { breakdownName, troubleName, waitsText } from './causes';
import { delayTexts, detourText } from './delays';
import { marksOf } from './marks';
import { spotAt, stopLines, stopText, stopsOf, wayOf } from './stops';

const minute = 60_000;
const tor: Stop = { id: 'w1', kind: 'services', name: 'Rasthof Dresdner Tor', near: 'Kaufbach', fuel: true, lon: 13.5, lat: 51 };
const nameless: Stop = { id: 'w2', kind: 'rest_area', name: '', near: 'Nossen', fuel: false, lon: 13.3, lat: 51.1 };
const legs: Leg[] = [{ fromPlace: 'port', toPlace: 'yard', routeId: 'main', meters: 400_000, loaded: true }];
const names: Names = { city: () => 'Kiel', place: (id) => ({ id: id!, name: `the ${id}`, kind: 'port', lon: 0, lat: 0 }), near: (_, cause) => (cause === 'flat_tyre' ? 'Bautzen' : undefined) };
const placeName = (id: string | null) => (id ? `the ${id}` : null);

/** Stages one after the other, each with its minutes. */
function stages(...list: ({ kind: Segment['kind']; takes: number } & Partial<Segment>)[]): Segment[] {
  let t = 0;
  return list.map(({ takes, ...s }) => ({ leg: 0, driveFrom: 0, driveTo: 0, ...s, startsAt: t, endsAt: (t += takes * minute) }));
}

// The driver leaves the road for a break, and skips a small part of it. The clock of the game runs at four times the speed.
const aside = stages(
  { kind: 'load', takes: 5 },
  { kind: 'drive', takes: 60, driveTo: 240 * minute },
  { kind: 'drive', takes: 2, driveTo: 8 * minute, detour: 0, stop: nameless },
  { kind: 'break', takes: 11, driveFrom: 8 * minute, driveTo: 8 * minute, detour: 0, stop: nameless },
  { kind: 'drive', takes: 3, driveTo: 12 * minute, detour: 1, stop: nameless },
  { kind: 'drive', takes: 40, driveFrom: 244 * minute, driveTo: 404 * minute },
  { kind: 'rest', takes: 165, driveFrom: 404 * minute, driveTo: 404 * minute, stop: tor },
  { kind: 'drive', takes: 10, driveFrom: 404 * minute, driveTo: 444 * minute },
  { kind: 'unload', takes: 5 },
);
const detours = [{ routeId: 'in', meters: 3000 }, { routeId: 'out', meters: 3100 }];

describe('a stop', () => {
  it('has its name, or what it is and where', () => {
    expect([tor, nameless, { ...nameless, near: '' }, { ...nameless, kind: 'fuel' as const }].map(stopText)).toEqual(['Rasthof Dresdner Tor', 'a rest area near Nossen', 'a rest area', 'a fuel station near Nossen']);
  });

  it('has two lines on the map', () => {
    expect([tor, nameless, { ...nameless, near: '' }].map(stopLines)).toEqual([['Rasthof Dresdner Tor', 'Services near Kaufbach, with fuel'], ['Rest area', 'Near Nossen'], ['Rest area', '']]);
  });

  it('is in the list of stages, and so is the way there', () => {
    expect(aside.map((_, i) => stageText(aside, i, legs, placeName))).toEqual([
      'Loading at the port', 'Driving', 'Leaving the road to a rest area near Nossen', 'Break at a rest area near Nossen', 'Back to the road', 'Driving',
      'Daily rest at Rasthof Dresdner Tor', 'Driving', 'Unloading at the yard',
    ]);
    expect(aside.map((_, i) => wayOf(aside, i))).toEqual([null, null, 'to', null, 'back', null, null, null, null]);
    expect(stopsOf(aside)).toEqual([nameless, tor]);
    expect(stopsOf(undefined)).toEqual([]);
  });

  it('is the road only between two drives, because a driver can also rest where the load is', () => {
    const list = stages({ kind: 'rest', takes: 1 }, { kind: 'load', takes: 1 }, { kind: 'drive', takes: 1 }, { kind: 'break', takes: 1, stop: null }, { kind: 'drive', takes: 1 }, { kind: 'rest', takes: 1 }, { kind: 'unload', takes: 1 });
    expect([0, 3, 5].map((i) => spotAt(list, i, legs))).toEqual([{ place: 'port' }, 'road', { place: 'yard' }]);
    expect([0, 3, 5].map((i) => stageText(list, i, legs, placeName))).toEqual(['Daily rest at the port', 'Break at the road', 'Daily rest at the yard']);
    expect(stageText(list, 0, [{ ...legs[0]!, fromPlace: null }], placeName)).toBe('Daily rest');
  });
});

describe('a way that is longer than the road', () => {
  const way = { legs, segments: aside, meters: 403_200 };

  it('says why, and by how much', () => {
    // 5 minutes on other roads, less 4 minutes of the game that were skipped.
    expect(detourText(way, 4)).toBe('The driver leaves the road for a break at a rest area near Nossen. That is 3 km and 4 min more.');
    expect(detourText({ ...way, meters: 400_000 }, 4, true)).toBe('The driver left the road for a break at a rest area near Nossen. That was 4 min more.');
  });

  it('counts each time that the driver leaves the road', () => {
    const around = stages({ kind: 'drive', takes: 10, driveTo: 40 * minute }, { kind: 'drive', takes: 6, driveTo: 24 * minute, detour: 2 }, { kind: 'drive', takes: 5, driveFrom: 48 * minute, driveTo: 60 * minute }, ...aside.map((s) => ({ ...s, takes: (s.endsAt - s.startsAt) / minute })));
    expect(detourText({ ...way, segments: around }, 4)).toMatch(/^The driver leaves the road to drive around trouble and for a break at a rest area near Nossen\./);
  });

  it('is around the police if the player has sent the driver around it', () => {
    const around = stages({ kind: 'drive', takes: 10, driveTo: 40 * minute }, { kind: 'drive', takes: 6, driveTo: 24 * minute, detour: 0 }, { kind: 'drive', takes: 5, driveFrom: 48 * minute, driveTo: 60 * minute });
    const told = (kind: string, answer = 'around', truckId = 3, at = 5) => ({ kind, answer, truckId, at }) as DriverMessage;
    const why = (...list: DriverMessage[]) => detourText({ ...way, segments: withChecks(around, { truckId: 3, departedAt: 0, arrivedAt: 100 }, list) }, 4)!.split('.')[0];
    expect(why(told('radio'))).toBe('The driver leaves the road to go around the police check');
    expect(stageText(withChecks(around, { truckId: 3, departedAt: 0 }, [told('radio')]), 1, legs, placeName)).toBe('Going around the police check');
    for (const list of [[], [told('trouble')], [told('radio', 'wait')], [told('radio', 'around', 4)], [told('radio', 'around', 3, 200)], [told('radio'), told('trouble')]]) expect(why(...list)).toBe('The driver leaves the road to drive around trouble');
    expect(withChecks(around, { truckId: 3, departedAt: 0 }, null)).toBe(around);
    expect(withChecks(aside, { truckId: 3, departedAt: 0 }, [told('radio')])).toBe(aside); // for a break
  });

  it('is nothing for most trips, and for those of an old server', () => {
    expect(detourText({ legs, segments: stages({ kind: 'drive', takes: 5 }), meters: 400_000 }, 4)).toBeNull();
    expect(detourText({ legs, meters: 400_000 }, 4)).toBeNull();
    expect(delayTexts({})).toEqual([]);
  });
});

describe('a vehicle that fills up', () => {
  const segments = stages({ kind: 'refuel', takes: 4, stop: null }, { kind: 'load', takes: 5 }, { kind: 'drive', takes: 60, driveTo: 240 * minute }, { kind: 'refuel', takes: 4, driveFrom: 240 * minute, driveTo: 240 * minute, stop: tor }, { kind: 'break', takes: 11, driveFrom: 240 * minute, driveTo: 240 * minute, stop: tor }, { kind: 'drive', takes: 10, driveFrom: 240 * minute, driveTo: 280 * minute });
  const trip = { from: 'prague', to: 'kiel', legs, segments, departedAt: 0, arrivesAt: 94 * minute } as unknown as Trip;

  it('has a stage of its own, and is not in trouble', () => {
    expect([0, 3].map((i) => stageText(segments, i, legs, placeName))).toEqual(['Filling up at the station in the city', 'Filling up at Rasthof Dresdner Tor']);
    const state = (t: Partial<Trip>, now: number) => truckState({ id: 3, trip: { ...trip, ...t } } as Truck, now, names);
    expect(state({}, minute)).toBe('Fills up at the station in the city, then to Kiel');
    expect(state({ fuel: { stop: { city: 'prague' } } as TripFuel }, minute)).toBe('Fills up at the station in Kiel, then to Kiel'); // all cities have this name here
    expect(state({}, 70 * minute)).toBe('Fills up at Rasthof Dresdner Tor, then to Kiel');
    expect(troubleOf({ trip }, 70 * minute)).toBeNull();
    expect([stopsOf(segments), delayTexts({ segments })]).toEqual([[tor], []]);
  });

  it('has one mark on the small map, also with a break at the same stop', () => {
    expect(marksOf({ legs, segments }, new Map()).map((m) => [m.kind, m.text])).toEqual([['fuel', 'Fuel at Rasthof Dresdner Tor']]);
    expect(marksOf({ legs, segments: [segments[4]!, segments[3]!] }, new Map()).map((m) => m.kind)).toEqual(['fuel']);
  });
});

describe('a vehicle that stands on the road', () => {
  const segments = stages({ kind: 'drive', takes: 10 }, { kind: 'wait', takes: 4, cause: 'jam' }, { kind: 'wait', takes: 2, cause: 'jam' }, { kind: 'drive', takes: 10 }, { kind: 'repair', takes: 30, cause: 'flat_tyre' }, { kind: 'drive', takes: 10 });
  const truck = { id: 3, trip: { from: 'prague', to: 'kiel', legs, segments, departedAt: 0, arrivesAt: 66 * minute } as Trip } as Truck;

  it('has a reason', () => {
    expect(delayTexts({ segments })).toEqual(['Waits 6 min in a traffic jam.', 'Stands 30 min with a flat tyre.']);
    expect(delayTexts({ segments }, true)).toEqual(['Waited 6 min in a traffic jam.', 'Stood 30 min with a flat tyre.']);
    expect([1, 4].map((i) => stageText(segments, i, legs, placeName))).toEqual(['Waiting in a traffic jam', 'Broken down with a flat tyre']);
  });

  it('says what it does and near which town, if a driver has told', () => {
    expect([5, 12, 30].map((t) => truckState(truck, t * minute, names))).toEqual(['Driving, to Kiel', 'Waits in a traffic jam, then to Kiel', 'Has a flat tyre near Bautzen, then to Kiel']);
    const resting = { ...truck, trip: { ...truck.trip!, segments: aside, arrivesAt: 999 * minute } };
    expect([70, 130].map((t) => truckState(resting, t * minute, names))).toEqual(['Takes a break at a rest area near Nossen, then to Kiel', 'Rests at Rasthof Dresdner Tor, then to Kiel']);
  });

  it('is in trouble only as long as it stands there', () => {
    expect([5, 12, 30, 60, 99].map((t) => troubleOf(truck, t * minute)?.kind)).toEqual([undefined, 'wait', 'repair', undefined, undefined]);
    expect(troubleOf({ trip: null }, 0)).toBeNull();
  });

  it('has words also for what a newer server knows', () => {
    expect([troubleName('jam'), troubleName('dragon'), waitsText(null), breakdownName('flat_tyre'), breakdownName('lights'), breakdownName('dragon')]).toEqual(
      ['Traffic jam', 'Trouble on the road', 'for trouble on the road', 'Flat tyre', 'Broken lights', 'Breakdown']);
  });
});

it('marks each stop once, and trouble where the vehicle stands then', () => {
  const roads = new Map<string, RoutePoint[]>([['main', [[0, 0, 0], [10, 0, 1000 * minute]]]]);
  const list = [...aside, { ...aside[6]!, startsAt: 400 * minute, endsAt: 401 * minute }];
  expect(marksOf({ legs, segments: list, detours }, roads).map((m) => [m.kind, m.at])).toEqual([['rest_area', [13.3, 51.1]], ['services', [13.5, 51]]]);
  const waits = stages({ kind: 'drive', takes: 10, driveTo: 100 * minute }, { kind: 'wait', takes: 1, cause: 'jam' }, { kind: 'break', takes: 5 }, { kind: 'drive', takes: 1, driveFrom: 100 * minute, driveTo: 200 * minute });
  expect(marksOf({ legs, segments: waits }, roads)).toEqual([{ kind: 'wait', at: [1, 0], text: 'Traffic jam' }, { kind: 'hold', at: [1, 0], text: 'Break at the road' }]);
  expect(marksOf({ legs, segments: waits }, new Map())).toEqual([]);
});
