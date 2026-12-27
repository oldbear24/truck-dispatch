import type { BufferGeometry } from 'three';
import type { Vehicle } from '../catalogue/vehicles';
import { buildVehicle } from './build';
import type { Kit, Vec } from './kit';

/** The simple model with everything that a drawing without a graphics card needs. */
export function createFlatModel(vehicle: Vehicle, trailer?: Vehicle | null): { shape: BufferGeometry; box: { min: Vec; max: Vec }; anchors: Kit['anchors'] } {
  const kit = buildVehicle(vehicle, trailer, true);
  const shape = kit.body.build();
  shape.computeBoundingBox();
  const { min, max } = shape.boundingBox!;
  return { shape, box: { min: min.toArray() as Vec, max: max.toArray() as Vec }, anchors: kit.anchors };
}
