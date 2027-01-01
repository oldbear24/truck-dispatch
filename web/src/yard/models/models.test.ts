import { Box3, type Group, Mesh, Points, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { resting } from '../dog';
import { natureOf, type Season } from '../outside';
import { buildVehicle } from '../../garage/models/build';
import { swap } from '../../garage/catalogue/rules';
import { trailerLike, trailerTypes } from '../../garage/catalogue/trailers';
import { modelOf, type Vehicle, type VehicleId } from '../../garage/catalogue/vehicles';
import { type Kind, plans, plotSize, type YardPlan, yardSizes } from '../plan';
import { baysOf, type BuildingLevel, buildingKinds, craneHeight, heights, type PlotView, scaffoldOf, type SiteStep, plotText } from '../plots';
import { parked, pool, shown } from './materials';
import { createGlass, placesIn } from './museum';
import { createPlots } from './plots';
import { createArm, createDigger, createWorker } from './site';
import { sizeOf, trailerOf } from '../vehicle';
import { createFairyLights } from './christmas';
import { createDog } from './dog';
import { createTown } from './town';
import { Crowd } from '../scene/crowd';
import { aheadOf, createGuest, createPart, createServiceTruck, hasPictures, partsOf } from './vehicle';
import { createYard, plainDress } from './yard';

const body = (model: Group) => model.children[0] as Mesh;
const triangles = (model: Group) => body(model).geometry.getIndex()!.count / 3;
const all = ['bozena', 'regional', 'longhaul', 'heavy', 'flea', 'van'] as const satisfies VehicleId[];
const createVehicle = (vehicle: Vehicle, trailer = trailerOf(vehicle)) => partsOf({ vehicle, trailer }).map(createPart);
const vehicles = new Map(all.map((model) => [model, createVehicle({ model })]));
const models = { town: createTown(plans.small, natureOf()), yard: createYard(plans.small, natureOf()), ...Object.fromEntries([...vehicles].flatMap(([model, parts]) => parts.map((part, i) => [`${model} ${i}`, part]))) };
const boxOf = (...parts: Mesh[]) => parts.reduce((box, part) => box.union(new Box3().setFromObject(part, true)), new Box3());

it('makes only numbers that can be drawn', () => {
  for (const model of Object.values(models)) {
    for (const name of ['position', 'normal', 'color']) expect(body(model).geometry.getAttribute(name).array.every(Number.isFinite)).toBe(true);
  }
});

it('stays light with a full yard', () => {
  const of = (model: VehicleId) => vehicles.get(model as (typeof all)[number])!.reduce((sum, part) => sum + triangles(part), 0);
  expect(triangles(models.town) + triangles(models.yard) + 4 * of('heavy') + 2 * of('flea')).toBeLessThan(52_000);
});

it('stays light when trailers stand there, too', () => {
  const most = (looks: Vehicle[][]) => Math.max(...looks.map((parts) => parts.reduce((sum, vehicle, i) => sum + triangles(createPart({ vehicle, isPulled: i > 0 })), 0)));
  const trailers = trailerTypes.flatMap((type) => [undefined, ...(modelOf(type).cargo ?? [])].map((cargo) => trailerLike(type, { model: 'heavy' }, cargo)));
  const count = (kind: Kind) => plans.small.parking.filter((p) => p.kind === kind).length;
  const full = count('truck') * most(trailers.map((trailer) => [{ model: 'heavy' }, trailer])) + count('van') * most([[{ model: 'flea' }]]) + count('trailer') * most(trailers.map((trailer) => [trailer]));
  expect(triangles(models.town) + triangles(models.yard) + full).toBeLessThan(52_000);
});

it.each(['spring', 'summer', 'autumn', 'winter'] satisfies Season[])('stays light in %s, also with Christmas lights', (season) => {
  const [town, yard] = [createTown(plans.small, natureOf(season)), createYard(plans.small, natureOf(season), { ...plainDress, isChristmas: true })];
  expect(triangles(town) + triangles(yard)).toBeLessThan(30_000);
  for (const model of [town, yard]) expect(body(model).geometry.getAttribute('position').array.every(Number.isFinite)).toBe(true);
});

const nature = natureOf('summer');
const levels = [1, 2, 3] as const satisfies BuildingLevel[];
const steps = [1, 2, 3] as const satisfies SiteStep[];
/** One plot around the origin. */
const alonePlan: YardPlan = { ...plans.small, plots: [{ x: 0, z: 0, turn: 0 }] };
const plotModel = (plot: PlotView) => createPlots(alonePlan, [plot], nature);

describe('on a plot', () => {
  it.each(buildingKinds)('a %s grows with every level, stays on its plot, and is as high as the camera thinks', (kind) => {
    const tops = levels.map((level) => {
      const { min, max } = boxOf(body(plotModel({ kind, level, site: null })));
      expect(Math.max(-min.x, max.x)).toBeLessThan(plotSize.width / 2 + 0.3);
      expect(Math.max(-min.z, max.z)).toBeLessThan(plotSize.depth / 2 + 0.3);
      expect(Math.abs(max.y - heights[kind][level - 1]!), `${kind} ${level} ${max.y}`).toBeLessThan(0.6);
      return max.y;
    });
    expect(tops).toEqual(tops.toSorted((a, b) => a - b));
  });

  it('every step of every building site looks different, and has a crane that reaches over the building', () => {
    for (const kind of buildingKinds) {
      for (const level of levels) {
        const old = (level - 1) as 0 | 1 | 2;
        const models = steps.map((step) => plotModel({ kind, level: old, site: { level, step } }));
        expect(new Set(models.map(triangles)).size).toBe(3);
        for (const model of models) {
          expect(triangles(model)).toBeLessThan(9000);
          const { min, max } = boxOf(body(model));
          expect(max.y).toBeLessThan(craneHeight(kind, level) + 0.1);
          expect(min.x).toBeGreaterThan(-plotSize.width / 2 - 0.3);
          expect(max.x).toBeLessThan(plotSize.step - plotSize.width / 2); // the crane stands between two plots
          expect(Math.max(-min.z, max.z)).toBeLessThan(plotSize.depth / 2 + 0.3);
          expect(body(model).geometry.getAttribute('position').array.every(Number.isFinite)).toBe(true);
        }
      }
    }
  });

  it('a building that is not finished has no light in its windows', () => {
    const lit = (plot: PlotView) => {
      const glow = body(plotModel(plot)).geometry.getAttribute('glow');
      return Array.from({ length: glow.count }, (_, i) => glow.getW(i)).filter((v) => v > 0).length;
    };
    expect(lit({ kind: 'office', level: 0, site: { level: 3, step: 3 } })).toBeLessThan(lit({ kind: 'office', level: 3, site: null }) / 4);
    expect(scaffoldOf({ kind: 'office', level: 0, site: { level: 3, step: 1 } })).toBeNull();
  });

  it('only small models move', () => {
    expect(triangles(createArm()) + triangles(createDigger()) + 3 * triangles(createWorker('#ffffff'))).toBeLessThan(1500);
  });
});

/** Triangles in the picture, and those that throw shadows. */
const costs = (model: Group) => {
  const mesh = body(model);
  const { geometry } = mesh;
  const count = () => geometry.drawRange.count / 3;
  const seen = count();
  mesh.onBeforeShadow(...([] as never as Parameters<Mesh['onBeforeShadow']>));
  const shadow = count();
  mesh.onAfterShadow(...([] as never as Parameters<Mesh['onAfterShadow']>));
  expect(count()).toBe(seen);
  return { seen, shadow };
};

const known = new Map<string, Group>();
const built = (part: Parameters<typeof createPart>[0]) => {
  const key = JSON.stringify(part);
  if (!known.has(key)) known.set(key, createPart(part));
  return known.get(key)!;
};

it.each(yardSizes)('a full %s yard is not too much for a phone', (size) => {
  const plan = plans[size];
  const most = plan.plots.map((_, i): PlotView => ({ kind: buildingKinds[Math.min(i, 4)]!, level: 3, site: null }));
  const scenery = [createTown(plan, nature), createYard(plan, nature, { ...plainDress, isChristmas: true }), createPlots(plan, most, nature)].map(costs);
  const crowd = new Crowd();
  crowd.gather(plan.parking.map(({ kind }, i) => {
    const vehicle: Vehicle = kind === 'van' ? { model: 'van' } : kind === 'truck' ? { model: (['bozena', 'regional', 'longhaul', 'heavy'] as const)[i % 4]! } : trailerLike('reefer', { model: 'heavy' });
    const trailer = kind === 'truck' ? trailerOf(vehicle) : null;
    return { model: { kind, vehicle, trailer }, parts: partsOf({ vehicle, trailer }).map(built) };
  }), { small: 0, medium: 0.3, large: 0.5 }[size]);
  const [vehicles, shadow] = [crowd.group.children[0]!, crowd.group.children.at(-1)!].map((mesh) => (mesh as Mesh).geometry.getIndex()!.count / 3) as [number, number];
  const seen = scenery.reduce((n, c) => n + c.seen, vehicles + shadow);
  const all = seen + scenery.reduce((n, c) => n + c.shadow, shadow);
  // Before yards could grow, a full one had 40,000, and 80,000 with new shadows.
  const [mostSeen, mostAll] = { small: [50_000, 65_000], medium: [72_000, 95_000], large: [128_000, 160_000] }[size] as [number, number];
  expect(seen, JSON.stringify({ scenery, vehicles })).toBeLessThan(mostSeen);
  expect(all, JSON.stringify({ scenery, vehicles })).toBeLessThan(mostAll);
});

describe('a vehicle', () => {
  it.each(all)('stands on the ground and has the planned size: %s', (model) => {
    const { min, max } = boxOf(...vehicles.get(model)!.map(body));
    const size = sizeOf({ vehicle: { model }, trailer: trailerOf({ model }) });
    expect(min.y).toBeCloseTo(0, 2);
    expect(Math.abs(max.y - size.y)).toBeLessThan(0.15);
    expect(Math.abs((max.x - min.x) / 2 - size.x)).toBeLessThan(0.3);
    expect(Math.abs(max.x + min.x)).toBeLessThan(0.65); // its middle is the origin
  });

  it.each(all)('is the same as in the garage, with every part: %s', (model) => {
    const count = (vehicle: Vehicle) => body(createVehicle(vehicle)[0]!).geometry.getAttribute('position').count;
    const shaped = ([['lightbar', 'lightbar-round'], ['bullbar', 'bullbar-low'], ['beacons', 'beacons-twin']] as const).reduce<Vehicle>((v, [slot, id]) => swap(v, slot, id)?.vehicle ?? v, { model });
    for (const vehicle of [{ model }, shaped]) expect(count(vehicle)).toBe(buildVehicle(vehicle, null, true).body.position.length / 3);
    expect(count(shaped)).toBeGreaterThan(count({ model }));
  });
});

it('only what one sees from above gets a picture: a sign and a plate in front, but not a plate behind', () => {
  const plate = { country: 'CZ', text: '1A2 3456' };
  const has = (vehicle: Vehicle) => hasPictures(buildVehicle(vehicle));
  expect([has({ model: 'curtain', plate }), has({ model: 'reefer', plate }), has({ model: 'lowloader', plate })]).toEqual([false, false, false]);
  expect([has({ model: 'curtain', plate, sign: 'Novak' }), has({ model: 'bozena', plate }), has({ model: 'flea', plate })]).toEqual([true, true, true]);
});

describe('a trailer that stands alone', () => {
  const alone = trailerTypes.flatMap((type) => [undefined, ...(modelOf(type).cargo ?? [])].map((cargo) => trailerLike(type, { model: 'regional' }, cargo)));
  /** The lowest corner of the legs, which are in front of all wheels. */
  const legs = (part: Group, vehicle: Vehicle, isPulled: boolean) => {
    const position = body(part).geometry.getAttribute('position');
    const xs = Array.from({ length: position.count }, (_, i) => i).filter((i) => position.getX(i) > aheadOf({ vehicle, isPulled }) - 1.2);
    return Math.min(...xs.map((i) => position.getY(i)));
  };

  it('is in the middle of its place and has the planned size', () => {
    for (const vehicle of alone) {
      const { min, max } = boxOf(body(createPart({ vehicle, isPulled: false })));
      const size = sizeOf({ vehicle, trailer: null });
      const name = `${vehicle.model} ${vehicle.cargo ?? ''}`;
      expect(min.y, name).toBeCloseTo(0, 2);
      expect(Math.abs(max.y - size.y), name).toBeLessThan(0.15);
      expect(Math.abs((max.x - min.x) / 2 - size.x), name).toBeLessThan(0.15);
      expect(Math.abs(max.x + min.x), name).toBeLessThan(0.15);
    }
  });

  it('stands on its legs, and lifts them behind a truck', () => {
    for (const vehicle of alone) {
      expect(legs(createPart({ vehicle, isPulled: false }), vehicle, false)).toBeCloseTo(0, 2);
      expect(legs(createPart({ vehicle, isPulled: true }), vehicle, true)).toBeGreaterThan(0.25);
    }
  });

  it('has its lamps off for good', () => {
    expect(createPart({ vehicle: { model: 'curtain' }, isPulled: false }).children).toHaveLength(1);
    expect(createPart({ vehicle: { model: 'curtain' }, isPulled: true }).children.length).toBeGreaterThan(1);
  });
});

it('hangs the lights at Christmas on what is there', () => {
  for (const vehicle of [...all.map((model): Vehicle => ({ model })), ...trailerTypes.map((model): Vehicle => ({ model })), { model: 'container', cargo: 'container' } satisfies Vehicle]) {
    const [lights, own] = [boxOf(createFairyLights(vehicle).children[0] as Mesh), boxOf(body(createPart({ vehicle, isPulled: false })))];
    own.translate({ x: -aheadOf({ vehicle, isPulled: false }), y: 0, z: 0 } as never);
    expect(own.expandByScalar(0.25).containsBox(lights), vehicle.model).toBe(true);
  }
});

describe('the dog', () => {
  const poses = {
    sleeping: resting({ bed: 'blanket', isAwake: false }), awake: resting({ bed: 'blanket', isAwake: true }),
    standing: { ...resting({ bed: 'blanket', isAwake: true }), up: 1 }, trotting: { ...resting({ bed: 'blanket', isAwake: true }), up: 1, walked: 1.3 },
  };

  it('stays on the ground and gets up to his full height', () => {
    const { mesh, pose } = createDog();
    const heights = Object.values(poses).map((now) => {
      pose(now);
      const { min, max } = boxOf(mesh);
      expect(min.y).toBeGreaterThan(-0.12);
      expect(min.y).toBeLessThan(0.15);
      return max.y;
    });
    expect(heights[0]!).toBeLessThan(heights[1]!);
    expect(heights[1]!).toBeLessThan(heights[2]!);
    expect(heights[2]!).toBeLessThan(2);
    expect(mesh.geometry.getIndex()!.count / 3).toBeLessThan(1500);
  });

  it('is one mesh, and a pose does not change his shape for good', () => {
    const { mesh, pose } = createDog();
    expect(mesh).toBeInstanceOf(Mesh);
    pose(poses.sleeping);
    const before = [...mesh.geometry.getAttribute('position').array];
    pose(poses.trotting);
    pose(poses.sleeping);
    expect([...mesh.geometry.getAttribute('position').array]).toEqual(before);
  });
});

describe('the museum', () => {
  const guests: VehicleId[] = ['murmel', 'pelikan', 'bozena', 'regional', 'longhaul', 'heavy', 'city', 'flea', 'van'];

  it('has room for 1, 3 and 6, and every vehicle fits: in its hall, under the roof, and beside the others', () => {
    expect(([1, 2, 3] as const).map((level) => placesIn(level).length)).toEqual([1, 3, 6]);
    for (const level of [1, 2, 3] as const) {
      const plan = { ...plans.small, plots: [{ x: 0, z: 0, turn: 0 }] };
      const hall = body(createPlots(plan, [{ kind: 'museum', level, site: null }], natureOf())).geometry.getAttribute('position');
      for (const model of guests) {
        const boxes = placesIn(level).map(({ x, y, z, turn }) => {
          const guest = createGuest({ model });
          guest.position.set(x, y, z);
          guest.rotation.y = (turn * Math.PI) / 180;
          guest.updateMatrixWorld(true);
          // Along its own length, because the one on the round stand is turned.
          const { min, max } = boxOf(body(guest));
          return { guest, box: { min, max } };
        });
        boxes.forEach(({ guest, box }, i) => {
          const name = `${model} on ${level}, place ${i}`;
          expect(Math.max(-box.min.x, box.max.x), name).toBeLessThan(plotSize.width / 2);
          expect(box.max.z, name).toBeLessThan(3.4);
          expect(box.min.z, name).toBeGreaterThan(-4.9);
          boxes.slice(i + 1).forEach(({ box: other }) => expect(box.max.x <= other.min.x || other.max.x <= box.min.x || box.max.y <= other.min.y || other.max.y <= box.min.y, name).toBe(true));
          // No corner of the hall is inside of it, above its wheels.
          const own = body(guest).geometry.boundingBox!;
          const shift = body(guest).position.x;
          const toHere = guest.matrixWorld.clone().invert();
          const p = new Vector3();
          let hits = 0;
          for (let c = 0; c < hall.count; c++) {
            p.fromBufferAttribute(hall, c).applyMatrix4(toHere);
            if (p.x - shift > own.min.x + 0.05 && p.x - shift < own.max.x - 0.05 && p.y > 0.12 && p.y < own.max.y - 0.05 && Math.abs(p.z) < 1.2) hits++;
          }
          expect(hits, name).toBe(0);
        });
      }
    }
  }, 30_000);

  it('shows its guests without lamps, rust and snow, and glass costs little', () => {
    const guest = createGuest({ model: 'bozena', dirt: 0.8 });
    expect(body(guest).material).toBe(shown);
    expect(guest.children.slice(1).filter((part) => part.visible).every((part) => part.type === 'Group')).toBe(true);
    const surface = body(guest).geometry.getAttribute('surface');
    expect(Array.from({ length: surface.count }, (_, i) => surface.getZ(i)).every((v) => v === 0)).toBe(true);
    for (const level of [1, 2, 3] as const) expect(createGlass(level).geometry.getIndex()!.count / 3).toBeLessThan(60);
  });
});

describe('service trucks at their workshop', () => {
  const helpers = ['Helper', 'Wrench', 'Old Reliable'];
  const truck = createServiceTruck({ kind: 'own', colours: ['#5fa23f', '#f3e6c3'], name: 'Helper', sign: 'Novak' });

  it('have a place for each one that a level has, and are inside while somebody works on the building', () => {
    const at = (level: 0 | BuildingLevel, more: Partial<PlotView> = {}) => baysOf({ kind: 'workshop', level, site: null, helpers, ...more }).length;
    expect([at(0), at(1), at(2), at(3)]).toEqual([0, 1, 1, 2]);
    expect([at(3, { helpers: ['Helper'] }), at(3, { helpers: [] }), at(2, { site: { level: 3, step: 1 } }), at(3, { kind: 'office' })]).toEqual([1, 0, 0, 0]);
  });

  it('are dark at night, like everything that is parked', () => {
    expect(body(truck).material).toBe(parked);
    const lights: string[] = [];
    truck.traverse((part) => { if (part instanceof Points || (part instanceof Mesh && part.material === pool)) lights.push(part.type); });
    expect(lights).toEqual([]);
  });

  it('keep their own bay while the other one is on its way', () => {
    const at = (...helpers: (string | null)[]) => baysOf({ kind: 'workshop', level: 3, site: null, helpers });
    const [helper, wrench] = at('Helper', 'Wrench');
    expect([at(null, 'Wrench'), at('Helper', null), at(null, null)]).toEqual([[wrench], [helper], []]);
    expect(plotText(0, { kind: 'workshop', level: 3, site: null, helpers: [null, 'Wrench'] })).toBe('Plot 1, Workshop, level 3, Wrench is at home');
  });

  it.each([1, 2, 3] as const)('stand on their plot and not in anything, at level %i', (level) => {
    const plan = { ...plans.small, plots: [{ x: 0, z: 0, turn: 0 }] };
    const building = body(createPlots(plan, [{ kind: 'workshop', level, site: null }], natureOf())).geometry.getAttribute('position');
    const boxes = baysOf({ kind: 'workshop', level, site: null, helpers }).map(({ x, z, turn }) => {
      truck.position.set(x, 0, z);
      truck.rotation.y = (turn * Math.PI) / 180;
      truck.updateMatrixWorld(true);
      return boxOf(body(truck));
    });
    for (const [i, box] of boxes.entries()) {
      expect(Math.max(-box.min.x, box.max.x)).toBeLessThan(plotSize.width / 2 + 0.05);
      expect(box.max.z).toBeLessThan(plotSize.depth / 2 + 0.3);
      if (i) expect(box.intersectsBox(boxes[0]!)).toBe(false);
      // The second one stands half inside, behind the open door. What lies on the ground is not in the way.
      const [near, low] = [Math.max(box.min.z, i ? 2.4 : -9), 0.3];
      let hits = 0;
      for (let k = 0; k < building.count; k++) {
        const [px, py, pz] = [building.getX(k), building.getY(k), building.getZ(k)];
        if (px > box.min.x + 0.12 && px < box.max.x - 0.12 && py > low && py < box.max.y && pz > near && pz < box.max.z - 0.12) hits++;
      }
      expect(hits).toBe(0);
    }
  });
});
