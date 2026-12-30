import { Box3, BufferGeometry, DoubleSide, Float32BufferAttribute, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { Slot } from '../catalogue/parts';
import { partsFor } from '../catalogue/rules';
import { flagIds, type Vehicle, type VehicleId, vehicleModels } from '../catalogue/vehicles';
import { buildVehicle } from './build';
import type { Kit } from './kit';

/** What lies or hangs behind the windows. The name plate below the windscreen is outside. */
const inside = (['mascot', 'curtains', 'plate'] as const satisfies Slot[]);
const choices = vehicleModels.flatMap(({ id }) => inside.flatMap((slot) => partsFor(id, slot).filter((p) => p.id !== 'plate-front').map((p) => [id, slot, p.id] as const)));

/** The corners that a part adds to a vehicle, each one once. */
function added(plain: Kit, full: Kit): Vector3[] {
  const known = new Set<string>();
  const { position: old } = plain.body;
  for (let i = 0; i < old.length; i += 3) known.add(old.slice(i, i + 3).join());
  const { position } = full.body;
  const corners: Vector3[] = [];
  for (let i = 0; i < position.length; i += 3) {
    const corner = position.slice(i, i + 3);
    if (known.has(corner.join())) continue;
    known.add(corner.join());
    corners.push(new Vector3().fromArray(corner));
  }
  return corners;
}

/** Everything of a vehicle that can hide something, as single triangles. It is built once, because all its parts are tried on it. */
const plainOf = new Map<VehicleId, { kit: Kit; walls: { box: Box3; at: number[] }[] }>();
function plainVehicle(model: VehicleId) {
  const known = plainOf.get(model);
  if (known) return known;
  const kit = buildVehicle({ model, name: 'Marta' });
  const walls = [kit.glass, kit.body].flatMap(({ position, index }) => Array.from({ length: index.length / 3 }, (_, t) => {
    const at = index.slice(t * 3, t * 3 + 3).flatMap((i) => position.slice(i * 3, i * 3 + 3));
    return { at, box: new Box3().setFromArray(at) };
  }));
  const plain = { kit, walls };
  plainOf.set(model, plain);
  return plain;
}

/** Only the walls that a ray along one of the axes can meet if it starts within a box. All others would just cost time. */
function wallsAround(model: VehicleId, corners: Vector3[]): Mesh {
  const near = new Box3().setFromPoints(corners).expandByScalar(0.001);
  const axes = ['x', 'y', 'z'] as const;
  const at = plainVehicle(model).walls.filter(({ box }) => axes.filter((a) => box.min[a] <= near.max[a] && box.max[a] >= near.min[a]).length >= 2).flatMap((w) => w.at);
  return new Mesh(new BufferGeometry().setAttribute('position', new Float32BufferAttribute(at, 3)), new MeshBasicMaterial({ side: DoubleSide }));
}

/** How far a part sticks out through the windows, in metres, and how many of its corners do. */
function sticksOut(model: VehicleId, more: Partial<Vehicle>): { most: number; share: number } {
  const corners = added(plainVehicle(model).kit, buildVehicle({ model, name: 'Marta', ...more }));
  const walls = wallsAround(model, corners);
  const ray = new Raycaster();
  // From the front, both sides and above, one has to look through a window or the cab to see it.
  const ways = [[1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0]].map((way) => new Vector3().fromArray(way));
  let [most, out] = [0, 0];
  for (const corner of corners) {
    const isOut = ways.some((way) => {
      ray.set(corner, way);
      ray.far = 6;
      return ray.intersectObject(walls, false).length === 0;
    });
    if (!isOut) continue;
    out++;
    ray.set(corner, new Vector3(-1, 0, 0));
    most = Math.max(most, ray.intersectObject(walls, false)[0]?.distance ?? 0);
  }
  return { most, share: out / corners.length };
}

describe('what is inside of a cab', () => {
  it.each(choices)('%s: %s %s stays behind the windows', (model, slot, part) => {
    expect(sticksOut(model, { parts: { [slot]: part } })).toEqual({ most: 0, share: 0 });
  });

  it.each(vehicleModels.filter(({ kind }) => kind !== 'trailer').map(({ id }) => id))('%s: the flags stay behind the windows', (model) => {
    for (const flags of [flagIds.slice(0, 1), flagIds]) expect(sticksOut(model, { flags })).toEqual({ most: 0, share: 0 });
  });
});
