import { describe, expect, it } from 'vitest';
import type { Points } from '../ride/tiles';
import type { YardSize } from '../yard/plan';
import type { Building, Tile, Way } from './tile';
import { footprints, isBerth, isLand, type SpotKind } from './footprints';
import { createTown, doMeet, type Lot, rectangle } from './town';

const boxOf = (p: Points): Building['box'] => { const [x, z] = [0, 1].map((k) => [...p].filter((_, i) => i % 2 === k)) as [number[], number[]]; return [Math.min(...x), Math.min(...z), Math.max(...x), Math.max(...z)]; };
const street = (...points: number[]): Way => ({ kind: 'street', points: points as unknown as Points, box: boxOf(points as unknown as Points), isBridge: false, isTunnel: false, isOneWay: false, isSiding: false });
const hall = (x: number, z: number, wide: number, deep: number, turn = 0): Building => { const ring = rectangle(x, z, turn, wide, deep); return { rings: [ring], box: boxOf(ring), high: 8, area: wide * deep }; };
const tileWith = (ways: Way[], buildings: Building[]): Tile => ({ size: 2000, areas: [], ways, buildings, places: [], towers: [] });
const lot = (size: YardSize, x = 1000, z = 1000, id = '1'): Lot => ({ id, kind: `yard-${size}`, x, z });

describe('two shapes', () => {
  const ring = rectangle(0, 0, 0, 20, 20);
  it('meet when only a corner, only the middle or only the sides are in common', () => {
    expect(doMeet(ring, [rectangle(14, 14, 0, 10, 10)])).toBe(true);
    expect(doMeet(ring, [rectangle(0, 0, 0, 4, 4)])).toBe(true);
    expect(doMeet(ring, [rectangle(0, 0, 0, 200, 200)])).toBe(true);
    expect(doMeet(ring, [rectangle(0, 0, 0, 60, 4)])).toBe(true);
    expect(doMeet(ring, [rectangle(30, 0, 0, 10, 10)])).toBe(false);
  });
});

describe('a yard on the 3D map', () => {
  // Halls on both sides of the street, except for a gap on one side
  const halls = () => Array.from({ length: 24 }, (_, i) => 100 + i * 75).flatMap((x) => [hall(x, 960, 60, 50, 0.1), ...(x > 1150 && x < 1420 ? [] : [hall(x, 1040, 60, 50, -0.1)])]);

  it('stands beside its road and cuts into no building', () => {
    for (const size of ['small', 'medium', 'large'] as const) {
      const tile = tileWith([street(20, 1000, 1980, 1000)], halls());
      const count = tile.buildings.length;
      const { placed: [yard], houses } = createTown(tile, [lot(size)]);
      expect(yard).toBeDefined();
      expect(tile.buildings).toHaveLength(count);
      expect(tile.buildings.filter((b) => doMeet(yard!.ring, b.rings))).toEqual([]);
      expect(houses.filter((h) => doMeet(yard!.ring, [rectangle(h.x, h.z, h.turn, h.width, h.depth)]))).toEqual([]);
    }
  });

  it('stays where it is when it grows', () => {
    const [small, large] = (['small', 'large'] as const).map((size) => createTown(tileWith([street(20, 1000, 1980, 1000)], halls()), [lot(size)]).placed[0]!);
    expect([small!.x, small!.z, small!.turn]).toEqual([large!.x, large!.z, large!.turn]);
  });

  it('has no building left inside where there is no free place', () => {
    const everywhere = Array.from({ length: 900 }, (_, i) => hall(40 + (i % 30) * 65, 40 + Math.floor(i / 30) * 65, 58, 58));
    const tile = tileWith([street(20, 1000, 1980, 1000)], everywhere);
    const { placed: [yard] } = createTown(tile, [lot('small')]);
    expect(tile.buildings.filter((b) => doMeet(yard!.ring, b.rings))).toEqual([]);
  });

  it('leaves the first one where it is, and no two share the land', () => {
    const make = (...lots: ReturnType<typeof lot>[]) => createTown(tileWith([street(20, 1000, 1980, 1000)], []), lots).placed;
    const [alone] = make(lot('small'));
    const [first, second] = make(lot('small'), lot('medium', 1010, 1000, '2'));
    expect(first).toEqual(alone);
    expect(second!.id).toBe('2');
    expect(doMeet(first!.ring, [second!.ring])).toBe(false);
  });

  it('gives every kind of place its ground, and leaves a stop out where there is none', () => {
    const kinds = Object.keys(footprints).filter((kind): kind is SpotKind => !kind.startsWith('yard-') && !isBerth(kind) && !isLand(kind));
    for (const kind of kinds) {
      const near = { id: kind, kind, x: 1280, z: 1000 };
      const tile = tileWith([street(20, 1000, 1980, 1000)], halls());
      const { placed: [place] } = createTown(tile, [near]);
      expect(place, kind).toMatchObject({ id: kind, kind });
      expect(tile.buildings.filter((b) => doMeet(place!.ring, b.rings))).toEqual([]);
      const full = Array.from({ length: 900 }, (_, i) => hall(40 + (i % 30) * 65, 40 + Math.floor(i / 30) * 65, 64, 64));
      expect(createTown(tileWith([street(20, 1000, 1980, 1000)], full), [near]).placed, kind).toEqual([]);
    }
  });

  it('puts a fuel station where a whole service area has no room', () => {
    // Between two halls there are 50 metres, and a service area needs 88.
    const row = Array.from({ length: 13 }, (_, i) => 60 + i * 150).flatMap((x) => [hall(x, 1045, 100, 60), hall(x, 955, 100, 60)]);
    const stop: Lot = { id: 's', kind: 'services', x: 1035, z: 1000 };
    expect(createTown(tileWith([street(20, 1000, 1980, 1000)], row), [stop]).placed.map(({ id, kind }) => [id, kind])).toEqual([['s', 'fuel']]);
  });

  it('puts a stop at the motorway, and never a place to load', () => {
    const motorway = { ...street(20, 1000, 1980, 1000), kind: 'motorway' } as Way;
    const at = (kind: Lot['kind']): Lot => ({ id: kind, kind, x: 1000, z: 1000 });
    expect(createTown(tileWith([motorway], []), [at('services'), at('warehouse')]).placed.map(({ kind }) => kind)).toEqual(['services']);
  });
});

describe('a place along the rails or the water', () => {
  const rails: Way = { ...street(0, 1000, 2000, 1000), kind: 'rail' };
  const along = [600, 1000, 1600, 1000] as unknown as Points;
  it('lies beside the rails with its front to them, where nothing is in its way', () => {
    // On the northern side there are halls everywhere.
    const tile = tileWith([rails], Array.from({ length: 24 }, (_, i) => hall(100 + i * 75, 970, 70, 40)));
    const { placed: [found], houses } = createTown(tile, [{ id: 't', kind: 'terminal', x: 600, z: 1000, along }]);
    expect(found).toMatchObject({ id: 't', kind: 'terminal' });
    expect(found!.z).toBeGreaterThan(1004);
    expect(found!.z).toBeLessThan(1012);
    // Its front looks to the north.
    expect(Math.cos(found!.turn)).toBeCloseTo(-1);
    expect(tile.buildings).toHaveLength(24);
    expect(houses.filter((h) => doMeet(found!.ring, [rectangle(h.x, h.z, h.turn, h.width, h.depth)]))).toEqual([]);
  });
  it('rather goes further along the rails than over a street, where its cranes would not reach a train', () => {
    // On both sides there is a street near the rails, but only for the first part.
    const tile = tileWith([rails, street(300, 1012, 820, 1012), street(300, 988, 820, 988)], []);
    const { placed: [found] } = createTown(tile, [{ id: 't', kind: 'terminal', x: 600, z: 1000, along }]);
    expect(Math.abs(found!.z - 1000)).toBeLessThan(14);
    expect(found!.x).toBeGreaterThan(880);
  });
  it('stands at the edge of the water, and not in it', () => {
    const tile = tileWith([], []);
    tile.areas.push({ ground: 'water', rings: [[0, 940, 2000, 940, 2000, 1050, 0, 1050] as unknown as Points], box: [0, 940, 2000, 1050], shade: 0 });
    const { placed: [found] } = createTown(tile, [{ id: 'q', kind: 'quay', x: 600, z: 1000, along }]);
    expect(found).toBeDefined();
    const isNorth = found!.z < 1000;
    expect(Math.abs(found!.z - (isNorth ? 940 : 1050))).toBeLessThan(6);
    expect(Math.sign(Math.cos(found!.turn))).toBe(isNorth ? 1 : -1);
  });
  it('is left out where there is no water, or no room', () => {
    expect(createTown(tileWith([], []), [{ id: 'q', kind: 'quay', x: 600, z: 1000, along }]).placed).toEqual([]);
    const roads = Array.from({ length: 60 }, (_, i) => street(500, 880 + i * 4, 1500, 880 + i * 4));
    expect(createTown(tileWith([rails, ...roads], []), [{ id: 't', kind: 'terminal', x: 600, z: 1000, along }]).placed).toEqual([]);
  });
});

describe('the own land of a company at a line', () => {
  const rails: Way = { ...street(0, 1000, 2000, 1000), kind: 'rail' };
  const along = [600, 1000, 1600, 1000] as unknown as Points;
  const at = (kind: Lot['kind']): Lot => ({ id: 'own', kind, x: 600, z: 1000, along });
  const cornersOf = (ring: Points) => Array.from({ length: 4 }, (_, i) => [Math.round(ring[i * 2]!), Math.round(ring[i * 2 + 1]!)].join());
  it('stays where it is when it grows, and only takes more ground to its right and its back', () => {
    const made = (['small', 'medium', 'large'] as const).map((size) => createTown(tileWith([rails], []), [at(`train-land-${size}`)]).placed[0]!);
    for (const one of made) expect([one.x, one.z, one.turn]).toEqual([made[0]!.x, made[0]!.z, made[0]!.turn]);
    const [small, medium, large] = made.map(({ ring }) => cornersOf(ring));
    // One corner at the front never moves.
    expect(small!.filter((c) => medium!.includes(c) && large!.includes(c))).toHaveLength(1);
  });
  it('rather lies some way off than on other tracks', () => {
    const tracks = Array.from({ length: 12 }, (_, i): Way => ({ ...street(0, 1000 + (i - 6) * 9, 2000, 1000 + (i - 6) * 9), kind: 'rail' }));
    const { placed: [found] } = createTown(tileWith(tracks, []), [at('train-land-large')]);
    expect(Math.abs(found!.z - 1000)).toBeGreaterThan(40);
    expect(tracks.filter((t) => doMeet(found!.ring, [rectangle(1000, t.points[1]!, 0, 2000, 2)]))).toEqual([]);
  });
  it('has no wagons of others on it', () => {
    const tile = tileWith([rails], []);
    tile.areas.push({ ground: 'rails', rings: [[0, 850, 2000, 850, 2000, 1150, 0, 1150] as unknown as Points], box: [0, 850, 2000, 1150], shade: 0 });
    const { placed: [found], wagons } = createTown(tile, [at('train-land-large')]);
    expect(wagons.length).toBeGreaterThan(20);
    expect(wagons.filter((w) => doMeet(found!.ring, [rectangle(w.x, w.z, w.turn, 14, 3)]))).toEqual([]);
  });
  it('has its wall in the water, also where the bank is slanting', () => {
    const tile = tileWith([], []);
    tile.areas.push({ ground: 'water', rings: [[0, 940, 2000, 960, 2000, 1050, 0, 1060] as unknown as Points], box: [0, 940, 2000, 1060], shade: 0 });
    const { placed: [found] } = createTown(tile, [at('boat-land-large')]);
    const isNorth = found!.z < 1000;
    const bank = isNorth ? 940 + found!.x / 100 : 1060 - found!.x / 200;
    expect(Math.abs(found!.z - bank)).toBeLessThan(4);
  });
  it('is on the side of the river where its port is', () => {
    for (const z of [800, 1250]) {
      const tile = tileWith([], []);
      tile.areas.push({ ground: 'water', rings: [[0, 940, 2000, 940, 2000, 1060, 0, 1060] as unknown as Points], box: [0, 940, 2000, 1060], shade: 0 });
      const { placed: [found] } = createTown(tile, [{ ...at('boat-land-large'), near: { x: 2600, z } }]);
      expect(Math.sign(found!.z - 1000)).toBe(Math.sign(z - 1000));
    }
  });
  it('leaves room for the wings of everybody on the taxiway', () => {
    const { placed: [found] } = createTown(tileWith([{ ...rails, kind: 'taxiway' }], []), [at('plane-land-medium')]);
    expect(Math.abs(found!.z - 1000)).toBeGreaterThanOrEqual(30);
  });
  it('is somewhere, even where everything is full, because somebody has paid for it', () => {
    const roads = Array.from({ length: 60 }, (_, i) => street(500, 880 + i * 4, 1500, 880 + i * 4));
    expect(createTown(tileWith([rails, ...roads], []), [at('train-land-medium')]).placed).toHaveLength(1);
  });
});
