import { describe, expect, it } from 'vitest';
import type { Freight, Leg, NextLoad, Place, Trip, TripReport, TripSummary, Truck } from './api';
import { arrivedText, assignedText, dressedText, goneText, hiredText, newVehicleText, cancelledText, isFirstDelivery, orderedText } from './happenings';
import type { Names } from './names';

const places = [
  { id: 'malesice', name: 'Malešice warehouse district', kind: 'warehouse' }, { id: 'kladno', name: 'Kladno town centre', kind: 'town' }, { id: 'novak', name: 'Mr. Novák', kind: 'customer' }, { id: 'port', name: 'Ostuferhafen port', kind: 'port' },
] as Place[];
const names: Names = { city: (id) => ({ prague: 'Prague', kiel: 'Kiel' })[id]!, place: (id) => places.find((p) => p.id === id) };
const legs = (fromPlace: string, toPlace: string) => [{ fromPlace, toPlace, routeId: 'a', meters: 1000, loaded: true }] as Leg[];

const flea = { id: 2, type: 'van', name: 'Flea', cityId: 'prague', placeId: 'kladno', trip: null, next: null } as Truck;
const bozena = { id: 1, type: 'truck', name: 'Božena', cityId: 'kiel', placeId: 'port', trip: null, next: null } as Truck;
const toKladno = { id: 7, from: 'prague', to: 'prague', cargo: 'bread', legs: legs('malesice', 'kladno') } as Trip;
const toKiel = { id: 8, from: 'prague', to: 'kiel', cargo: 'steel', legs: legs('malesice', 'port') } as Trip;
const report = (profit: number, penalty = 0) => ({ profit, penalty, late: penalty > 0 }) as TripReport;

describe('the message about an arrival', () => {
  it('names the vehicle and the place in the city', () => {
    const { title, amount, detail, links } = arrivedText({ trip: toKladno, truck: flea, report: report(4_200), isFirst: false }, names);
    expect([title, amount, detail]).toEqual(['Flea delivered in Kladno', '+€42', 'The van is ready for the next load.']);
    expect(links![0]).toEqual({ text: 'Find van loads in Prague', to: { panel: 'freight', from: 'prague', vehicle: 'van' } });
  });

  it('names the city after a long trip, and says what was special', () => {
    const text = arrivedText({ trip: toKiel, truck: bozena, report: report(-9_900, 20_000), isFirst: true }, names);
    expect([text.title, text.amount]).toEqual(['Božena delivered in Kiel', '−€99']);
    expect(text.detail).toBe('It was late, so the customer paid €200 less. First visit to Kiel. It is in your notebook now. The truck is ready for the next load, at Ostuferhafen port.');
  });

  it('works without a report, without a load and with a next trip', () => {
    const text = arrivedText({ trip: { ...toKiel, cargo: null }, truck: { ...bozena, trip: { ...toKiel, from: 'kiel', to: 'prague' } }, report: null, isFirst: false }, names);
    expect(text).toMatchObject({ title: 'Božena arrived in Kiel', detail: 'The truck goes on to Prague.' });
    expect(text.amount).toBeUndefined();
    expect(text.links).toHaveLength(1);
  });
});

describe('the first delivery', () => {
  const trip = (id: number, cargo: string | null) => ({ id, cargo }) as TripSummary;

  it('happens once, and empty trips do not count', () => {
    expect(isFirstDelivery([trip(7, 'boxes'), trip(3, null)], 7)).toBe(true);
    expect(isFirstDelivery([trip(8, 'bread'), trip(7, 'boxes')], 8)).toBe(false);
    expect(isFirstDelivery([trip(8, null)], 8)).toBe(false);
    expect(isFirstDelivery([], 8)).toBe(false);
  });

  it('is a small party, for Mr. Novák and for everybody else', () => {
    const toNovak = { ...toKladno, cargo: 'boxes', legs: legs('malesice', 'novak') };
    const novak = arrivedText({ trip: toNovak, truck: { ...bozena, cityId: 'prague', placeId: 'novak' }, report: report(9_000), isFirst: false, isFirstEver: true }, names);
    expect(novak).toMatchObject({ title: 'Your first delivery!', amount: '+€90', isParty: true });
    expect(novak.detail).toBe('Mr. Novák has his boxes, and nobody asks which Tuesday it is. The truck is ready for the next load.');
    expect(arrivedText({ trip: toKladno, truck: flea, report: null, isFirst: false, isFirstEver: true }, names).detail).toMatch(/^Flea delivered in Kladno\. /);
    expect(arrivedText({ trip: toNovak, truck: bozena, report: null, isFirst: false }, names).title).toBe("Božena delivered at Mr. Novák's");
  });
});

describe('the message about an order', () => {
  const freight = { from: 'prague', to: 'prague', fromPlace: 'malesice', toPlace: 'kladno', reward: 5_400 } as Freight;

  it('says where the vehicle goes, and where it goes first', () => {
    expect(orderedText({ freight }, flea, false, names)).toMatchObject({ title: 'Flea is off to Kladno', detail: 'The freight pays €54 on delivery. It fetches the load at Malešice warehouse district first.' });
    expect(orderedText({ freight }, { ...flea, placeId: 'malesice' }, true, names)).toMatchObject({ title: 'Flea has a next load', detail: 'It goes on to Kladno by itself, right after this trip.' });
    expect(orderedText({ to: 'kiel' }, bozena, false, names).title).toBe('Božena drives to Kiel');
  });

  it('says what is cancelled', () => {
    const next = { from: 'prague', to: 'prague', legs: legs('kladno', 'malesice') } as NextLoad;
    expect(cancelledText({ ...flea, next }, names).detail).toContain('The load to Malešice is back');
  });
});

describe('what happens with vehicles and people', () => {
  const lease = { deposit: 1_100_000, payment: 60_000, everyDays: 7 };

  it('tells what was paid or came in', () => {
    expect(newVehicleText({ id: 5, name: 'Rosie' }, { type: 'truck', price: 4_800_000, lease }, 'buy')).toMatchObject({ title: 'Rosie is yours', amount: '−€48,000' });
    expect(newVehicleText({ id: 5, name: 'Rosie' }, { type: 'truck', price: 4_800_000, lease }, 'lease')).toMatchObject({ title: 'Rosie is here', amount: '−€11,600' });
    expect(goneText({ ...flea, number: 4 }, 'sold', 990_000)).toMatchObject({ title: 'Flea is sold', amount: '+€9,900', detail: 'Van 4 has left your yard.' });
    expect(dressedText(flea, 'Flea', 0).amount).toBeUndefined();
  });

  it('has something to drive for somebody new, or says where to get it', () => {
    const alone = { ...flea, own: {}, driver: null } as Truck;
    expect(hiredText({ id: 7, name: 'Marta' }, [alone]).links).toEqual([{ text: 'Choose a vehicle', to: { panel: 'people', driver: 7 } }]);
    expect(hiredText({ id: 7, name: 'Marta' }, []).links![0]!.to).toEqual({ panel: 'trucks', isDealer: true });
  });

  it('talks to the player and about the others', () => {
    expect(assignedText(flea, { name: 'You', isOwner: true }).title).toBe('You drive Flea now');
    expect(assignedText(flea, { name: 'Marta', isOwner: false }).title).toBe('Marta drives Flea now');
    expect(assignedText(flea, null).title).toBe('Flea has no driver now');
  });
});
