import { Box3, type Group, Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import { landPlans, loaderSize, worksSize } from '../landPlan';
import { createLineLand } from '../models/lineLand';
import { natureOf } from '../outside';
import { plotSize, type YardSize, yardSizes } from '../plan';
import { decorSlots, type YardLook } from './catalogue';
import { landFlags, landItemName, landSign, landSlots, landSpots, landViewOf } from './landSpots';
import { itemsFor, put } from './rules';
import { room } from './spots';

interface Box { x0: number; x1: number; z0: number; z1: number }
const boxOf = (x: number, z: number, wide: number, deep: number): Box => ({ x0: x - wide / 2, x1: x + wide / 2, z0: z - deep / 2, z1: z + deep / 2 });
const hits = (a: Box, b: Box) => a.x0 < b.x1 - 0.01 && b.x0 < a.x1 - 0.01 && a.z0 < b.z1 - 0.01 && b.z0 < a.z1 - 0.01;
/** Everything on a land where something else stands, or where somebody drives. */
const taken = (size: YardSize): [string, Box][] => {
  const { wide, works, crane, plots, lane } = landPlans[size];
  const right = wide / 2;
  const lamps = Array.from({ length: Math.ceil((wide - 18) / 30) }, (_, i): [string, Box] => [`lamp ${i}`, boxOf(-right + 12 + i * 30, lane + 3.3, 0.8, 0.8)]);
  return [
    ['works', boxOf(works, -worksSize.deep / 2, worksSize.wide, worksSize.deep)], ['crane', boxOf(crane, -loaderSize.deep / 2, loaderSize.wide, loaderSize.deep)],
    ['lane', boxOf(0, lane, wide, 5)], ['house', boxOf(right - 1.75, lane + 6.3, 3, 2.8)], ['goods', { x0: crane + loaderSize.wide / 2 + 3, x1: right - 7, z0: -22.1, z1: -7 }],
    ['trees of the land', boxOf(right - 6.8, lane + 6.3, 3.6, 2.4)], ['tree behind the works', boxOf(-right + 2, -worksSize.deep - 3.4, 2, 2)], ...lamps,
    ...plots.map(({ x, z, turn }, i): [string, Box] => [`plot ${i + 1}`, turn ? boxOf(x, z, plotSize.depth, plotSize.width) : boxOf(x, z, plotSize.width, plotSize.depth)]),
  ];
};

describe.each(yardSizes)('decoration on %s land', (size) => {
  const spots = Object.entries(landSpots[size]).map(([slot, at]): [string, Box] => { const { x, z } = room[decorSlots[slot as keyof typeof decorSlots].kind as keyof typeof room]; return [slot, boxOf(at.x, at.z, x, z)]; });
  const flags = landFlags(size).map(({ x, z }, i): [string, Box] => [`flag ${i}`, boxOf(x, z, 0.5, 0.5)]);
  it('stands on free ground inside the fence', () => {
    const { wide, deep } = landPlans[size];
    for (const [i, [name, box]] of [...spots, ...flags].entries()) {
      expect(box.x0, name).toBeGreaterThan(-wide / 2); expect(box.x1, name).toBeLessThan(wide / 2); expect(box.z0, name).toBeGreaterThan(-deep); expect(box.z1, name).toBeLessThan(0);
      for (const [other, there] of [...taken(size), ...spots.slice(i + 1)]) expect(hits(box, there), `${name} and ${other}`).toBe(false);
    }
  });
  it('has a place in the picture for everything that is not everywhere', () => {
    expect(landSlots(size).filter((slot) => !landViewOf(slot, size))).toEqual(['wall', 'lamps']);
    expect(landSlots(size).some((slot) => slot === 'gate' || slot === 'kennel' || slot.startsWith('front'))).toBe(false);
  });
  it('can be built with everything from the catalogue, and keeps the front open', () => {
    const places = { crane: { kind: null, level: 0, site: null }, works: { kind: null, level: 0, site: null }, plots: [] } as const;
    const build = (look?: YardLook): Group => createLineLand('train', size, places, natureOf('winter'), { name: 'Test', colours: ['#ffb81c', '#f4f6f7'], ...(look && { look }) });
    const corners = (g: Group) => { let n = 0; g.traverse((o) => { if (o instanceof Mesh) n += o.geometry.getAttribute('position').count; }); return n; };
    const plain = corners(build());
    expect(corners(build({}))).toBe(plain);
    for (const slot of landSlots(size)) for (const item of itemsFor(slot)) {
      const look = put({}, slot, item.id);
      if (item.price > 0) expect(corners(build(look)), `${item.id} in ${slot}`).not.toBe(plain);
    }
    const full = build(Object.fromEntries(landSlots(size).map((slot) => [slot, itemsFor(slot).at(-1)!.id])));
    expect(new Box3().setFromObject(full).max.y).toBeGreaterThan(5);
  }, 30_000);
});

it('calls the free fence by its own name, because it is no wall of bricks', () => {
  expect([landItemName('wall-brick'), landItemName('wall-wood')]).toEqual(['Simple fence', undefined]);
  expect(landSign('small').x).toBeLessThan(landPlans.small.wide / 2);
});
