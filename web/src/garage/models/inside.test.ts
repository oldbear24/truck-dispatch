import { Mesh, MeshBasicMaterial, Raycaster, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { PartId, Slot } from '../catalogue/parts';
import { partsFor } from '../catalogue/rules';
import { type VehicleId, vehicleModels } from '../catalogue/vehicles';
import { buildVehicle } from './build';
import type { Kit } from './kit';

/** What lies or hangs behind the windows. The name plate below the windscreen is outside. */
const inside = (['mascot', 'curtains', 'plate'] as const satisfies Slot[]);
const choices = vehicleModels.flatMap(({ id }) => inside.flatMap((slot) => partsFor(id, slot).filter((p) => p.id !== 'plate-front').map((p) => [id, slot, p.id] as const)));

/** The corners that a part adds to a vehicle. */
function added(plain: Kit, full: Kit): Vector3[] {
  const known = new Set<string>();
  const { position: old } = plain.body;
  for (let i = 0; i < old.length; i += 3) known.add(old.slice(i, i + 3).join());
  const { position } = full.body;
  return Array.from({ length: position.length / 3 }, (_, i) => position.slice(i * 3, i * 3 + 3)).filter((p) => !known.has(p.join())).map((p) => new Vector3(...(p as [number, number, number])));
}

/** How far a part sticks out through the windows, in metres. */
export function sticksOut(model: VehicleId, slot: Slot, part: PartId): { most: number; share: number } {
  const plain = buildVehicle({ model, name: 'Marta' });
  const corners = added(plain, buildVehicle({ model, name: 'Marta', parts: { [slot]: part } }));
  const both = new MeshBasicMaterial({ side: 2 });
  const walls = [plain.glass, plain.body].map((buffers) => new Mesh(buffers.build(), both));
  const ray = new Raycaster();
  // From the front, both sides and above, one has to look through a window or the cab to see it.
  const ways = [[1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0]].map((way) => new Vector3(...(way as [number, number, number])));
  let [most, out] = [0, 0];
  for (const corner of corners) {
    const isOut = ways.some((way) => {
      ray.set(corner, way);
      ray.far = 6;
      return ray.intersectObjects(walls, false).length === 0;
    });
    if (!isOut) continue;
    out++;
    ray.set(corner, new Vector3(-1, 0, 0));
    most = Math.max(most, ray.intersectObjects(walls, false)[0]?.distance ?? 0);
  }
  return { most, share: out / corners.length };
}

describe('what is inside of a cab', () => {
  it.each(choices)('%s: %s %s stays behind the windows', (model, slot, part) => {
    expect(sticksOut(model, slot, part)).toEqual({ most: 0, share: 0 });
  });
});
