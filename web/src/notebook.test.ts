import { describe, expect, it } from 'vitest';
import type { CityNotes } from './api';
import { isFirstVisit, loadsSeen, longNote, shortNote, sortNotes } from './notebook';

const note = (city: string, more: Partial<CityNotes> = {}): CityNotes =>
  ({ city, visits: 3, lastVisitAt: 1000, loadsFrom: 1, loadsTo: 2, averagePay: 140, bestPay: 180, topCargo: 'steel', ...more });
const empty = { loadsFrom: 0, loadsTo: 0, averagePay: null, bestPay: null, topCargo: null };

describe('notes about a city', () => {
  it('say how many loads there were', () => {
    const seen = (visits: number, loadsFrom: number, loadsTo: number) => loadsSeen(note('berlin', { visits, loadsFrom, loadsTo }));
    expect(seen(3, 1, 2)).toBe('mostly 1 or 2 loads');
    expect(seen(9, 2, 5)).toBe('mostly 2 to 5 loads');
    expect(seen(3, 1, 1)).toBe('mostly 1 load');
    expect(seen(3, 0, 0)).toBe('mostly no loads');
  });

  it('do not call one or two visits a habit', () => {
    const seen = (visits: number, loadsFrom: number, loadsTo: number) => loadsSeen(note('berlin', { visits, loadsFrom, loadsTo }));
    expect(seen(1, 4, 4)).toBe('4 loads');
    expect(seen(2, 4, 4)).toBe('4 loads each time');
    expect(seen(2, 1, 4)).toBe('1 to 4 loads');
  });

  it('fit in one line', () => {
    expect(shortNote(note('berlin', { visits: 2 }))).toBe('2 visits, about €1.40/km');
    expect(longNote(note('berlin'))).toBe('3 visits, mostly 1 or 2 loads, about €1.40/km');
  });

  it('claim nothing about cities without loads or visits', () => {
    expect(shortNote(note('berlin', { visits: 1, ...empty }))).toBe('1 visit, no loads seen');
    expect(longNote(note('berlin', { visits: 1, ...empty }))).toBe('1 visit, no loads');
    expect(shortNote(undefined)).toBe('Never visited');
  });
});

describe('a first visit', () => {
  const trip = { from: 'berlin', to: 'kiel', arrivesAt: 5000 };

  it('is never a trip in and around one city', () => {
    expect(isFirstVisit(new Map(), { ...trip, from: 'kiel' })).toBe(false);
  });

  it('is found with notes from before the arrival', () => {
    expect(isFirstVisit(new Map([['berlin', note('berlin')]]), trip)).toBe(true);
    expect(isFirstVisit(new Map([['kiel', note('kiel', { visits: 1 })]]), trip)).toBe(false);
  });

  it('is found with notes that have it already', () => {
    expect(isFirstVisit(new Map([['kiel', note('kiel', { visits: 1, lastVisitAt: 5000 })]]), trip)).toBe(true);
    expect(isFirstVisit(new Map([['kiel', note('kiel', { visits: 2, lastVisitAt: 5000 })]]), trip)).toBe(false);
  });
});

describe('the list of cities', () => {
  const names: Record<string, string> = { berlin: 'Berlin', brno: 'Brno', plzen: 'Plzeň', kiel: 'Kiel' };
  const notes = [
    note('plzen', { lastVisitAt: 3000, averagePay: 110 }), note('kiel', { lastVisitAt: 4000, ...empty }),
    note('brno', { lastVisitAt: 1000, averagePay: 150 }), note('berlin', { lastVisitAt: 2000, averagePay: 110 }),
  ];
  const sorted = (by: Parameters<typeof sortNotes>[1]) => sortNotes(notes, by, (id) => names[id]!).map((n) => n.city);

  it('starts with the latest visit, the best pay or the first name', () => {
    expect(sorted('lastVisit')).toEqual(['kiel', 'plzen', 'berlin', 'brno']);
    expect(sorted('averagePay')).toEqual(['brno', 'berlin', 'plzen', 'kiel']);
    expect(sorted('name')).toEqual(['berlin', 'brno', 'kiel', 'plzen']);
  });
});
