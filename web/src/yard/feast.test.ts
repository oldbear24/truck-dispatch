import { type Group, type Mesh, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { crowds, type Feast, partyAt, rankOf } from './feast';
import { createFeast } from './models/feast';
import { plans, yard, yardSizes } from './plan';

const badges = [10_000, 50_000, 100_000, 250_000, 500_000, 1_000_000];
const company = { name: 'Novák Trans', colours: ['#5fa23f', '#f3e6c3'] as const };
const triangles = (feast: Group) => (feast.children[0] as Mesh).geometry.getIndex()!.count / 3;
const built = (feast: Feast, others?: number[]) => createFeast(feast, partyAt(plans.small, feast, others), company);

it('is larger with every badge, and really large for the last one', () => {
  expect(badges.map(rankOf)).toEqual([0, 1, 2, 3, 4, 5]);
  const [people, costs] = [badges.map((km) => partyAt(plans.small, { place: 1, km }).people.length), badges.map((km) => triangles(built({ place: 1, km })))];
  expect(people).toEqual([...crowds]);
  expect(costs).toEqual(costs.toSorted((a, b) => a - b));
  // A small feast is as light as a service truck, and the largest one is there on one day in the life of a truck.
  expect(costs[0]).toBeLessThan(1_300);
  expect(costs[5]).toBeLessThan(9_500);
});

describe.each(yardSizes)('in a %s yard', (size) => {
  const plan = plans[size];
  const places = plan.parking.flatMap(({ kind }, i) => (kind === 'trailer' ? [] : [i]));

  it('everybody stands inside the wall and beside the gate, and there are always some', () => {
    for (const place of places) {
      for (const km of badges) {
        const { people, poles, far, nose } = partyAt(plan, { place, km });
        expect(people.length, `${place} ${km}`).toBeGreaterThanOrEqual(Math.min(4, crowds[rankOf(km)]));
        const { x, z } = plan.parking[place]!;
        for (const at of [...people.map((p) => ({ x: x + p.x, z: z + p.z })), ...[...poles, ...far].flatMap((p) => (p === null ? [] : [{ x: x + p, z: z + nose + 0.12 }]))]) {
          expect(at.x).toBeGreaterThan(plan.left + 0.7);
          expect(at.x).toBeLessThan(yard.right - 0.7);
          expect(at.z).toBeLessThan(yard.front - 0.6);
          expect(at.x < yard.gate.from || at.x > yard.gate.to || at.z < yard.front - 6, `${place}: ${at.x} ${at.z}`).toBe(true);
        }
      }
    }
  });

  it('two feasts beside each other share the ground', () => {
    const [a, b] = places;
    const [one, other] = [partyAt(plan, { place: a!, km: 1_000_000 }, [a!, b!]), partyAt(plan, { place: b!, km: 1_000_000 }, [a!, b!])];
    const [p, q] = [plan.parking[a!]!, plan.parking[b!]!];
    for (const m of one.people) for (const n of other.people) expect(Math.hypot(p.x + m.x - q.x - n.x, p.z + m.z - q.z - n.z)).toBeGreaterThan(0.5);
    expect(one.people.length).toBeGreaterThan(3);
  });
});

it('nothing of it is in the ground, in the vehicle or in front of its lamps', () => {
  for (const place of [1, 4]) {
    for (const km of badges) {
      const { nose, high } = partyAt(plans.small, { place, km });
      const { position } = (built({ place, km }).children[0] as Mesh).geometry.attributes;
      const p = new Vector3();
      for (let i = 0; i < position!.count; i++) {
        p.fromBufferAttribute(position as never, i);
        expect(p.y).toBeGreaterThan(-0.01);
        if (p.z < nose - 0.35) throw new Error(`${km}: ${p.toArray()}`);
        expect(p.y).toBeLessThan(high + 2);
      }
    }
  }
});
