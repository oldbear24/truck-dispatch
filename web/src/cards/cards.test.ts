// @ts-expect-error There are no types for Node in this project.
import { readFileSync } from 'node:fs';
import type { Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import { formatAddress, parseAddress } from '../address';
import type { City, DriverMessage, Postcard, Place, Truck, World } from '../api';
import { emptyGoals, fitOf } from '../fleet';
import { clear } from '../garage/models/places';
import { sights } from '../garage/models/sights';
import { createPlace } from '../garage/view/photo';
import { headline } from '../mail/words';
import { laneText, type Names, standsAt } from '../names';
import { learnLoads, readAnswer } from './special';
import { signedBy } from './words';

const server = (file: string): string => readFileSync(`../server/internal/${file}`, 'utf8');

describe('a special place', () => {
  it('has a picture for each place of the server, and no other', () => {
    const ids = [...server('places/sights.go').matchAll(/^\t\{"([\w-]+)"/gm)].map((m) => m[1]!);
    expect(ids.length).toBeGreaterThan(0);
    expect(sights.map((s) => s.id)).toEqual(ids);
  });

  it.each(sights)('leaves room for the van, and is quick to build: $id', (place) => {
    const { geometry } = createPlace({ place }, 1).children[0] as Mesh;
    const position = geometry.getAttribute('position');
    expect(position.array.every(Number.isFinite)).toBe(true);
    for (let i = 0; i < position.count; i++) {
      if (Math.hypot(position.getX(i), position.getZ(i)) < clear - 0.6) expect(position.getY(i)).toBeLessThan(0.5);
    }
    expect(geometry.getIndex()!.count / 3).toBeLessThan(26_000);
  });

  it('tells what its load is, wherever the server speaks about it', () => {
    learnLoads([{ id: 'ksiaz', load: "A knight's armour" }] as NonNullable<World['specialPlaces']>);
    const read = (value: unknown) => readAnswer(JSON.stringify(value));
    expect(read([{ id: 1, cargo: 'special', toPlace: 'ksiaz' }, { id: 2, cargo: 'bread', toPlace: 'port' }])).toEqual([{ id: 1, cargo: "A knight's armour", toPlace: 'ksiaz' }, { id: 2, cargo: 'bread', toPlace: 'port' }]);
    expect(read({ trucks: [{ trip: { cargo: 'special', legs: [{ toPlace: 'port' }, { toPlace: 'ksiaz' }] } }] })).toMatchObject({ trucks: [{ trip: { cargo: "A knight's armour" } }] });
    // The diary of a vehicle knows only the city.
    expect(read({ cargo: 'special', to: 'wroclaw' })).toEqual({ cargo: 'special load', to: 'wroclaw' });
    expect(read({ cargo: null })).toEqual({ cargo: null });
  });

  it('lets a van drive back to its own city, which no other place does', () => {
    learnLoads([{ id: 'ksiaz', load: 'x' }] as NonNullable<World['specialPlaces']>);
    const van = (placeId: string) => ({ id: 1, type: 'van', cityId: 'wroclaw', placeId, trip: null, own: { driver: {} } }) as unknown as Truck;
    const wroclaw = { id: 'wroclaw', lon: 17, lat: 51 } as City;
    expect(['ksiaz', 'wroclaw-bielany'].map((p) => emptyGoals([wroclaw], [van(p)]).length)).toEqual([1, 0]);
    expect(['ksiaz', 'wroclaw-bielany'].map((p) => fitOf(van(p), { to: 'wroclaw' }).kind)).toEqual(['now', 'there']);
  });

  it('can be seen without a load, by a van in the city beside it', () => {
    learnLoads([{ id: 'ksiaz', city: 'wroclaw', load: 'x' }] as NonNullable<World['specialPlaces']>);
    const at = (cityId: string, placeId: string, type = 'van') => ({ id: 1, type, cityId, placeId, trip: null, own: { driver: {} } }) as unknown as Truck;
    const all = [at('wroclaw', 'wroclaw-bielany'), at('prague', 'prague-ricany'), at('wroclaw', 'ksiaz'), at('wroclaw', 'wroclaw-bielany', 'truck')];
    expect(all.map((t) => fitOf(t, { to: 'ksiaz' }).kind)).toEqual(['now', 'away', 'there', 'wrongType']);
  });

  it('has its own name in a sentence', () => {
    const list = [{ id: 'port', name: 'Alberthafen river port', kind: 'port' }, { id: 'bastei', name: 'Bastei', kind: 'special' }] as Place[];
    const names: Names = { city: () => 'Dresden', place: (id) => list.find((p) => p.id === id) };
    expect(standsAt(names, 'dresden', 'bastei').at).toBe('at Bastei');
    expect(laneText(names, { from: 'dresden', to: 'dresden', fromPlace: 'port', toPlace: 'bastei' })).toBe('Alberthafen to Bastei');
    expect(laneText(names, { from: 'prague', to: 'dresden', fromPlace: 'x', toPlace: 'bastei' })).toBe('Dresden to Bastei');
  });
});

describe('a postcard', () => {
  it('has an address of its own', () => {
    for (const at of ['/notebook/cards', '/notebook/cards/strbske-pleso', '/map?place=ksiaz']) expect(formatAddress(parseAddress(at))).toBe(at);
  });

  it('has no name when the player drove', () => {
    expect(signedBy({ driver: { name: 'You', face: 1 } } as Postcard)).toBeNull();
    expect(signedBy({ driver: { name: 'Marta', face: 1 } } as Postcard)).toBe('Marta');
  });

  it('is announced in the mail', () => {
    expect(headline({ kind: 'postcard', cause: '', truckName: 'Flea', near: 'Hallstatt' } as DriverMessage)).toBe('A postcard from Hallstatt');
  });
});
