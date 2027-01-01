import { Box3, type Material, Mesh, type Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import { natureOf } from '../outside';
import { plotSize, yardSizes } from '../plan';
import type { BuildingLevel, SiteStep } from '../plots';
import { Builder } from './kit';
import { createLineLand, type LandPlaces, type LandPlaceView, landPlans } from './lineLand';
import { addStore, addTank } from './linePlots';
import { type LandKind, loaderSize, worksSize } from './works';

const kinds: LandKind[] = ['train', 'plane', 'boat'];
const levels = [1, 2, 3] as const;
const nature = natureOf('summer');
const company = { name: 'Test', colours: ['#ffb81c', '#f4f6f7'] as [string, string] };
/** Without the light on the ground, which is no wall. */
function solidOf(model: Object3D): { box: Box3; count: number; isSound: boolean } {
  const box = new Box3();
  let [count, isSound] = [0, true];
  model.traverse((o) => {
    if (!(o instanceof Mesh) || (o.material as Material).transparent) return;
    box.expandByObject(o);
    count += (o.geometry.getIndex()?.count ?? o.geometry.getAttribute('position').count) / 3;
    for (const name of ['position', 'color']) for (const v of o.geometry.getAttribute(name)?.array ?? []) if (!Number.isFinite(v)) isSound = false;
  });
  return { box, count, isSound };
}
const built = (build: (b: Builder) => void) => { const b = new Builder(); build(b); return solidOf(b.build()); };
const place = (kind: LandPlaceView['kind'], level: 0 | BuildingLevel, step?: SiteStep): LandPlaceView => ({ kind, level, site: step ? { level: (level + 1) as BuildingLevel, step } : null });
const places = (count: number, level: 0 | BuildingLevel, step?: SiteStep): LandPlaces => ({
  crane: place('crane', level, step), works: place('works', level, step), plots: Array.from({ length: count }, (_, i) => place((['store', 'tank', 'office'] as const)[i % 3]!, level, step)),
});

describe('the plan of the own land', () => {
  it('has the sizes and the plots that the server knows', () => {
    expect(yardSizes.map((size) => { const { wide, deep, plots } = landPlans[size]; return [wide, deep, plots.length]; })).toEqual([[86, 45.5, 3], [131, 45.5, 6], [159, 73, 10]]);
  });
  it.each(yardSizes)('has room for everything on %s land', (size) => {
    const { wide, deep, works, crane, plots, lane } = landPlans[size];
    const all = [
      { x0: works - worksSize.wide / 2, x1: works + worksSize.wide / 2, z0: -worksSize.deep, z1: 0 }, { x0: crane - loaderSize.wide / 2, x1: crane + loaderSize.wide / 2, z0: -loaderSize.deep, z1: 0 },
      { x0: -wide / 2, x1: wide / 2, z0: lane - 3, z1: lane + 2.6 },
      ...plots.map(({ x, z, turn }) => { const [w, d] = turn ? [plotSize.depth, plotSize.width] : [plotSize.width, plotSize.depth]; return { x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2 }; }),
    ];
    for (const [i, a] of all.entries()) {
      expect(a.x0).toBeGreaterThanOrEqual(-wide / 2); expect(a.x1).toBeLessThanOrEqual(wide / 2); expect(a.z0).toBeGreaterThanOrEqual(-deep); expect(a.z1).toBeLessThanOrEqual(0);
      for (const [j, b] of all.entries()) if (i < j) expect(a.x0 < b.x1 && b.x0 < a.x1 && a.z0 < b.z1 && b.z0 < a.z1, `${i} and ${j}`).toBe(false);
    }
  });
});

describe.each(kinds)('the own land for a %s', (kind) => {
  it('has a shed and a tank on each level that stay on their plot', () => {
    for (const level of levels) for (const add of [(b: Builder) => addStore(b, kind, level, nature), (b: Builder) => addTank(b, kind, level)]) {
      const { box, count, isSound } = built(add);
      expect(isSound).toBe(true);
      expect(Math.max(-box.min.x, box.max.x)).toBeLessThan(plotSize.step / 2);
      expect(-box.min.z).toBeLessThan(plotSize.depth / 2 + 0.5);
      // The arm of a lamp reaches over the lane.
      expect(box.max.z).toBeLessThan(plotSize.depth / 2 + 2.2);
      expect(count).toBeLessThan(6000);
    }
  });

  it.each(yardSizes)('is whole on %s land, finished, empty and as a building site', (size) => {
    const { wide, deep, plots } = landPlans[size];
    const count = plots.length;
    const empty: LandPlaces = { crane: place(null, 0), works: place(null, 0), plots: [] };
    for (const view of [places(count, 2), places(count, 0, 1), places(count, 0, 2), places(count, 0, 3), places(count, 1, 2), empty]) {
      const { box, count: triangles, isSound } = solidOf(createLineLand(kind, size, view, nature, company));
      expect(isSound).toBe(true);
      expect(Math.max(-box.min.x, box.max.x)).toBeLessThan(wide / 2 + 1);
      expect(box.min.z).toBeGreaterThan(-deep - 1);
      // Only what loads, and what lifts an engine out of a boat, reaches over the front.
      expect(box.max.z).toBeLessThan(13);
      expect(triangles).toBeLessThan(90_000);
    }
  });
});
