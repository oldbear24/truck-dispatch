import { type BufferGeometry, Group, Mesh, MeshStandardMaterial, type Object3D, Points, type Texture, Uint8BufferAttribute } from 'three';
import type { Vehicle } from '../../garage/catalogue/vehicles';
import { buildVehicle } from '../../garage/models/build';
import type { Kit } from '../../garage/models/kit';
import { haloShape, paintPictures, poolShape } from '../../garage/models/model';
import { middleOfTruck } from '../plan';
import { trailerOf } from '../vehicle';
import { freeShapes } from './kit';
import { halo, pool, solid } from './materials';

// The vehicles of the yard are those of the garage, so everything that a player has put on them is there, too. From this far
// away, the simple shapes are enough. Only the pictures come from the detailed model, because the simple one has none.

/** Points along each side of the sheet with all pictures of a vehicle. */
const sheet = 512;

/** The parts of a vehicle that move on their own: the front, and the trailer of a truck. The origin is in the middle of all of it, on the ground. */
export function createVehicle(vehicle: Vehicle): Group[] {
  const trailer = trailerOf(vehicle);
  return trailer ? [part(vehicle, middleOfTruck), part(trailer, middleOfTruck)] : [part(vehicle, 0)];
}

function part(vehicle: Vehicle, ahead: number): Group {
  const group = new Group();
  const kit = buildVehicle(vehicle, null, true);
  const body = new Mesh(bodyShape(kit, vehicle.dirt ?? 0), solid);
  body.castShadow = body.receiveShadow = true;
  group.add(body);
  if (kit.halos.length) group.add(ordered(new Points(haloShape(kit), halo), 2));
  if (kit.pools.length) group.add(ordered(new Mesh(poolShape(kit), pool), 1));
  const pictures = createPictures(vehicle);
  if (pictures) group.add(pictures);
  group.traverse((shape) => { if (shape instanceof Mesh || shape instanceof Points) shape.geometry.translate(ahead, 0, 0); });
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
function createPictures(vehicle: Vehicle): Group | null {
  const kit = buildVehicle(vehicle);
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

