import { describe, expect, it } from 'vitest';
import type { Line, LineLook } from './api';
import { type CarrierDress, changesOf, priceOf, takeBack, tidy } from './dress';
import { diaryText, ordinal, wayText } from './lifeWords';
import { firstLook, paintOfCarrier } from './look';
import { signText } from './SignPart';
import { emergencyTitle, lowName, nameOf } from './words';

const usual: LineLook = { main: '#4d9a3c', second: '#f3e6c3', scheme: 'band', extras: ['flags'] };
const looks: NonNullable<Line['looks']> = { usual, paint: 150_000, sign: { price: 15_000, letters: 3, of: 'digits' }, extras: [{ id: 'flags', price: 9_000 }, { id: 'horn-deep', price: 75_000 }] };
const now: CarrierDress = { name: null, look: usual };

describe('what the player tries on a train', () => {
  const next: CarrierDress = { name: ' Klara ', look: { main: '#c9402f', second: usual.second, scheme: 'wave', extras: ['horn-deep'] } };

  it('has its price for each part, and paint only once', () => {
    expect(changesOf(now, next, looks)).toEqual([
      { id: 'name', text: 'Name: Klara', price: 0 }, { id: 'paint', text: 'New paint', price: 150_000 }, { id: 'horn-deep', text: 'Deep horn', price: 75_000 }, { id: 'flags', text: 'Without: Small flags', price: 0 },
    ]);
    expect(priceOf(now, next, looks)).toBe(225_000);
    expect([changesOf(now, now, looks), changesOf(now, { ...now, name: '  ' }, looks)]).toEqual([[], []]);
    expect(tidy(next).name).toBe('Klara');
  });

  it('can go back, each thing alone', () => {
    const left = (id: string) => changesOf(now, takeBack(now, next, id), looks).map((c) => c.id);
    expect([left('name'), left('paint'), left('horn-deep'), left('flags')]).toEqual([['paint', 'horn-deep', 'flags'], ['name', 'horn-deep', 'flags'], ['name', 'paint', 'flags'], ['name', 'paint', 'horn-deep']]);
  });
});

describe('the look of a carrier', () => {
  const company = { name: 'Novák', main: '#111111', second: '#222222' };
  const stops = [{ id: 'a', place: 'a', city: 'dresden', name: 'A', at: [0, 0] }, { id: 'b', place: 'b', city: 'magdeburg', name: 'B', at: [0, 0] }] as unknown as Line['stops'];

  it('is that of the company, until it has its own', () => {
    expect(firstLook({ kind: 'train' }, { number: 1 }, company)).toMatchObject({ main: '#111111', second: '#222222', name: '', company: 'Novák' });
    expect([firstLook({ kind: 'plane' }, { number: 2, model: 'air_2' }, company).model, firstLook({ kind: 'plane' }, { number: 2, model: 'air_9' }, company).model]).toEqual(['air_2', 'air_1']);
    expect(firstLook({ kind: 'plane' }, { number: 2 }, company)).toMatchObject({ second: '#111111', registration: 'OK-2' });
    expect(firstLook({ kind: 'boat', stops }, { number: 1, name: 'Elbe', sign: '09912345', home: 'b', look: { ...usual, scheme: 'wave' } }, company, { cityName: (id) => id.toUpperCase() })).toMatchObject({ main: usual.main, scheme: 'wave', name: 'Elbe', registration: '09912345', home: 'MAGDEBURG' });
    const both = ({ main, second }: { main: string; second: string }) => ({ main, second });
    expect([paintOfCarrier({ kind: 'train' }, { look: usual }, company), paintOfCarrier({ kind: 'boat' }, { look: usual }, company)]).toEqual([both(usual), both(usual)]);
    const old = { number: 2, parts: { left: 20 }, dirt: 60 };
    expect(firstLook({ kind: 'plane' }, old, company, { isToday: true })).toMatchObject({ condition: { left: 20 }, dirt: 0.6 });
    expect(firstLook({ kind: 'plane' }, old, company)).not.toHaveProperty('condition');
    expect([paintOfCarrier({ kind: 'train' }, {}, company), paintOfCarrier({ kind: 'plane' }, {}, company).second]).toEqual([both(company), '#111111']);
  });

  it('has its name in every sentence', () => {
    const [own, none] = [{ name: 'Klara', number: 1 }, { name: null, number: 1 }];
    expect([nameOf('train', own), nameOf('train', none), lowName('train', own), lowName('train', none)]).toEqual(['Klara', 'Train 1', 'Klara', 'train 1']);
    expect([emergencyTitle('plane', own, { kind: 'engineFire' }), emergencyTitle('plane', none, { kind: 'engineFire' }), emergencyTitle('train', none, { kind: 'locomotive' })]).toEqual(['An engine of Klara is on fire', 'An engine of plane 1 is on fire', 'Train 1 has broken down']);
  });

  it('takes only what may stand in a registration', () => {
    expect([signText('x1yzq', { of: 'letters', letters: 3 }), signText('2a-04 7', { of: 'digits', letters: 3 })]).toEqual(['XYZ', '204']);
  });
});

describe('the book of a carrier', () => {
  it('tells what it will remember', () => {
    expect([1, 2, 3, 10, 11, 12, 13, 21, 100, 1_000].map(ordinal)).toEqual(['1st', '2nd', '3rd', '10th', '11th', '12th', '13th', '21st', '100th', '1,000th']);
    const text = (kind: Parameters<typeof diaryText>[0]['kind'], n: number, what: string | null = null) => diaryText({ kind, n, what });
    expect([text('bought', 0), text('firstTrip', 1), text('trips', 100), text('km', 20_000), text('firstEmergency', 1, 'engineFire'), text('firstEmergency', 1, 'new'), text('longestDelay', 41 * 60_000)])
      .toEqual(['Its first day with you', 'Its first trip', 'Its 100th trip', '20,000 km on its clock', 'Its first emergency: an engine was on fire', 'Its first emergency', 'Its longest delay, 41 min']);
    expect([wayText({ trips: 1, meters: 695_000, movedMs: 36_000_000 }, false), wayText({ trips: 12, meters: 3_492_000, movedMs: 41_000_000 }, true)]).toEqual(['1 trip, 695 km, 10 h on the way', '12 flights, 3,492 km, 11 h in the air']);
  });
});
