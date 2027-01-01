import { describe, expect, it } from 'vitest';
import { roadsideAt } from './roadside';
import type { OnRoad } from './traffic';

/** One road along X or Z with two lanes, as the traffic of the map answers. */
const road = (isAcross: boolean) => (dx: number, dz: number): OnRoad | null => {
  const along = isAcross ? dz : dx;
  if (Math.abs(along) < 0.45) return null;
  const way = along < 0 ? -1 : 1;
  return isAcross ? { road: {}, dx: 0, dz: way, x: -1.7 * way, z: 40, deck: NaN } : { road: {}, dx: way, dz: 0, x: 40, z: 1.7 * way, deck: NaN };
};
const flat = () => 200;

describe('a small car that somebody has left somewhere', () => {
  it('stands at the right side of its road, along it, and not in its lane', () => {
    const at = roadsideAt(40, 0.4, road(false), flat)!;
    expect(at.x).toBeCloseTo(40);
    // To the right of somebody who drives to the east is the south, which is a larger Z.
    expect(at.z).toBeCloseTo(1.7 + 2.9);
    expect(Math.sin(at.turn)).toBeCloseTo(0);
    expect(at.y).toBeCloseTo(200.1);
  });
  it('turns with the road', () => {
    const at = roadsideAt(0.4, 40, road(true), flat)!;
    expect(Math.abs(at.x)).toBeCloseTo(4.6);
    expect(Math.abs(Math.sin(at.turn))).toBeCloseTo(1);
  });
  it('stands on a bridge and not below it', () => {
    expect(roadsideAt(40, 0, (dx, dz) => { const r = road(false)(dx, dz); return r && { ...r, deck: 212 }; }, flat)!.y).toBeCloseTo(212.1);
  });
  it('stands where it is without a road, and waits for the land', () => {
    expect(roadsideAt(5, 6, () => null, flat)).toMatchObject({ x: 5, z: 6, turn: 0 });
    expect(roadsideAt(5, 6, () => null, () => null)).toBeNull();
  });
});
