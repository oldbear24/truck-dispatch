import { type BufferGeometry, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { careAt, careIndex, carePartsOf } from '../catalogue/maintenance';
import type { Slot } from '../catalogue/parts';
import { fittedOn, partsFor, slotsOf, swap } from '../catalogue/rules';
import { modelOf, type Vehicle, vehicleModels } from '../catalogue/vehicles';
import { buildVehicle } from './build';
import { flickering, floating, type Piece } from './check';
import type { Kit } from './kit';

const triangles = (shape: BufferGeometry) => shape.getIndex()!.count / 3;
const everything = vehicleModels.flatMap(({ id, cargo }): Vehicle[] => [{ model: id }, ...(cargo ?? []).map((c): Vehicle => ({ model: id, cargo: c }))]);
const nameOf = ({ model, cargo }: Vehicle) => (cargo ? `${model} with ${cargo}` : model);

/** All stickers are the same shape with another picture. One vehicle tries all of them, and the others only one in each place, to save time. */
const isTried = (model: string, id: string) => !id.startsWith('sticker-') || model === 'bozena' || id === 'sticker-swallow';

/** Every vehicle with every part that fits it, one part at a time. */
const choices = vehicleModels.flatMap(({ id: model }) => slotsOf(model).flatMap((slot) => partsFor(model, slot).filter((p) => isTried(model, p.id)).map((part) => {
  // The words are there from the start, so that only the part itself makes a difference.
  const plain: Vehicle = { model, name: 'Marta', sign: 'NOVAK' };
  return { model, slot, part: part.id, vehicle: swap(plain, slot, part.id)!.vehicle, plain };
})));

/** Everything that decides how a vehicle looks. */
function looksOf(kit: Kit): string {
  const sum = (values: number[]) => {
    let total = 0;
    for (let i = 0; i < values.length; i++) total += values[i]! * ((i % 977) + 1);
    return total.toFixed(2);
  };
  return JSON.stringify([kit.body, kit.glass, kit.pictures].map((b) => [b.index.length, sum(b.position), sum(b.color), sum(b.surface)]).concat([[kit.coats[0]!.scheme, kit.arts.map((a) => a.art)]] as never));
}

function expectSound(kit: Kit, name: string): void {
  for (const part of ['body', 'glass', 'inner', 'pictures'] as const) {
    const { position, normal, color, index } = kit[part];
    const count = position.length / 3;
    const isFinite = (values: number[]) => {
      let sum = 0;
      for (const v of values) sum += v;
      return Number.isFinite(sum);
    };
    expect([position, normal, color].every((values) => values.length === count * 3 && isFinite(values)), `${name}: numbers of ${part}`).toBe(true);
    expect(index.length % 3 === 0 && !index.some((i) => i < 0 || i >= count), `${name}: corners of ${part}`).toBe(true);
    let broken = 0;
    for (let i = 0; i < normal.length; i += 3) if (Math.abs(normal[i]! ** 2 + normal[i + 1]! ** 2 + normal[i + 2]! ** 2 - 1) > 0.04) broken++;
    expect(broken, `${name}: directions of ${part}`).toBe(0);
  }
  expect(kit.pictures.uv.length / 2).toBe(kit.pictures.position.length / 3);
  expect(kit.arts.every(({ size: [w, h] }) => w > 0 && h > 0)).toBe(true);
}

describe('every vehicle', () => {
  it('has sound shapes, stands on the ground and has its size', () => {
    for (const vehicle of everything) {
      for (const isSmall of [false, true]) {
        const kit = buildVehicle(vehicle, null, isSmall);
        const name = `${nameOf(vehicle)}${isSmall ? ', small' : ''}`;
        expectSound(kit, name);
        const shape = kit.body.build();
        shape.computeBoundingBox();
        const { min, max } = shape.boundingBox!;
        expect(Math.abs(min.y), name).toBeLessThan(0.006);
        const size = max.clone().sub(min);
        expect(size.z, name).toBeGreaterThan(1.7);
        expect(size.z, name).toBeLessThan(3.2);
        expect(size.y, name).toBeLessThan(4.2);
        expect(size.x, name).toBeLessThan(10);
      }
    }
  });

  it('fits together with every trailer', () => {
    for (const { id, kind } of vehicleModels) {
      if (kind !== 'tractor') continue;
      const kit = buildVehicle({ model: id });
      // The back of the cab, above the wheels and in the middle, and the front of the longest trailer
      const back = Math.min(...corners(kit).filter((p) => p.y > 1.5 && Math.abs(p.z) < 0.7).map((p) => p.x));
      for (const trailer of vehicleModels.filter((m) => m.kind === 'trailer')) {
        const nose = Math.max(...corners(buildVehicle({ model: trailer.id })).filter((p) => p.y > 1.5).map((p) => p.x));
        expect(nose, `${id} and ${trailer.id}`).toBeLessThan(back);
      }
    }
  });

  it('stays light', () => {
    for (const vehicle of everything) {
      const isTrailer = modelOf(vehicle.model).kind === 'trailer';
      const full = triangles(buildVehicle(vehicle).body.build());
      const small = triangles(buildVehicle(vehicle, null, true).body.build());
      expect(full, nameOf(vehicle)).toBeLessThan(isTrailer ? 5_500 : 8_000);
      expect(small, `${nameOf(vehicle)}, small`).toBeLessThan(isTrailer ? 1_900 : 2_400);
    }
  });

  it('has all its parts, and each of them can be clicked', () => {
    for (const vehicle of everything) {
      const { kind, axles } = modelOf(vehicle.model);
      const kit = buildVehicle(vehicle);
      const seen = new Set([...kit.body.care, ...kit.inner.care].filter((_, i) => i % 4 === 0));
      for (const part of carePartsOf(kind, axles)) {
        expect(seen.has(careIndex(part, 0)), `${part} of ${vehicle.model}`).toBe(true);
        expect(kit.anchors.has(`0:${part}`), `mark for ${part} of ${vehicle.model}`).toBe(true);
      }
      for (const index of seen) expect(careAt(index), `part ${index} of ${vehicle.model}`).toBeDefined();
    }
  });

  it('keeps the parts of a truck and its trailer apart', () => {
    const kit = buildVehicle({ model: 'regional' }, { model: 'curtain' });
    expect(kit.anchors.has('0:brakes') && kit.anchors.has('1:brakes')).toBe(true);
    expect(kit.coats).toHaveLength(2);
  });

  it('does not flicker, and nothing on it floats', () => {
    for (const vehicle of everything) {
      const kit = buildVehicle(vehicle);
      expect(flickering(kit.body.build()), nameOf(vehicle)).toEqual([]);
      expect(floating(piecesOf(kit)), nameOf(vehicle)).toEqual([]);
    }
  });

  it('shows damage and tired springs', () => {
    for (const { id: model } of vehicleModels) {
      const good = looksOf(buildVehicle({ model }));
      expect(looksOf(buildVehicle({ model, condition: { suspension: 10 } }))).not.toBe(good);
      if (modelOf(model).kind !== 'trailer') expect(looksOf(buildVehicle({ model, condition: { body: 10 } }))).not.toBe(good);
      expectSound(buildVehicle({ model, condition: { body: 10, suspension: 10 } }), model);
    }
  });
});

describe('every part on every vehicle', () => {
  it('can be seen, is sound, does not flicker and does not float', () => {
    const looks = new Map(vehicleModels.map(({ id }) => [id, looksOf(buildVehicle({ model: id, name: 'Marta', sign: 'NOVAK' }))]));
    // Many parts change only a colour or a picture, so the same shape is checked once.
    const checked = new Set<string>();
    for (const { model, slot, part, vehicle, plain } of choices) {
      const kit = buildVehicle(vehicle);
      const name = `${part} on ${model} in ${slot}`;
      expectSound(kit, name);
      if (fittedOn(plain)[slot] !== part) expect(looksOf(kit), name).not.toBe(looks.get(model));
      expect(kit.body.index.length / 3, name).toBeLessThan(9_000);
      const same = `${model} ${kit.body.index.length} ${kit.body.pieces.length} ${slot === 'wheels' ? part : ''}`;
      if (checked.has(same)) continue;
      checked.add(same);
      expect(flickering(kit.body.build()), name).toEqual([]);
      expect(floating(piecesOf(kit)), name).toEqual([]);
    }
  }, 60_000);

  it('stays below the limit when a vehicle has a lot of them', () => {
    const lots: Partial<Record<Slot, string>> = {
      lightbar: 'lightbar-round', frontlamps: 'lamps-long', sidelamps: 'lamps-marker', beacons: 'beacons-twin', horns: 'horns-twin', visor: 'visor-painted', mirrors: 'mirrors-chrome',
      bullbar: 'bullbar-full', plate: 'plate-window', mascot: 'mascot-dog', curtains: 'curtains-red', mudguards: 'flaps-sign', exhaust: 'exhaust-stacks', tank: 'tank-chrome', wheels: 'wheels-caps',
    };
    for (const { id, kind } of vehicleModels) {
      if (kind === 'trailer') continue;
      let vehicle: Vehicle = { model: id, name: 'Marta', sign: 'NOVAK' };
      for (const slot of slotsOf(id)) vehicle = swap(vehicle, slot, (lots[slot] ?? null) as never)?.vehicle ?? vehicle;
      expect(triangles(buildVehicle(vehicle).body.build()), id).toBeLessThan(12_000);
    }
  });
});

const corners = (kit: Kit) => Array.from({ length: kit.body.position.length / 3 }, (_, i) => new Vector3().fromArray(kit.body.position, i * 3));

/** The box around each piece that a vehicle is built from. */
function piecesOf({ body: { position, pieces } }: Kit): Piece[] {
  return pieces.map((start, i) => {
    const piece: Piece = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let at = start * 3; at < (pieces[i + 1] ?? position.length / 3) * 3; at++) {
      const axis = at % 3;
      piece[axis] = Math.min(piece[axis]!, position[at]!);
      piece[axis + 3] = Math.max(piece[axis + 3]!, position[at]!);
    }
    return piece;
  });
}
