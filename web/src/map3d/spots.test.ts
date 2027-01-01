import { Box3, Mesh, MeshBasicMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { natureOf } from '../yard/outside';
import { footprints, isBerth, isLand, lookOf, type SpotKind } from './footprints';
import { baysOf, createSpot, fromRoad, Spots } from './spots';

const kinds = Object.keys(footprints).filter((kind): kind is SpotKind => !kind.startsWith('yard-') && !isBerth(kind) && !isLand(kind));

describe.each(kinds)('the model of %s', (kind) => {
  const [mesh] = createSpot(kind, natureOf('summer')).children as [Mesh];

  it('stays on its own ground', () => {
    const { min, max } = new Box3().setFromObject(mesh);
    const { left, right, back, front } = footprints[kind];
    // The arm of a lamp or a crane may reach over a little.
    expect(min.x).toBeGreaterThan(left - 3.5);
    expect(max.x).toBeLessThan(right + 3.5);
    expect(min.z).toBeGreaterThan(back - 1);
    expect(max.z).toBeLessThan(front + 1);
  });

  it('has free places for vehicles, all on its ground and none on top of another', () => {
    const bays = baysOf(kind);
    const { left, right, back, front } = footprints[kind];
    expect(bays.length).toBeGreaterThan(1);
    for (const { x, z } of bays) {
      expect(Math.min(x - left, right - x)).toBeGreaterThan(1.3);
      expect(Math.min(z - 6.3 - back, front - z - 6.3)).toBeGreaterThan(0);
    }
    for (const [i, a] of bays.entries()) for (const b of bays.slice(i + 1)) expect(Math.abs(a.x - b.x)).toBeGreaterThan(2.9);
  });

  it('is small enough for many of them', () => {
    expect(mesh.geometry.getIndex()!.count / 3).toBeLessThan(26_000);
  });
});

describe('vehicles at a stop', () => {
  const spots = new Spots('summer', new MeshBasicMaterial());
  spots.add([{ id: 'p', kind: 'parking', x: 100, z: 200, turn: 0.5, high: 7, low: 6 }, { id: 'yard 1', kind: 'yard-small', x: 0, z: 0, turn: 0, high: 0, low: 0 }]);
  const all = Array.from({ length: 30 }, (_, i) => ({ id: i + 1, spot: 'p' }));

  it('each get an own place, and nobody gets one when it is full', () => {
    spots.park(all);
    const places = all.map(({ id }) => spots.bayOf(id)).filter((b) => b !== null);
    expect(places).toHaveLength(baysOf('parking').length);
    expect(new Set(places.map((b) => `${b.x.toFixed(1)} ${b.z.toFixed(1)}`)).size).toBe(places.length);
  });
  it('keep it until they leave, and then it is free for another one', () => {
    spots.park([{ id: 1, spot: 'p' }, { id: 2, spot: 'p' }]);
    const [first, second] = [spots.bayOf(1), spots.bayOf(2)];
    spots.park([{ id: 2, spot: 'p' }, { id: 3, spot: 'p' }]);
    expect(spots.bayOf(1)).toBeNull();
    expect(spots.bayOf(2)).toEqual(second);
    expect(spots.bayOf(3)).toEqual(first);
    spots.park([{ id: 2, spot: null }, { id: 3, spot: 'unknown' }, { id: 4, spot: 'yard 1' }]);
    expect([2, 3, 4].map((id) => spots.bayOf(id))).toEqual([null, null, null]);
  });
});

describe('the way of a vehicle to its place', () => {
  const spots = new Spots('summer', new MeshBasicMaterial());
  spots.add([{ id: 'p', kind: 'warehouse', x: 1000, z: 2000, turn: 1.2, high: 7, low: 6 }]);
  spots.park([{ id: 1, spot: 'p' }]);
  const gate = spots.poseOf(1, 0, { x: 0, z: 0 })!;

  it('begins on the road when that is near, and goes to its place', () => {
    const road = { x: gate.x + 30, z: gate.z - 20 };
    const start = spots.poseOf(1, -fromRoad, road)!;
    expect([start.x, start.z].map(Math.round)).toEqual([road.x, road.z].map(Math.round));
    expect(spots.poseOf(1, 1, road)).toEqual(spots.bayOf(1));
  });
  it('begins at the gate when the road is far away', () => {
    expect(spots.poseOf(1, -fromRoad, { x: gate.x + 300, z: gate.z })).toMatchObject({ x: gate.x, z: gate.z });
  });
  it('takes the sign along, and lets it go afterwards', () => {
    const half = spots.poseOf(1, 0.5, gate)!;
    expect(spots.placeOf(1)).toEqual(half);
    spots.park([]);
    expect(spots.placeOf(1)).toBeNull();
    expect(spots.poseOf(1, 0.5, gate)).toBeNull();
  });
});

describe('the look of a stop', () => {
  it('has pumps only where vehicles can fill up', () => {
    expect([lookOf({ kind: 'services', fuel: false }), lookOf({ kind: 'services', fuel: true }), lookOf({ kind: 'parking', fuel: false }), lookOf({ kind: 'rest_area', fuel: true }), lookOf({ kind: 'fuel', fuel: true })])
      .toEqual(['rest_area', 'services', 'parking', 'services', 'fuel']);
  });
});
