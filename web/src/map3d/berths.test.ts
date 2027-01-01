import { Box3, type Material, Mesh, MeshBasicMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { natureOf } from '../yard/outside';
import { along, Berths, createBerth } from './berths';
import { footprints } from './footprints';

describe.each(['terminal', 'quay'] as const)('the model of a %s', (kind) => {
  const { still, cranes } = createBerth(kind, natureOf('summer'));
  it('stays on its ground, and only its cranes reach over the rails or the water', () => {
    // The light of a lamp is no wall.
    const box = new Box3();
    still.updateMatrixWorld(true);
    still.traverse((o) => { if (o instanceof Mesh && !(o.material as Material).transparent) box.expandByObject(o); });
    const { min, max } = box;
    const { left, right, back, front } = footprints[kind];
    expect(min.x).toBeGreaterThan(left - 3.5);
    expect(max.x).toBeLessThan(right + 3.5);
    expect(min.z).toBeGreaterThan(back - 3);
    expect(max.z).toBeLessThan(front + 18);
    let count = 0;
    still.traverse((o) => { if (o instanceof Mesh) count += o.geometry.getIndex()!.count / 3; });
    expect(count).toBeLessThan(26_000);
  });
  it('has cranes that lower their hook to the freight, and never below it or through their own beam', () => {
    for (const crane of cranes) {
      let [low, high] = [Infinity, -Infinity];
      for (let s = 0; s < 60; s += 0.5) { crane.step(s); crane.group.updateMatrixWorld(true); const box = new Box3().setFromObject(crane.group, true); [low, high] = [Math.min(low, box.min.y), Math.max(high, box.max.y)]; }
      expect(low).toBeGreaterThan(-6.5);
      expect(low).toBeLessThan(2.5);
      expect(high).toBeLessThan(40);
    }
  });
});

describe('a crane of a terminal', () => {
  it('reaches the train, also over another track', () => {
    for (const out of [5, 9, 25, 41]) {
      const { still, cranes: [crane] } = createBerth('terminal', natureOf('summer'), out);
      expect(new Box3().setFromObject(still.children.at(-1)!.parent!, true).max.z).toBeGreaterThan(out + 2);
      crane!.step(4.4);
      crane!.group.updateMatrixWorld(true);
      const hook = new Box3().setFromObject(crane!.group.children[1]!, true);
      expect((hook.min.z + hook.max.z) / 2).toBeCloseTo(out, 0);
      expect(hook.min.y).toBeLessThan(4.3);
    }
  });
});

describe('the way of a crane', () => {
  it('goes softly through its values, and begins again', () => {
    const keys = [[0, 2], [10, 6], [20, 2]] as const;
    expect([0, 5, 10, 20, 25, -10].map((s) => +along(keys, s).toFixed(3))).toEqual([2, 4, 6, 2, 4, 6]);
  });
});

describe('the places of own trains and boats on the land', () => {
  it('are there near by, one new one at a time, and gone far away', () => {
    const berths = new Berths('summer', new MeshBasicMaterial());
    const site = { x: 100, z: 200, turn: 0, high: 5, low: 4 };
    berths.add([{ ...site, id: 't', kind: 'terminal' }, { ...site, id: 'q', kind: 'quay', x: 900 }, { ...site, id: 'p', kind: 'parking' }]);
    const near = { x: 0, y: 100, z: 0 };
    expect(berths.step(near, { x: 0, z: 0 }, 1)).toBe(true);
    expect(berths.group.children).toHaveLength(1);
    berths.step(near, { x: 0, z: 0 }, 2);
    expect(berths.group.children).toHaveLength(2);
    expect(berths.step(near, { x: 0, z: 0 }, 3)).toBe(false);
    expect(berths.step({ x: 9000, y: 100, z: 0 }, { x: 0, z: 0 }, 4)).toBe(true);
    expect(berths.group.children).toHaveLength(0);
  });
});
