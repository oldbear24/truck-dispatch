import { describe, expect, it } from 'vitest';
import type { Freight, Segment, Trip, Truck } from './api';
import { approachText, fitText, stageText, standsText, truckState, whereNext } from './text';

const cityName = (id: string) => ({ hamburg: 'Hamburg', kiel: 'Kiel' })[id]!;
const placeName = (id: string | null) => ({ port: 'Altenwerder container port', rail: 'Billwerder rail terminal', yard: 'Wellsee industrial area' })[id ?? ''] ?? null;

const short = { fromPlace: 'rail', toPlace: 'port', routeId: 'a', meters: 14_300, loaded: false };
const main = { fromPlace: 'port', toPlace: 'yard', routeId: 'b', meters: 102_000, loaded: true };
const old = { ...main, fromPlace: null, toPlace: null };
const stage = (kind: Segment['kind'], leg: number, startsAt: number): Segment => ({ kind, leg, startsAt, endsAt: startsAt + 10, driveFrom: 0, driveTo: 0 });
const stages = [stage('drive', 0, 0), stage('load', 1, 10), stage('drive', 1, 20), stage('break', 1, 30), stage('unload', 1, 40)];

const parked = (placeId: string | null) => ({ cityId: 'hamburg', placeId, trip: null }) as Truck;
const onTrip = { cityId: null, placeId: null, trip: { to: 'kiel', cargo: 'steel', legs: [short, main], segments: stages, arrivesAt: 50 } as unknown as Trip } as Truck;

describe('the stages of a trip', () => {
  it('say where they happen, and where each drive goes', () => {
    expect(stages.map((s) => stageText(s, [short, main], placeName))).toEqual([
      'Driving empty to Altenwerder container port', 'Loading at Altenwerder container port', 'Driving to Wellsee industrial area', 'Break', 'Unloading at Wellsee industrial area',
    ]);
  });

  it('stay short for a single drive, and without places', () => {
    expect(stageText(stage('drive', 0, 0), [main], placeName)).toBe('Driving');
    expect((['load', 'drive', 'unload'] as const).map((k) => stageText(stage(k, 0, 0), [old], placeName))).toEqual(['Loading', 'Driving', 'Unloading']);
  });
});

it('explains the short drive to a load', () => {
  expect(approachText(short, placeName)).toBe('First 14 km empty to Altenwerder container port');
});

describe('what a truck does', () => {
  it('names the destination also while the truck fetches its load', () => {
    expect([5, 15, 25].map((t) => truckState(onTrip, t, cityName))).toEqual(['Fetching a load, to Kiel', 'Loading, to Kiel', 'Driving, to Kiel']);
  });

  it('says at which place it stands or arrives, if that is known', () => {
    expect(standsText(parked('rail'), placeName)).toBe('At Billwerder rail terminal');
    expect(standsText(parked(null), placeName)).toBe('No load');
    expect(whereNext(parked('rail'), cityName, placeName)).toBe('Ready in Hamburg, at Billwerder rail terminal');
    expect(whereNext(parked(null), cityName, placeName)).toBe('Ready in Hamburg');
    expect(whereNext(onTrip, cityName, placeName)).toMatch(/^Arrives in Kiel, .* at Wellsee industrial area$/);
  });

  it('tells whether a truck stands at the load', () => {
    const order = { freight: { fromPlace: 'port' } as Freight };
    expect(fitText({ kind: 'now' }, parked('port'), order, cityName)).toBe('Ready in Hamburg, at the load');
    expect(fitText({ kind: 'now' }, parked('rail'), order, cityName)).toBe('Ready in Hamburg, but not at the load');
    expect(fitText({ kind: 'now' }, parked('rail'), { to: 'kiel' }, cityName)).toBe('Ready in Hamburg');
  });
});
