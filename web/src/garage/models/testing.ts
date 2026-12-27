import { Vector3 } from 'three';
import { expect, it } from 'vitest';
import { fittedOn, partsFor, slotsOf, swap } from '../catalogue/rules';
import { type Vehicle, vehicleModels } from '../catalogue/vehicles';
import { buildVehicle } from './build';
import { flickering, floating, type Piece } from './check';
import type { Kit } from './kit';

// Only for tests. Looking at every part on every vehicle takes long, so it is shared out among several files, which run side by side.

/** All stickers are the same shape with another picture. One vehicle tries all of them, and the others only one in each place, to save time. */
const isTried = (model: string, id: string) => !id.startsWith('sticker-') || model === 'bozena' || id === 'sticker-swallow';

/** A vehicle with every part that fits it, one part at a time. */
const choicesOf = (model: Vehicle['model']) => slotsOf(model).flatMap((slot) => partsFor(model, slot).filter((p) => isTried(model, p.id)).map((part) => {
  // The words are there from the start, so that only the part itself makes a difference.
  const plain: Vehicle = { model, name: 'Marta', sign: 'NOVAK' };
  return { slot, part: part.id, vehicle: swap(plain, slot, part.id)!.vehicle, plain };
}));

/** Everything that decides how a vehicle looks. */
export function looksOf(kit: Kit): string {
  const sum = (values: number[]) => {
    let total = 0;
    for (let i = 0; i < values.length; i++) total += values[i]! * ((i % 977) + 1);
    return total.toFixed(2);
  };
  return JSON.stringify([kit.body, kit.glass, kit.pictures].map((b) => [b.index.length, sum(b.position), sum(b.color), sum(b.surface)]).concat([[kit.coats[0]!.scheme, kit.arts.map((a) => a.art)]] as never));
}

export function expectSound(kit: Kit, name: string): void {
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

export const corners = (kit: Kit) => Array.from({ length: kit.body.position.length / 3 }, (_, i) => new Vector3().fromArray(kit.body.position, i * 3));

/** The box around each piece that a vehicle is built from. */
export function piecesOf({ body: { position, pieces } }: Kit): Piece[] {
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

/** Tests every n-th vehicle with all its parts. The files of all groups together test every vehicle. */
export function testParts(group: number, groups: number): void {
  it.each(vehicleModels.filter((_, i) => i % groups === group).map((m) => m.id))('on %s can be seen, are sound, do not flicker and do not float', (model) => {
    const before = looksOf(buildVehicle({ model, name: 'Marta', sign: 'NOVAK' }));
    // Many parts change only a colour or a picture, so the same shape is checked once.
    const checked = new Set<string>();
    for (const { slot, part, vehicle, plain } of choicesOf(model)) {
      const kit = buildVehicle(vehicle);
      const name = `${part} on ${model} in ${slot}`;
      expectSound(kit, name);
      if (fittedOn(plain)[slot] !== part) expect(looksOf(kit), name).not.toBe(before);
      expect(kit.body.index.length / 3, name).toBeLessThan(9_000);
      const same = `${kit.body.index.length} ${kit.body.pieces.length} ${slot === 'wheels' ? part : ''}`;
      if (checked.has(same)) continue;
      checked.add(same);
      expect(flickering(kit.body.build()), name).toEqual([]);
      expect(floating(piecesOf(kit)), name).toEqual([]);
    }
  }, 60_000);
}
