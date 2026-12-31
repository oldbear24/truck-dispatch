import { PerspectiveCamera } from 'three';
import { expect, test } from 'vitest';
import { createPath } from '../path';
import type { Piece } from '../pieces';
import { airOf } from '../weather';
import { FindScene } from './findScene';
import type { Materials } from './materials';
import type { Scenery } from './scenery';

const [origin, size] = [{ x: 1000, y: 40, z: -500 }, { width: 800, height: 600 }];
const now = { day: 4, season: 'summer' as const, hour: 13, air: airOf({ season: 'summer' }, 13) };
const path = createPath([[14, 50, 0], [14.2, 50, 600], [14.4, 50, 1200]], 60);

/** A camera 20 m to the side of the truck, and a cow and a train behind the truck. `land` is the height of the land there. */
function createRide(land: (x: number, z: number) => number | null = () => 40) {
  const things: { thing: keyof Piece['things']; x: number; y: number; z: number; turn: number; width: number; height: number; depth: number; shade: number }[] = [
    { thing: 'cow', x: 1000, y: 40, z: -540, turn: 0, width: 1, height: 1, depth: 1, shade: 0 },
  ];
  const scenery = { spots: () => [], thingsNear: () => things, landAt: land, heightAt: () => 40 } as unknown as Scenery;
  const finds = new FindScene(path, scenery, {} as Materials);
  const camera = new PerspectiveCamera(50, size.width / size.height, 0.1, 2000);
  camera.position.set(0, 5, 20);
  camera.lookAt(0, 1, -40);
  camera.updateMatrixWorld();
  return { finds, tap: (x: number, y: number, isOther = false) => finds.tap(x, y, size.width, size.height, camera, origin, now, isOther, 1000) };
}

test('a tap finds what lies under the finger, and nothing beside it', () => {
  const { tap } = createRide();
  expect(tap(400, 300)?.sticker).toBe('cow');
  expect(tap(150, 300)).toBeNull();
  expect(tap(400, 80)).toBeNull();
});

test('nothing is found behind a hill', () => {
  const { tap } = createRide((_, z) => (z < -510 && z > -530 ? 70 : 40));
  expect(tap(400, 300)).toBeNull();
});

test('a car from close by shows its plate, and the vehicle of somebody else is one, too', () => {
  const { finds, tap } = createRide();
  finds.begin();
  let id = 0;
  // Not every car is a usual one.
  while (finds.drive(id, 'motorway', now, 0, 0, 0, 0, 1, () => 'SK')) { finds.begin(); id++; }
  // It is nearer than the cow, and so lower in the picture.
  expect(tap(400, 394)?.sticker).toBe('plate-sk');
  finds.begin();
  expect(tap(400, 394, true)?.sticker).toBe('other-truck');
});
