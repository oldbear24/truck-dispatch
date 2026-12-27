import { Box3, type Group, Mesh, Points } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { type BuildingKind, createBuilding, type Level, plotSize } from './buildings';
import { dispose } from './kit';
import { solid } from './materials';
import { createSite } from './site';
import { createLayby } from './layby';
import { createParkedTrucks } from './parked';
import { plans } from './plans';
import { createTruck, setWear, type TruckOptions } from './truck';
import { createPlot, createYard } from './yard';

const basic: TruckOptions = { paint: '#d8382e', cab: 'large', spoiler: false, sides: 'plain', extraLights: false, wheels: 'steel', wear: 0 };
const body = (model: Group) => model.children[0] as Mesh;
const shape = (model: Group) => Array.from(body(model).geometry.getAttribute('position').array).join();
const triangles = (model: Group) => body(model).geometry.getIndex()!.count / 3;
const size = (model: Group) => new Box3().setFromObject(body(model), true);

describe('truck', () => {
  it('stands exactly on the ground with every kind of wheel', () => {
    for (const wheels of ['steel', 'alloy', 'covers'] as const) {
      expect(size(createTruck({ ...basic, wheels })).min.y).toBeCloseTo(0, 3);
    }
  });

  it('looks different with every upgrade', () => {
    const changes: Partial<TruckOptions>[] = [
      {}, { cab: 'small' }, { spoiler: true }, { sides: 'skirts' }, { sides: 'tank' }, { extraLights: true }, { wheels: 'alloy' }, { wheels: 'covers' },
    ];
    expect(new Set(changes.map((change) => shape(createTruck({ ...basic, ...change })))).size).toBe(changes.length);
  });

  it('gets dirty without a new model', () => {
    const [clean, dirty] = [createTruck(basic), createTruck(basic)];
    setWear(dirty, 0.8);
    const wear = (model: Group) => (body(model).material as typeof solid).userData.wear.value;
    expect([wear(clean), wear(dirty)]).toEqual([0, 0.8]);
  });
});

describe('yard', () => {
  const kinds: BuildingKind[] = ['workshop', 'warehouse', 'office', 'fuel', 'wash'];
  const levels: Level[] = [1, 2, 3];

  it.each(kinds)('has a %s that grows with every level and stays on its plot', (kind) => {
    const boxes = levels.map((level) => size(createBuilding(kind, level)));
    expect(boxes[1]!.max.y).toBeGreaterThan(boxes[0]!.max.y);
    expect(boxes[2]!.max.y).toBeGreaterThan(boxes[1]!.max.y);
    for (const { min, max } of boxes) {
      expect(Math.max(-min.x, max.x)).toBeLessThan(plotSize.width / 2 + 0.3);
      expect(Math.max(-min.z, max.z)).toBeLessThan(plotSize.depth / 2 + 0.3);
    }
  });

  it('shows a site while something is being built', () => {
    const { medium } = plans;
    expect(createPlot(medium, 0, { building: 'office', level: 2, inWork: true }).name).toBe('site');
    expect(createPlot(medium, 0, { building: 'office', level: 2, inWork: false }).name).toBe('office-2');
    expect(createPlot(medium, 0, { building: 'free', level: 1, inWork: false }).name).toBe('free-plot');
  });

  it.each([['small', 45_000], ['medium', 60_000], ['large', 110_000]] as const)('is light enough for phones when the %s one is full', (size, limit) => {
    const plan = plans[size];
    const allowed = kinds.filter((kind) => plan.allowed[kind]);
    const largest = Math.max(...allowed.flatMap((kind) => levels.map((level) => triangles(createBuilding(kind, level)))));
    const full = triangles(createYard(plan)) + triangles(createParkedTrucks(plan, basic.paint)) + plan.plots.length * largest;
    expect(full + triangles(createTruck({ ...basic, extraLights: true }))).toBeLessThan(limit);
  });
});

it('makes only numbers that can be drawn', () => {
  for (const model of [createTruck(basic), createYard(plans.large), createYard(plans.small), createLayby(), createSite(), createBuilding('office', 3)]) {
    for (const name of ['position', 'normal', 'color']) {
      expect(body(model).geometry.getAttribute(name).array.every(Number.isFinite)).toBe(true);
    }
  }
});

it('frees its own geometry and material but keeps the shared ones', () => {
  const truck = createTruck({ ...basic, extraLights: true });
  const parts = truck.children.filter((part) => part instanceof Mesh || part instanceof Points) as Mesh[];
  const freed = parts.map((part) => vi.spyOn(part.geometry, 'dispose'));
  const own = vi.spyOn(body(truck).material as typeof solid, 'dispose');
  const kept = vi.spyOn(solid, 'dispose');
  dispose(truck);
  dispose(createBuilding('workshop', 1));
  expect(parts.length).toBe(3);
  for (const call of freed) expect(call).toHaveBeenCalledOnce();
  expect(own).toHaveBeenCalledOnce();
  expect(kept).not.toHaveBeenCalled();
});
