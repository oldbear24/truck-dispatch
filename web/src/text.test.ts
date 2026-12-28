import { describe, expect, it } from 'vitest';
import type { Freight, NextLoad, Place, Segment, Trip, Truck } from './api';
import type { Names } from './names';
import { approachText, cancelText, findText, fitText, loadText, stageText, standsText, truckState, whenReady, whereNext } from './text';

const cityName = (id: string) => ({ hamburg: 'Hamburg', kiel: 'Kiel' })[id]!;
const places = [
  { id: 'port', name: 'Altenwerder container port', kind: 'port' }, { id: 'rail', name: 'Billwerder rail terminal', kind: 'rail' },
  { id: 'yard', name: 'Wellsee industrial area', kind: 'industrial' }, { id: 'stade', name: 'Stade town centre', kind: 'town' },
] as Place[];
const names: Names = { city: cityName, place: (id) => places.find((p) => p.id === id) };
const placeName = (id: string | null) => names.place(id)?.name ?? null;

const short = { fromPlace: 'rail', toPlace: 'port', routeId: 'a', meters: 14_300, loaded: false };
const main = { fromPlace: 'port', toPlace: 'yard', routeId: 'b', meters: 102_000, loaded: true };
const old = { ...main, fromPlace: null, toPlace: null };
const stage = (kind: Segment['kind'], leg: number, startsAt: number): Segment => ({ kind, leg, startsAt, endsAt: startsAt + 10, driveFrom: 0, driveTo: 0 });
const stages = [stage('drive', 0, 0), stage('load', 1, 10), stage('drive', 1, 20), stage('break', 1, 30), stage('unload', 1, 40)];

const parked = (placeId: string | null) => ({ cityId: 'hamburg', placeId, trip: null }) as Truck;
const onTrip = { cityId: null, placeId: null, trip: { to: 'kiel', cargo: 'steel', legs: [short, main], segments: stages, arrivesAt: 50 } as unknown as Trip } as Truck;

describe('the stages of a trip', () => {
  it('say where they happen, and where each drive goes', () => {
    expect(stages.map((_, i) => stageText(stages, i, [short, main], placeName))).toEqual([
      'Driving empty to Altenwerder container port', 'Loading at Altenwerder container port', 'Driving to Wellsee industrial area', 'Break at Wellsee industrial area', 'Unloading at Wellsee industrial area',
    ]);
  });

  it('stay short for a single drive, and without places', () => {
    expect(stageText([stage('drive', 0, 0)], 0, [main], placeName)).toBe('Driving');
    expect((['load', 'drive', 'unload'] as const).map((k) => stageText([stage(k, 0, 0)], 0, [old], placeName))).toEqual(['Loading', 'Driving', 'Unloading']);
  });
});

it('explains the short drive to a load', () => {
  expect(approachText(short, placeName)).toBe('First 14 km empty to Altenwerder container port');
  expect(approachText({ ...short, meters: 187_000 }, placeName, { from: 'Prague', to: 'Brno' })).toBe('First 187 km empty from Prague to Brno');
});

it('has the price of a cancelled load on the button', () => {
  expect([cancelText(1, 5_000), cancelText(2, 10_000), cancelText(1, 0)]).toEqual(['Cancel this load, costs €50', 'Cancel both loads, costs €100', 'Cancel this load, costs nothing']);
});

describe('what a truck does', () => {
  it('names the destination also while the truck fetches its load', () => {
    expect([5, 15, 25].map((t) => truckState(onTrip, t, names))).toEqual(['Fetching a load, to Kiel', 'Loading, to Kiel', 'Driving, to Kiel']);
  });

  it('waits for a driver who still sits in the train', () => {
    const early = (driver: Truck['driver']) => truckState({ ...onTrip, driver, trip: { ...onTrip.trip!, departedAt: 0 } }, -5, names);
    expect([early({ id: 1, name: 'Roman', readyAt: 0 }), early({ id: 2, name: 'You', readyAt: 0 }), early(null)]).toEqual(
      ['Waits for Roman, then to Kiel', 'Waits for you, then to Kiel', 'Waits for its driver, then to Kiel']);
  });

  it('says at which place it stands or arrives, if that is known', () => {
    expect(standsText(parked('rail'), placeName)).toBe('At Billwerder rail terminal');
    expect(standsText(parked(null), placeName)).toBe('No load');
    expect(whereNext(parked('rail'), names)).toBe('Ready in Hamburg, at Billwerder rail terminal');
    expect(whereNext(parked(null), names)).toBe('Ready in Hamburg');
    expect(whereNext(onTrip, names)).toMatch(/^Arrives in Kiel, .* at Wellsee industrial area$/);
  });

  it('tells whether a truck stands at the load', () => {
    const order = { freight: { fromPlace: 'port' } as Freight };
    expect(fitText({ kind: 'now' }, parked('port'), order, names)).toBe('Ready in Hamburg, at the load');
    expect(fitText({ kind: 'now' }, parked('rail'), order, names)).toBe('Ready in Hamburg, but not at the load');
    expect(fitText({ kind: 'now' }, parked('rail'), { to: 'kiel' }, names)).toBe('Ready in Hamburg');
  });

  it('tells where its next loads go, and from where a second one would start', () => {
    const next = { to: 'hamburg', legs: [{ ...main, fromPlace: 'yard', toPlace: 'rail' }], arrivesAt: 70 } as NextLoad;
    const busy = { ...onTrip, next, afterNext: { ...next, to: 'kiel' } } as Truck;
    expect(whereNext(busy, names)).toMatch(/^Arrives in Kiel, .*, and goes on to Hamburg and Kiel$/);
    const order = { freight: { from: 'kiel', fromPlace: 'port' } as Freight };
    expect(fitText({ kind: 'now', emptyFrom: 'hamburg' }, parked('rail'), order, names)).toBe('Ready in Hamburg, drives empty to Kiel first');
    expect(fitText({ kind: 'next', at: 70 }, { ...busy, afterNext: null }, order, names)).toMatch(/^Arrives in Hamburg, .*\d$/);
    expect(fitText({ kind: 'next', at: 70, emptyFrom: 'hamburg' }, { ...busy, afterNext: null }, order, names)).toMatch(/^Arrives in Hamburg, .*, then drives empty to Kiel$/);
    expect(fitText({ kind: 'taken' }, busy, order, names)).toBe('Has two next loads already, to Hamburg and Kiel');
  });
});

describe('a van', () => {
  const legs = [{ ...main, fromPlace: 'port', toPlace: 'stade' }];
  const trip = { from: 'hamburg', to: 'hamburg', cargo: 'bread', tonnes: 0.35, legs, segments: [stage('drive', 0, 0)], arrivesAt: 50 } as unknown as Trip;
  const van = { type: 'van', cityId: null, placeId: null, trip, next: null } as unknown as Truck;
  const inTown = { type: 'van', cityId: 'hamburg', placeId: 'stade', trip: null } as Truck;

  it('drives between places of one city, so their names count', () => {
    expect(truckState(van, 5, names)).toBe('Driving, to Stade');
    expect(whereNext(van, names)).toMatch(/^Arrives in Stade, [^,]*$/);
    expect(whereNext({ ...van, next: { from: 'hamburg', to: 'hamburg', legs: [{ ...main, fromPlace: 'stade', toPlace: 'rail' }] } as NextLoad }, names)).toMatch(/, and goes on to Billwerder$/);
    expect(loadText(trip)).toBe('Bread, 350 kg');
  });

  it('waits in a town and not in the city that the town belongs to', () => {
    expect(truckState(inTown, 0, names)).toBe('Waits in Stade');
    expect(whereNext(inTown, names)).toBe('Ready in Stade');
    expect(fitText({ kind: 'there' }, inTown, { to: 'hamburg' }, names)).toBe('Is already in Hamburg');
  });

  it('cannot take a load for a truck', () => {
    expect(fitText({ kind: 'wrongType', needs: 'truck' }, inTown, { freight: {} as Freight }, names)).toBe('Van, but the load is for a truck');
  });

  it('has its own loads to find', () => {
    expect([findText(5, 'van', 'Kiel'), findText(1, 'truck', 'Kiel'), findText(0, 'van', 'Kiel')]).toEqual(['Choose from 5 van loads in Kiel', 'Choose from 1 truck load in Kiel', 'Find van loads in Kiel']);
  });
});

describe('a vehicle and its driver', () => {
  const own = { ...parked('port'), own: {}, driver: { id: 1, name: 'Marta', readyAt: 5_000 } } as unknown as Truck;

  it('is ready when the driver is there', () => {
    expect(whenReady(own, 6_000)).toBe('Ready');
    expect(whenReady(own, 1_000)).toMatch(/\d\d:\d\d$/);
    expect(whenReady({ ...own, driver: null }, 0)).toBe('No driver');
  });

  it('says that nobody drives it, but not about those of others', () => {
    expect(truckState({ ...own, driver: null }, 0, names)).toMatch(/, without a driver$/);
    expect(truckState({ ...own, own: null, driver: null }, 0, names)).not.toContain('driver');
  });
});
