import { type BufferGeometry, Group, Mesh, MeshStandardMaterial, type Object3D, Points, type Texture, Uint8BufferAttribute } from 'three';
import { asFound } from '../../garage/catalogue/barn';
import { careAt, type Condition, conditionOf } from '../../garage/catalogue/maintenance';
import { modelOf, type Vehicle } from '../../garage/catalogue/vehicles';
import { buildVehicle } from '../../garage/models/build';
import { buildService, type ServiceLook, wornBy } from '../../garage/models/service';
import type { Kit } from '../../garage/models/kit';
import { haloShape, paintPictures, poolShape } from '../../garage/models/model';
import { middleOfTrailer, middleOfTruck, trucks } from '../plan';
import type { Model } from '../vehicle';
import { freeShapes } from './kit';
import { halo, parked, pool, shown, solid } from './materials';

// The vehicles of the yard are those of the garage, so everything that a player has put on them is there, too. From this far
// away, the simple shapes are enough. Only the pictures come from the detailed model, because the simple one has none.

/** A part of a vehicle that moves on its own: the front, or the trailer behind a truck. */
export interface Part { vehicle: Vehicle; isPulled: boolean }
export const partsOf = ({ vehicle, trailer }: Pick<Model, 'vehicle' | 'trailer'>): Part[] =>
  [{ vehicle: fromAbove(vehicle), isPulled: false }, ...(trailer ? [{ vehicle: fromAbove(trailer), isPulled: true }] : [])];

/** A vehicle gets a little older all the time, and each new look is built again. From up here, only large steps can be seen. */
function fromAbove(vehicle: Vehicle): Vehicle {
  const { condition, dirt, ...rest } = vehicle;
  const old = Object.entries(condition ?? {}).filter(([, percent]) => percent < 60).map(([part, percent]) => [part, Math.floor(percent / 15) * 15]);
  return { ...rest, ...(old.length && { condition: Object.fromEntries(old) as Condition }), ...(dirt && { dirt: Math.round(dirt * 5) / 5 }) };
}

/** How far the origin of a model is in front of the middle of its place. A truck without a trailer leaves the room behind it free. */
export const aheadOf = ({ vehicle: { model }, isPulled }: Part): number =>
  (isPulled || trucks.has(model) ? middleOfTruck : modelOf(model).kind === 'trailer' ? middleOfTrailer : 0);

/** The origin is in the middle of the place, on the ground. `sheet` is how many points each side of the sheet with all pictures of a vehicle has. */
export function createPart(part: Part, sheet = 512): Group {
  const { isPulled } = part;
  const vehicle = asFound(part.vehicle);
  // Nobody switches on the lamps of a trailer that stands alone.
  const group = assemble(buildVehicle(vehicle, null, true, isPulled), buildVehicle(vehicle), vehicle, isPulled || modelOf(vehicle.model).kind !== 'trailer', sheet);
  group.traverse((shape) => { if (shape instanceof Mesh || shape instanceof Points) shape.geometry.translate(aheadOf(part), 0, 0); });
  return group;
}

/** A service truck of the workshop. Its origin is between its axles. It is only ever parked in the yard, so its lamps are off like those of all others. */
export function createServiceTruck(look: ServiceLook): Group {
  const truck = assemble(buildService(look, true), buildService(look), wornBy(look), false, 256);
  (truck.children[0] as Mesh).material = parked;
  return truck;
}

/** A vehicle in the museum. Its origin is in its middle, it is always clean, and no snow falls on it. */
export function createGuest(vehicle: Vehicle): Group {
  const [part] = partsOf({ vehicle: { ...vehicle, dirt: 0 }, trailer: null }) as [Part];
  const guest = createPart(part, 256);
  const body = guest.children[0] as Mesh;
  body.material = shown;
  const surface = body.geometry.getAttribute('surface');
  for (let i = 0; i < surface.count; i++) surface.setZ(i, 0).setW(i, 1);
  for (const lamp of guest.children.slice(1)) if (!(lamp instanceof Group)) lamp.visible = false;
  body.geometry.computeBoundingBox();
  const { min, max } = body.geometry.boundingBox!;
  for (const child of guest.children) child.position.x = -(min.x + max.x) / 2;
  return guest;
}

/** The shapes come from the simple model, and the pictures from the detailed one. */
function assemble(kit: Kit, detailed: Kit, worn: Pick<Vehicle, 'condition' | 'dirt'>, hasLight: boolean, sheet: number): Group {
  const group = new Group();
  const body = new Mesh(bodyShape(kit, worn), solid);
  body.castShadow = body.receiveShadow = true;
  group.add(body);
  if (hasLight && kit.halos.length) group.add(ordered(new Points(haloShape(kit), halo), 2));
  if (hasLight && kit.pools.length) group.add(ordered(new Mesh(poolShape(kit), pool), 1));
  const pictures = hasPictures(detailed) ? createPictures(detailed, sheet) : null;
  if (pictures) group.add(pictures);
  return group;
}

/** The materials of the yard read some values of a surface in another way: how dirty and rusty it is, instead of how dirty and rusty it can get. */
function bodyShape(kit: Kit, { condition, dirt = 0 }: Pick<Vehicle, 'condition' | 'dirt'>): BufferGeometry {
  const { surface, care } = kit.body;
  // As in the garage, rust begins below 60 %. Dirt of at least one step tells the material that this is a vehicle.
  const rustOf = (corner: number) => { const part = careAt(care[corner * 4]!)?.part; return part ? Math.max(0, Math.min(1, (60 - conditionOf(condition, part)) / 45)) : 0; };
  const isOld = condition !== undefined && Object.values(condition).some((percent) => percent < 60);
  const shape = kit.body.build();
  shape.setAttribute('surface', new Uint8BufferAttribute(surface.map((v, i) => (i % 4 < 2 ? v : i % 4 === 2 ? Math.max(v * dirt, isOld ? 1 : 0) : isOld ? v * rustOf((i - 3) / 4) : 0)), 4, true));
  shape.deleteAttribute('care');
  return shape;
}

/** A trailer has its number plate behind, where nobody sees it from up here, and each sheet of pictures costs time in a full yard. */
export const hasPictures = ({ arts, pictures }: Kit): boolean => arts.some(({ art, start }) => art.kind !== 'number' || pictures.normal[start * 3]! > 0);

/** Stickers, names and signs. They are in a group of their own, which stays visible while the lamps are off. */
export function createPictures(kit: Kit, sheet: number): Group | null {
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

