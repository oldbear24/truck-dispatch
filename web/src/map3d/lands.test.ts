import { MeshBasicMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import type { LandOnMap } from '../map/land';
import type { LandPlaceView } from '../yard/models/lineLand';
import { Lands } from './lands';
import { Spots } from './spots';
import type { Site } from './yards';

const nothing: LandPlaceView = { kind: null, level: 0, site: null };
const land = (id: string, key: string): LandOnMap => ({ id, key, kind: 'train', size: 'small', along: [], make: () => ({ company: { name: 'Test', colours: ['#ffb81c', '#f4f6f7'] }, places: { crane: nothing, works: nothing, plots: [] } }) });
const site = (id: string, x: number): Site => ({ id, kind: 'train-land-small', x, z: 0, turn: 0, high: 5, low: 4 });
const [near, base] = [{ x: 0, y: 200, z: 0 }, { x: 0, z: 0 }];

describe('the own land on the map in 3D', () => {
  it('is there near by, one in each picture, changes when something is built, and is gone far away', () => {
    const lands = new Lands('summer', new MeshBasicMaterial());
    lands.add([site('a', 0), site('b', 400), { ...site('c', 800), kind: 'terminal' }]);
    lands.list = [land('a', '1'), land('b', '1'), land('without a place', '1')];
    expect([lands.step(near, base), lands.group.children.length]).toEqual([true, 1]);
    expect([lands.step(near, base), lands.group.children.length]).toEqual([true, 2]);
    expect(lands.step(near, base)).toBe(false);
    const [first, second] = lands.group.children;
    lands.list = [land('a', '2'), land('b', '1')];
    expect(lands.step(near, base)).toBe(true);
    expect(lands.group.children).toContain(second);
    expect(lands.group.children).not.toContain(first);
    expect([lands.step({ ...near, x: 90_000 }, base), lands.group.children.length]).toEqual([true, 0]);
  });
  it('has its middle on its ground, which begins at the left end of the largest one', () => {
    const lands = new Lands('summer', new MeshBasicMaterial());
    lands.add([site('a', 100)]);
    expect(lands.middleOf('a')).toEqual({ x: 100 - 79.5 + 43, z: -22.75 });
    expect(lands.middleOf('nobody')).toBeNull();
  });
  it('is no car park', () => {
    const spots = new Spots('summer', new MeshBasicMaterial());
    spots.add([site('a', 0)]);
    expect(spots.middleOf('a')).toBeNull();
  });
});
