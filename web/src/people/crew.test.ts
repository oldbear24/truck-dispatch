import { describe, expect, it } from 'vitest';
import type { Driver, People, Trip, Truck } from '../api';
import { faceLook, isSoft, tone } from './faces';
import { choiceFor, driversFor, isWithoutDriver, verb, waitingNow } from './crew';

const truck = (id: number, o: Partial<Truck> = {}) => ({ id, cityId: 'prague', trip: null, next: null, driver: null, own: {}, ...o }) as Truck;
const driver = (id: number, vehicleId: number | null = null) => ({ id, vehicleId }) as Driver;

describe('choosing a driver', () => {
  const [parked, other, away] = [truck(1), truck(2), truck(3, { cityId: null, trip: {} as Trip })];
  const fleet = [parked, other, away];

  it('knows who is free, who would leave another vehicle, and who is on the road', () => {
    expect(choiceFor(driver(1), parked, fleet)).toEqual({ kind: 'free' });
    expect(choiceFor(driver(1, 1), parked, fleet)).toEqual({ kind: 'here' });
    expect(choiceFor(driver(1, 2), parked, fleet)).toEqual({ kind: 'leaves', other });
    expect(choiceFor(driver(1, 3), parked, fleet)).toEqual({ kind: 'busy', other: away });
    expect(choiceFor(driver(1, 99), parked, fleet)).toEqual({ kind: 'free' });
  });

  it('starts with those who can come at once', () => {
    expect(driversFor(parked, [driver(1, 3), driver(2, 2), driver(3), driver(4, 1)], fleet).map((c) => c.driver.id)).toEqual([4, 3, 2, 1]);
  });

  it('is needed only for own vehicles without one', () => {
    expect(isWithoutDriver(parked)).toBe(true);
    expect(isWithoutDriver(truck(1, { driver: { id: 1, name: 'Marta', readyAt: 0 } }))).toBe(false);
    expect(isWithoutDriver(truck(1, { own: null }))).toBe(false);
  });
});

it('sends the applicants home when their time is over', () => {
  const people = { applicants: [{ id: 1 }], applicantsUntil: 100 } as People;
  expect(waitingNow(people, 50)).toHaveLength(1);
  expect(waitingNow(people, 100)).toEqual([]);
  expect(waitingNow(null, 0)).toEqual([]);
});

it('talks to the player and about the others', () => {
  expect(`You ${verb({ isOwner: true }, 'drive')}`).toBe('You drive');
  expect(`Marta ${verb({ isOwner: false }, 'drive')}`).toBe('Marta drives');
  expect(verb({ isOwner: false }, 'have', 'has')).toBe('has');
});

describe('a face', () => {
  const numbers = Array.from({ length: 120 }, (_, i) => i);
  const looks = numbers.map((n) => faceLook(n, 40));

  it('is always the same for a number', () => {
    expect(faceLook(17, 52)).toEqual(faceLook(17, 52));
  });

  it('is another one for nearly every number', () => {
    expect(new Set(looks.map((l) => JSON.stringify(l))).size).toBe(numbers.length);
    // The first three that a player sees side by side are easy to tell apart.
    for (const n of numbers.slice(2)) expect(new Set([n - 2, n - 1, n].map((i) => `${looks[i]!.hair} ${looks[i]!.hairColour} ${looks[i]!.onHead} ${looks[i]!.beard} ${looks[i]!.skin}`)).size).toBe(3);
  });

  it('has a beard only with an odd number', () => {
    for (const n of numbers) if (isSoft(n)) expect(looks[n]!.beard).toBe('none');
    expect(looks.some((l) => l.beard === 'full')).toBe(true);
  });

  it('gets grey with the years, but not when it is young', () => {
    const greys = (age: number) => numbers.filter((n) => ['#b9bdc1', '#8e9499', '#d9dcde'].includes(faceLook(n, age).hairColour)).length;
    expect(greys(30)).toBe(0);
    expect(greys(62)).toBeGreaterThan(60);
  });

  it('survives any number', () => {
    for (const n of [0, 2 ** 31, 2 ** 53, 987_654_321]) expect(faceLook(n, 30).skin).toMatch(/^#/);
  });
});

it('makes a colour darker or lighter', () => {
  expect([tone('#808080', -0.5), tone('#808080', 0.5), tone('#123456', 0)]).toEqual(['#404040', '#c0c0c0', '#123456']);
});
