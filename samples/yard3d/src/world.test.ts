import { type Mesh, Scene } from 'three';
import { expect, it, vi } from 'vitest';
import { examplePlots } from './examples';
import type { TruckOptions } from './models/truck';
import type { Stage } from './stage';
import { World } from './world';

const truck: TruckOptions = { paint: '#d8382e', cab: 'large', spoiler: false, sides: 'plain', extraLights: false, wheels: 'steel', wear: 0 };

function setup() {
  const stage = { scene: new Scene(), show: vi.fn(), refresh: vi.fn(), redraw: vi.fn() };
  const world = new World(stage as unknown as Stage);
  world.setTruck(truck);
  world.setYard({ size: 'large', plots: examplePlots('large', 'full'), selected: 0 });
  const visible = () => stage.scene.children.filter((model) => model.visible).map((model) => model.name).sort();
  return { stage, world, visible };
}

it('shows only the truck and its place, or only the yard', () => {
  const { world, visible } = setup();
  world.show('truck');
  expect(visible()).toEqual(['layby', 'truck']);
  world.show('yard');
  expect(visible()).toHaveLength(4 + 10);
  expect(visible()).not.toContain('layby');
});

it('removes and frees the old yard when the size changes', () => {
  const { stage, world, visible } = setup();
  world.show('yard');
  const old = stage.scene.children.filter((model) => !['truck', 'marker', 'layby'].includes(model.name));
  const freed = old.map((model) => vi.spyOn((model.children[0] as Mesh).geometry, 'dispose'));
  world.setYard({ size: 'small', plots: examplePlots('small', 'growing'), selected: 0 });
  expect(visible()).toEqual(['marker', 'office-2', 'parked-trucks', 'site', 'truck', 'warehouse-1', 'yard']);
  for (const call of freed) expect(call).toHaveBeenCalledOnce();
});

it('rebuilds nothing when only the wear changes', () => {
  const { stage, world } = setup();
  world.show('yard');
  const before = [...stage.scene.children];
  stage.refresh.mockClear();
  world.setTruck({ ...truck, wear: 0.7 });
  expect(stage.scene.children).toEqual(before);
  expect(stage.refresh).not.toHaveBeenCalled();
});
