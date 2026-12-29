import { Box3, type Group, Mesh, type MeshStandardMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { Builder } from '../models/kit';
import { gates, lampKinds, things, walls } from '../models/decor';
import { createYard, plainDress } from '../models/yard';
import { natureOf, type Season } from '../outside';
import { plans, yard, yardSizes } from '../plan';
import { type DecorId, decorItems, type DecorSlot, decorSlots, placeKinds, type YardLook } from './catalogue';
import { itemsFor, lookOf, priceOf, problemsOf, put, sameLook, slotsIn, spare, toBuy } from './rules';
import { flagsAt, room, signAt, spots } from './spots';

const slotNames = Object.keys(decorSlots) as DecorSlot[];
const body = (model: Group) => model.children[0] as Mesh;
const built = (build: (b: Builder) => void) => {
  const b = new Builder();
  build(b);
  return b.build();
};

describe('the catalogue', () => {
  it('has different ids, prices in the promised range, and something for every place', () => {
    expect(new Set(decorItems.map((item) => item.id)).size).toBe(decorItems.length);
    for (const { price, id } of decorItems) expect(price === 0 || (price >= 100 && price <= 4000), id).toBe(true);
    for (const kind of placeKinds) expect(decorItems.some((item) => item.kind === kind), kind).toBe(true);
    for (const slot of slotNames) if ('isNeeded' in decorSlots[slot]) expect(itemsFor(slot)[0]!.price, slot).toBe(0);
  });

  it('gives a yard that grows more places, and takes none away', () => {
    const [small, medium, large] = yardSizes.map((size) => slotsIn(size, true));
    expect(medium).toEqual(expect.arrayContaining(small!));
    expect(large).toEqual(expect.arrayContaining(medium!));
    expect(large!.length).toBe(slotNames.length);
    expect(slotsIn('small', false)).not.toContain('kennel');
    for (const size of yardSizes) for (const slot of slotsIn(size, true)) if (decorSlots[slot].kind in room) expect(spots[size][slot], `${size} ${slot}`).toBeDefined();
  });
});

describe('a look', () => {
  const look: YardLook = { 'large-1': 'fountain', 'tree-1': 'tree-fir', 'tree-2': 'tree-fir' };

  it('has what every yard has, and leaves out what this page does not know', () => {
    expect(lookOf({}, 'small', true)).toEqual({ wall: 'wall-brick', gate: 'gate-plain', lamps: 'lamps-plain', kennel: 'kennel-old' });
    expect(lookOf({ 'tree-1': 'tree-of-tomorrow' as DecorId, 'large-4': 'coffee' }, 'small', false)).toEqual({ wall: 'wall-brick', gate: 'gate-plain', lamps: 'lamps-plain' });
  });

  it('costs only what the company does not have yet', () => {
    expect(priceOf(look, {})).toBe((3500 + 2 * 300) * 100);
    expect(toBuy(look, { 'tree-fir': 1 }).map(({ item, count }) => [item.id, count])).toEqual([['fountain', 1], ['tree-fir', 1]]);
    // Put away and taken out again
    const away = put(look, 'large-1', null);
    expect(priceOf(away, { fountain: 1, 'tree-fir': 2 })).toBe(0);
    expect(spare('fountain', away, { fountain: 1 })).toBe(1);
    expect(priceOf(put(away, 'large-1', 'fountain'), { fountain: 1, 'tree-fir': 2 })).toBe(0);
  });

  it('is the same with and without what every yard has', () => {
    expect(put({ wall: 'wall-hedge' }, 'wall', 'wall-brick')).toEqual({});
    expect(sameLook({ wall: 'wall-brick' }, {})).toBe(true);
    expect(sameLook(look, put(look, 'tree-1', 'tree-lime'))).toBe(false);
  });

  it('is refused when something is in the wrong place', () => {
    expect(problemsOf(look, 'small', true)).toEqual([]);
    expect(problemsOf({ 'tree-1': 'fountain' }, 'small', true)).toHaveLength(1);
    expect(problemsOf({ 'large-4': 'fountain' }, 'small', true)).toHaveLength(1);
    expect(problemsOf({ kennel: 'kennel-villa' }, 'small', false)).toHaveLength(1);
  });
});

describe('the models', () => {
  const all = { ...things, ...walls, ...gates, ...lampKinds } as Record<string, unknown>;

  it('are there for everything in the catalogue', () => {
    const others = ['gate-plain', 'lamps-plain', 'kennel-old', 'kennel-villa', 'sign-board', 'sign-light', 'flags-two', 'flags-four'];
    for (const { id } of decorItems) expect(id in all || others.includes(id), id).toBe(true);
  });

  it.each(['summer', 'autumn', 'winter'] satisfies Season[])('stay in their room in %s', (season) => {
    for (const item of decorItems) {
      const build = things[item.id];
      if (!build) continue;
      const { min, max } = new Box3().setFromObject(body(built((b) => build(b, natureOf(season), plainDress.company))), true);
      const { x, z } = room[item.kind as keyof typeof room];
      expect(Math.max(-min.x, max.x), `${item.id} x`).toBeLessThan(x / 2 + 0.15);
      expect(Math.max(-min.z, max.z), `${item.id} z`).toBeLessThan(z / 2 + 0.15);
      expect(min.y, item.id).toBeGreaterThan(-0.3);
    }
  });

  it('leave room for a truck in the gate', () => {
    for (const build of Object.values(gates)) {
      const position = body(built(build)).geometry.getAttribute('position');
      for (let i = 0; i < position.count; i++) {
        const [x, y] = [position.getX(i), position.getY(i)];
        if (y < 4.2) expect(x < 1.6 || x > 7.4, `${x} ${y}`).toBe(true);
      }
    }
  });

  it('are light, also when a large yard has the most of everything', () => {
    const full = Object.fromEntries(slotsIn('large', true).map((slot) => [slot, itemsFor(slot).at(-1)!.id])) as YardLook;
    const count = (look: YardLook) => body(createYard(plans.large, natureOf(), { ...plainDress, look })).geometry.drawRange.count / 3;
    expect(count(full) - count({})).toBeLessThan(16_000);
  });

  it('put the sign and the flags beside the gate and not in it', () => {
    expect(signAt.x + signAt.wide / 2).toBeLessThan(yard.gate.from);
    for (const { x } of flagsAt) expect(x).toBeGreaterThan(yard.gate.to + 1);
    expect((body(createYard(plans.small, natureOf())).material as MeshStandardMaterial).isMeshStandardMaterial).toBe(true);
  });
});
