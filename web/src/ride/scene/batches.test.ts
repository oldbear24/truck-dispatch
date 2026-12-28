import { MeshBasicMaterial } from 'three';
import { expect, it } from 'vitest';
import { Ground } from './batches';

it('waits for the first piece of land without an error', () => {
  const ground = new Ground(new MeshBasicMaterial(), undefined);
  ground.fill([], { x: 0, z: 0 });
  expect(ground.mesh.geometry.drawRange.count).toBe(0);
  ground.fill([{ x: 5, z: 0, mesh: { position: new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]), tone: new Uint8Array(3), index: new Uint32Array([0, 1, 2]) } }], { x: 0, z: 0 });
  expect(ground.mesh.geometry.drawRange.count).toBe(3);
  expect(ground.mesh.geometry.getAttribute('position').getX(1)).toBe(6);
});
