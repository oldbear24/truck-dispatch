import { describe, expect, it } from 'vitest';
import type { Carrier, Line } from './api';
import { clock } from '../format';
import { rideFacts } from './rideWords';

const hour = 3_600_000;
const t0 = new Date().setHours(10, 0, 0, 0);
const line = { id: 'rail', kind: 'train', meters: 700_000, stops: [{ id: 'a', name: 'Uhříněves rail terminal' }, { id: 'b', name: 'Billwerder rail terminal' }] } as unknown as Line;
const trip = { from: 'a', to: 'b', departsAt: t0, arrivesAt: t0 + 2 * hour, loads: [], parts: [{ startsAt: t0, endsAt: t0 + 2 * hour, fromMeters: 0, toMeters: 700_000 }] };
const carrier = (more: object) => ({ id: 1, number: 1, name: null, stop: 'a', trip: null, ...more }) as unknown as Carrier;

describe('the display while one rides along', () => {
  it('tells the speed of real life, and not that of the game', () => {
    const { kmh, way, isMoving } = rideFacts(carrier({ stop: null, trip }), line, t0 + hour, 4, null);
    expect(isMoving).toBe(true);
    // 700 km in 2 hours are 350 km/h, and the game is four times quicker than real life.
    expect(kmh).toBe(88);
    expect(way).toBe(`350 km to Billwerder rail terminal, there at ${clock(t0 + 2 * hour)}`);
  });
  it('says where it stands, and when it leaves', () => {
    expect(rideFacts(carrier({}), line, t0, 4, null)).toMatchObject({ kmh: 0, isMoving: false, way: 'Stands at Uhříněves rail terminal' });
    expect(rideFacts(carrier({ trip }), line, t0 - hour, 4, null).way).toBe(`Leaves at ${clock(t0)} from Uhříněves rail terminal`);
  });
  it('knows the height of a plane only in the air', () => {
    const air = { ...line, kind: 'plane' } as Line;
    expect(rideFacts(carrier({ stop: null, trip }), air, t0 + hour, 4, 5230).high).toBe('5,250 m high');
    expect(rideFacts(carrier({}), air, t0, 4, 0).high).toBeNull();
    expect(rideFacts(carrier({ stop: null, trip }), line, t0 + hour, 4, 900).high).toBeNull();
  });
});
