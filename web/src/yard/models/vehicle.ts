import { type BufferGeometry, Group, Mesh, MeshStandardMaterial, type Object3D, Points, type Texture, Uint8BufferAttribute } from 'three';
import { modelOf, type Vehicle } from '../../garage/catalogue/vehicles';
import { buildVehicle } from '../../garage/models/build';
import { buildService, type ServiceLook, wornBy } from '../../garage/models/service';
import type { Kit } from '../../garage/models/kit';
import { haloShape, paintPictures, poolShape } from '../../garage/models/model';
import { middleOfTrailer, middleOfTruck, trucks } from '../plan';
import type { Model } from '../vehicle';
import { freeShapes } from './kit';
import { halo, parked, pool, solid } from './materials';

// The vehicles of the yard are those of the garage, so everything that a player has put on them is there, too. From this far
// away, the simple shapes are enough. Only the pictures come from the detailed model, because the simple one has none.

/** A part of a vehicle that moves on its own: the front, or the trailer behind a truck. */
export interface Part { vehicle: Vehicle; isPulled: boolean }
export const partsOf = ({ vehicle, trailer }: Pick<Model, 'vehicle' | 'trailer'>): Part[] =>
  [{ vehicle, isPulled: false }, ...(trailer ? [{ vehicle: trailer, isPulled: true }] : [])];

/** How far the origin of a model is in front of the middle of its place. A truck without a trailer leaves the room behind it free. */
export const aheadOf = ({ vehicle: { model }, isPulled }: Part): number =>
  (isPulled || trucks.has(model) ? middleOfTruck : modelOf(model).kind === 'trailer' ? middleOfTrailer : 0);

/** The origin is in the middle of the place, on the ground. `sheet` is how many points each side of the sheet with all pictures of a vehicle has. */
export function createPart(part: Part, sheet = 512): Group {
  const { vehicle, isPulled } = part;
  // Nobody switches on the lamps of a trailer that stands alone.
  const group = assemble(buildVehicle(vehicle, null, true, isPulled), buildVehicle(vehicle), vehicle.dirt ?? 0, isPulled || modelOf(vehicle.model).kind !== 'trailer', sheet);
  group.traverse((shape) => { if (shape instanceof Mesh || shape instanceof Points) shape.geometry.translate(aheadOf(part), 0, 0); });
  return group;
}

/** A service truck of the workshop. Its origin is between its axles. It is only ever parked in the yard, so its lamps are off like those of all others. */
export function createServiceTruck(look: ServiceLook): Group {
  const truck = assemble(buildService(look, true), buildService(look), wornBy(look).dirt ?? 0, false, 256);
  (truck.children[0] as Mesh).material = parked;
  return truck;
}

/** The shapes come from the simple model, and the pictures from the detailed one. */
function assemble(kit: Kit, detailed: Kit, dirt: number, hasLight: boolean, sheet: number): Group {
  const group = new Group();
  const body = new Mesh(bodyShape(kit, dirt), solid);
  body.castShadow = body.receiveShadow = true;
  group.add(body);
  if (hasLight && kit.halos.length) group.add(ordered(new Points(haloShape(kit), halo), 2));
  if (hasLight && kit.pools.length) group.add(ordered(new Mesh(poolShape(kit), pool), 1));
  const pictures = createPictures(detailed, sheet);
  if (pictures) group.add(pictures);
  return group;
}

/** The materials of the yard read some values of a surface in another way: how dirty it is, instead of how dirty it can get. */
function bodyShape(kit: Kit, dirt: number): BufferGeometry {
  const { surface } = kit.body;
  const shape = kit.body.build();
  shape.setAttribute('surface', new Uint8BufferAttribute(surface.map((v, i) => (i % 4 < 2 ? v : i % 4 === 2 ? v * dirt : 0)), 4, true));
  shape.deleteAttribute('care');
  return shape;
}

/** Stickers, names and signs. They are in a group of their own, which stays visible while the lamps are off. */
function createPictures(kit: Kit, sheet: number): Group | null {
  const map = paintPictures(kit, sheet);
  if (!map) return null;
  const material = new MeshStandardMaterial({ map, transparent: true, depthWrite: false, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  const mesh = ordered(new Mesh(kit.pictures.build(), material), 1);
  mesh.receiveShadow = true;
  return new Group().add(mesh);
}

function ordered<T extends Mesh | Points>(shape: T, order: number): T {
  shape.renderOrder = order;
  return shape;
}

/** Frees what a vehicle holds on the graphics card. All of them share the materials of the yard, but the pictures belong to one. */
export function freeVehicle(parts: readonly Object3D[]): void {
  for (const one of parts) {
    freeShapes(one);
    one.traverse((shape) => {
      if (!(shape instanceof Mesh) || !(shape.material instanceof MeshStandardMaterial) || !shape.material.map) return;
      (shape.material.map as Texture).dispose();
      shape.material.dispose();
    });
  }
}

