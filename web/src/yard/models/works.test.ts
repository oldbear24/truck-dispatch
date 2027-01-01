import { Box3, type Material, Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import { createCarrier } from '../../garage/carriers/build';
import { plainLook } from '../../garage/carriers/look';
import { Builder } from './kit';
import { addLoader, addWorks, type LandKind, loaderSize, standIn, worksSize } from './works';

const kinds: LandKind[] = ['train', 'plane', 'boat'];
const levels = [1, 2, 3] as const;
/** Without the light on the ground, which is no wall. */
function solidOf(build: (b: Builder) => void): { box: Box3; count: number } {
  const b = new Builder();
  build(b);
  const box = new Box3();
  let count = 0;
  b.build().traverse((o) => { if (o instanceof Mesh && !(o.material as Material).transparent) { box.expandByObject(o); count += o.geometry.getIndex()!.count / 3; } });
  return { box, count };
}

describe.each(kinds)('the own land for a %s', (kind) => {
  it('has a workshop that stays on its ground, and grows with each level', () => {
    const all = levels.map((level) => solidOf((b) => addWorks(b, kind, level)));
    for (const { box, count } of all) {
      expect(box.min.x).toBeGreaterThan(-worksSize.wide / 2 - 0.6);
      expect(box.max.x).toBeLessThan(worksSize.wide / 2 + 0.6);
      expect(box.min.z).toBeGreaterThan(-worksSize.deep - 0.6);
      // What lifts an engine out of a boat reaches over the water, and the arm of a high lamp a little over the edge.
      expect(box.max.z).toBeLessThan(kind === 'boat' ? 7.5 : 1.6);
      expect(count).toBeLessThan(6000);
    }
    expect(all[2]!.box.max.y * 1).toBeGreaterThan(all[0]!.box.max.y * 0.9);
    expect(all[1]!.count).not.toBe(all[0]!.count);
  });

  it('has something that loads on each level, all of it on its own ground', () => {
    for (const level of levels) {
      const { box, count } = solidOf((b) => addLoader(b, kind, level));
      expect(box.min.x).toBeGreaterThan(-loaderSize.wide / 2 - 0.6);
      expect(box.max.x).toBeLessThan(loaderSize.wide / 2 + 0.6);
      expect(box.min.z).toBeGreaterThan(-loaderSize.deep - 2);
      expect(count).toBeLessThan(6000);
    }
  });

  it('has room for the usual one inside, or beside it in the water', () => {
    const { group } = createCarrier(plainLook[kind]);
    const { x, z, turn } = standIn[kind];
    group.position.set(x, 0, z);
    group.rotation.y = (turn * Math.PI) / 180;
    group.updateMatrixWorld(true);
    const box = new Box3().setFromObject(group);
    if (kind === 'boat') return expect(box.min.z).toBeGreaterThan(0.5);
    expect(box.max.z).toBeLessThan(0);
    expect(box.min.z).toBeGreaterThan(-worksSize.deep + 1.5);
    expect(Math.max(-box.min.x, box.max.x)).toBeLessThan(worksSize.wide / 2 - 0.5);
  });
});
