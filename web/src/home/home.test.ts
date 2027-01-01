import { Box3, type Material, Mesh, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { firstLook, type HomeLook, homeSlots, type HomeSlot, homeThings, type Memories, type ThingId } from './decor/catalogue';
import { daylightAt } from './daylight';
import { createFlat, createPart, flat } from './models/flat';

const memories: Memories = { letters: 3, postcards: 20, models: (['truck', 'van', 'train', 'plane', 'boat', 'car'] as const).flatMap((kind) => [{ kind, main: '#c9402f' }, { kind, main: '#2f6fb8' }, { kind, main: '#5fa23f' }]) };
const solid = (look: HomeLook, of: Memories = memories) => {
  const box = new Box3(); let [count, isSound] = [0, true];
  createFlat(look, of).traverse((o) => {
    if (!(o instanceof Mesh) || (o.material as Material).transparent) return;
    box.expandByObject(o); count += (o.geometry.getIndex()?.count ?? o.geometry.getAttribute('position').count) / 3;
    for (const v of o.geometry.getAttribute('position').array) if (!Number.isFinite(v)) isSound = false;
  });
  return { box, count, isSound };
};

describe('the things for the own flat', () => {
  it('have names of their own, and each place has something to choose', () => {
    expect(new Set(homeThings.map((t) => t.id)).size).toBe(homeThings.length);
    for (const [slot, { kind }] of Object.entries(homeSlots)) expect(homeThings.some((t) => t.kind === kind), slot).toBe(true);
    for (const { kind } of homeThings) expect(Object.values(homeSlots).some((s) => s.kind === kind), kind).toBe(true);
  });
  it('are there from the beginning, for nothing, wherever a place cannot be empty', () => {
    for (const [slot, info] of Object.entries(homeSlots)) {
      const first = firstLook[slot as HomeSlot];
      expect(Boolean(first), slot).toBe('isNeeded' in info && info.isNeeded);
      if (first) expect(homeThings.find((t) => t.id === first)).toMatchObject({ price: 0, kind: info.kind });
    }
    // Only those cost nothing.
    expect(homeThings.filter((t) => t.price === 0).map((t) => t.id).sort()).toEqual([...new Set(Object.values(firstLook))].sort());
  });
  it('cost more with each level of their benefit', () => {
    for (const kind of ['bed', 'desk', 'kitchen'] as const) {
      const levels = homeThings.filter((t) => t.kind === kind && 'level' in t) as { level: number; price: number }[];
      expect(levels.map((t) => t.level)).toEqual([1, 2, 3]);
      expect(levels.map((t) => t.price)).toEqual(levels.map((t) => t.price).toSorted((a, b) => a - b));
    }
  });
});

describe('the small flat', () => {
  const empty = solid({}, { letters: 0, postcards: 0, models: [] });
  it('is there without anything that somebody has bought', () => {
    expect(empty.isSound).toBe(true);
    expect(empty.box.max.x - empty.box.min.x).toBeLessThan(flat.living + flat.bedroom + 1);
  });
  it.each(homeThings.map((t) => t.id))('has room for %s, which stays inside its walls', (id) => {
    const { kind } = homeThings.find((t) => t.id === id)!;
    const slots = (Object.keys(homeSlots) as HomeSlot[]).filter((s) => homeSlots[s].kind === kind);
    const look = Object.fromEntries(slots.map((s) => [s, id as ThingId])) as HomeLook;
    const { box, count, isSound } = solid(look);
    expect(isSound).toBe(true);
    expect(box.min.x).toBeGreaterThan(empty.box.min.x - 0.02);
    expect(box.max.x).toBeLessThan(empty.box.max.x + 0.02);
    expect(box.min.z).toBeGreaterThan(empty.box.min.z - 0.02);
    expect(box.max.z).toBeLessThan(empty.box.max.z + 0.02);
    expect(count).toBeLessThan(40_000);
    // One sees the difference to the empty flat, if it was not there from the beginning.
    if (!Object.values(firstLook).includes(id as never)) expect(count).not.toBe(empty.count);
  });

  /** The box of each triangle, a little smaller, so that things may touch. */
  const facesOf = (slot: HomeSlot | 'fixtures', id?: ThingId): { all: Box3; faces: Box3[] } => {
    const [all, faces] = [new Box3(), [] as Box3[]];
    const group = createPart(slot, id, memories); group.updateMatrixWorld(true);
    group.traverse((o) => {
      if (!(o instanceof Mesh) || (o.material as Material).transparent) return;
      const [at, index] = [o.geometry.getAttribute('position'), o.geometry.getIndex()];
      const point = (i: number) => new Vector3().fromBufferAttribute(at, index ? index.getX(i) : i).applyMatrix4(o.matrixWorld);
      for (let i = 0; i < (index?.count ?? at.count); i += 3) { const box = new Box3().setFromPoints([point(i), point(i + 1), point(i + 2)]); all.union(box); faces.push(box); }
    });
    return { all, faces };
  };
  const gap = 0.006;
  const meet = (a: Box3, b: Box3) => a.min.x < b.max.x - gap && b.min.x < a.max.x - gap && a.min.y < b.max.y - gap && b.min.y < a.max.y - gap && a.min.z < b.max.z - gap && b.min.z < a.max.z - gap;
  // Everything may stand on a rug.
  const standing = (Object.keys(homeSlots) as HomeSlot[]).filter((s) => !['floor', 'walls', 'lamp', 'rug'].includes(homeSlots[s].kind));
  const parts = [{ slot: 'fixtures' as HomeSlot | 'fixtures', id: 'fixtures', ...facesOf('fixtures') }, ...standing.flatMap((slot) => homeThings.filter((t) => t.kind === homeSlots[slot].kind).map(({ id }) => ({ slot, id: id as string, ...facesOf(slot, id) })))];
  it('has no two things that go into each other, whatever one chooses', () => {
    const wrong: string[] = [];
    for (const [i, a] of parts.entries()) for (const b of parts.slice(i + 1)) {
      if (a.slot === b.slot || !meet(a.all, b.all)) continue;
      const near = b.faces.filter((f) => meet(f, a.all) || f.intersectsBox(a.all));
      if (a.faces.some((f) => f.intersectsBox(b.all) && near.some((g) => overlap(f, g)))) wrong.push(`${a.id} and ${b.id}`);
    }
    expect(wrong).toEqual([]);
  });
  /** Faces are flat, so they only have to cross, and not to share a room. */
  const overlap = (a: Box3, b: Box3) => (['x', 'y', 'z'] as const).every((k) => Math.min(a.max[k], b.max[k]) - Math.max(a.min[k], b.min[k]) > (a.max[k] - a.min[k] < gap || b.max[k] - b.min[k] < gap ? -1e-6 : gap));
  it('has everything inside the walls of its room', () => {
    const inner = flat.living + flat.wall;
    for (const { slot, id, all } of parts) {
      if (slot === 'fixtures' || homeSlots[slot].room === 'both') continue;
      const [from, to] = homeSlots[slot].room === 'living' ? [0, flat.living] : [inner, inner + flat.bedroom];
      expect(all.min.x, id).toBeGreaterThan(from - 0.005);
      expect(all.max.x, id).toBeLessThan(to + 0.005);
      expect(all.min.z, id).toBeGreaterThan(-flat.deep - 0.005);
      expect(all.max.z, id).toBeLessThan(0.005);
      expect(all.min.y, id).toBeGreaterThan(-0.005);
      expect(all.max.y, id).toBeLessThan(flat.high);
    }
  });
});

describe('the light behind the windows', () => {
  it('is bright by day and dark at night, in every season', () => {
    for (const season of ['spring', 'summer', 'autumn', 'winter'] as const) {
      expect(daylightAt(13, { season }).day, season).toBeGreaterThan(0.9);
      expect(daylightAt(0.5, { season }).day, season).toBe(0);
    }
    expect(daylightAt(17.9, { season: 'winter' }).day).toBeLessThan(daylightAt(17.9, { season: 'summer' }).day);
  });
  it('goes dark in steps and without jumps, so that the model is not made for every minute', () => {
    const all = Array.from({ length: 24 * 60 }, (_, i) => daylightAt(i / 60));
    expect(new Set(all.map((l) => l.sky.join() + l.day)).size).toBeLessThan(150);
    for (const [i, { day }] of all.entries()) expect(Math.abs(day - all[(i + 1) % all.length]!.day)).toBeLessThan(0.18);
    for (const { sky } of all) for (const colour of sky) expect(colour).toMatch(/^#[0-9a-f]{6}$/);
  });
});
