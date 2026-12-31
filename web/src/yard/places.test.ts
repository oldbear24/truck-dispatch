import { describe, expect, it } from 'vitest';
import { dogText, homeText, park, waiting, waitingText } from './places';
import { plans } from './plan';
import { type Parked, withTrailers, type YardVehicle } from './vehicle';

/** Trucks 1 to n with ids 11 and up, of which some are at home. */
const fleet = (count: number, ...home: number[]): YardVehicle[] =>
  Array.from({ length: count }, (_, i) => ({ id: 11 + i, number: i + 1, isHome: home.includes(i + 1) }));
const van = (number: number, isHome = true): YardVehicle => ({ id: 50 + number, number, isHome, kind: 'van' });
/** Trailers 1 to n, which stand there alone. */
const alone = (count: number) => withTrailers([], Array.from({ length: count }, (_, i) => ({ id: 11 + i, number: i + 1, vehicle: { model: 'curtain' as const } })));
const none = new Map<number, number>();
const { parking } = plans.small;

describe('parking', () => {
  it('gives every truck its own place and leaves the others empty', () => {
    expect(park(none, fleet(3, 1, 3))).toEqual(new Map([[11, 0], [13, 2]]));
    expect(park(none, fleet(3))).toEqual(none);
  });

  it('does not depend on the order of the trucks', () => {
    expect(park(none, fleet(4, 2, 4).toReversed())).toEqual(park(none, fleet(4, 2, 4)));
  });

  it('never moves a parked truck for another one', () => {
    const guest = park(none, fleet(6, 5));
    expect(guest).toEqual(new Map([[15, 0]]));
    const both = park(guest, fleet(6, 1, 5));
    expect(both).toEqual(new Map([[15, 0], [11, 1]]));
    expect(park(both, fleet(6, 1))).toEqual(new Map([[11, 1]]));
  });

  it('leaves out trucks without room, and counts them', () => {
    const all = fleet(6, 1, 2, 3, 4, 5, 6);
    const full = park(none, all);
    expect([...full.keys()]).toEqual([11, 12, 13, 14]);
    expect(new Set(full.values()).size).toBe(4);
    expect(waiting(all, full, 'truck')).toBe(2);
    expect(waiting(all, full, 'van')).toBe(0);
    expect(waitingText(2, 'truck')).toBe('+2 trucks');
    expect(waitingText(1, 'van')).toBe('+1 van');
  });

  it('keeps places for trucks and for vans apart', () => {
    const all = [...fleet(6, 1, 2, 3, 4, 5, 6), van(7), van(8), van(9)];
    const full = park(none, all);
    for (const { id, kind = 'truck' } of all) if (full.has(id)) expect(parking[full.get(id)!]!.kind).toBe(kind);
    expect(full.size).toBe(6);
    expect(waiting(all, full, 'truck')).toBe(2);
    expect(waiting(all, full, 'van')).toBe(1);
    expect(park(none, [van(2)]).size).toBe(1); // free truck places do not matter
  });

  it('puts trailers in their own places, and counts the others', () => {
    const all = [...fleet(6, 1, 2, 3, 4, 5, 6), van(7), ...alone(5)];
    const full = park(none, all);
    for (const { id, kind = 'truck' } of all) if (full.has(id)) expect(parking[full.get(id)!]!.kind).toBe(kind);
    expect(full.size).toBe(4 + 1 + 4);
    expect(waiting(all, full, 'trailer')).toBe(1);
    expect(waitingText(1, 'trailer')).toBe('+1 trailer');
    expect(park(full, alone(5).slice(1)).size).toBe(4); // one is gone, so the last one gets its place
  });
});

it('has more room in a larger yard, and the first places are the same ones', () => {
  const all = fleet(12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12);
  const [small, medium] = [park(none, all), park(none, all, plans.medium)];
  expect([small.size, medium.size, park(none, fleet(30, ...Array.from({ length: 30 }, (_, i) => i + 1)), plans.large).size]).toEqual([4, 12, 30]);
  for (const [id, place] of small) expect(plans.medium.parking[medium.get(id)!]).toEqual(parking[place]);
});

describe('in words', () => {
  const say = (vehicles: Parked[]) => homeText(vehicles, park(none, vehicles));

  it('says which vehicles are at home', () => {
    expect(say(fleet(3, 1, 2, 3))).toBe('Trucks 1, 2 and 3 are in your yard.');
    expect(say(fleet(3, 2))).toBe('Truck 2 is in your yard.');
    expect(say([...fleet(2, 1, 2), van(3)])).toBe('Trucks 1 and 2 and Van 3 are in your yard.');
    expect(say(fleet(1))).toBe('Your yard is empty. All vehicles are away.');
    expect(say([])).toBe('Your yard is empty.');
  });

  it('uses names', () => {
    const [old, ...others] = fleet(3, 1, 2, 3) as [YardVehicle, ...YardVehicle[]];
    expect(say([{ ...old, name: 'Božena' }, ...others, { ...van(4), name: 'Flea' }])).toBe('Božena, Trucks 2 and 3 and Flea are in your yard.');
  });

  it('does not forget those without a place', () => {
    expect(say([...fleet(6, 1, 2, 3, 4, 5, 6), van(7), van(8), van(9)]))
      .toBe('Trucks 1, 2, 3 and 4 and Vans 7 and 8 are in your yard. There is no room for 2 more trucks and 1 more van.');
  });

  it('names the trailers that stand alone', () => {
    expect(say([...fleet(2, 1, 2), ...alone(1)])).toBe('Trucks 1 and 2 and Trailer 1 are in your yard.');
    expect(say([...fleet(2), ...alone(6)])).toBe('Trailers 1, 2, 3 and 4 are in your yard. There is no room for 2 more trailers.');
  });

  it('says where the dog is', () => {
    expect(dogText('Rex', 'blanket')).toBe('Rex, the dog, sleeps by the gate.');
    expect(dogText('Rex', 'kennel')).toContain('kennel');
    expect(dogText('Rex', 'kennel', 'Božena')).toBe('Rex, the dog, is on tour with Božena.');
  });
});
