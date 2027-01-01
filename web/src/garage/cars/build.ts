import { addNumber } from '../models/number';
import { arc, blend, type Coat, Kit, type Look, type Point } from '../models/kit';
import { amber, bright, chrome, dark, iron, plastic, red, steel, tail, white } from '../models/looks';
import { Model } from '../models/model';
import { type Column, Shell, type Skin } from '../models/shell';
import type { CarLook, CarModelId } from './look';

// Small cars, built with the kit of the trucks. The origin is on the road in the middle between the axles, and the front looks along X.

interface Car {
  /** Between the axles, and the size of a wheel. */
  base: number;
  radius: number;
  wide: number;
  /** Ends of the body, and its lower edge. */
  front: number;
  back: number;
  sill: number;
  /** The upper edge of the body from the front to the rear: the bonnet, its end at the windscreen, and behind the rear window. */
  nose: number;
  bonnet: number;
  waist: number;
  rear: number;
  /** How round both ends are. */
  round: number;
  /** The part with the windows, from the waist to the roof. */
  top: { front: number; back: number; lean: number; slope: number; high: number; half: number; roof: number; cuts: number[] };
  addMore: (b: Kit, car: Car) => void;
}

const cars: Record<CarModelId, Car> = {
  ladybird: {
    base: 2.05, radius: 0.29, wide: 1.44, front: 1.62, back: -1.6, sill: 0.25, nose: 0.62, bonnet: 0.84, waist: 0.88, rear: 0.74, round: 0.26,
    top: { front: 0.72, back: -1.2, lean: 0.42, slope: 0.5, high: 0.4, half: 0.66, roof: 0.1, cuts: [-0.3] }, addMore: addLadybird,
  },
  sparrow: {
    base: 2.5, radius: 0.31, wide: 1.68, front: 2.0, back: -1.86, sill: 0.25, nose: 0.66, bonnet: 0.93, waist: 0.98, rear: 0.98, round: 0.14,
    top: { front: 1.05, back: -1.72, lean: 0.72, slope: 0.26, high: 0.42, half: 0.78, roof: 0.07, cuts: [-0.95, 0.05] }, addMore: addSparrow,
  },
  badger: {
    base: 2.25, radius: 0.37, wide: 1.6, front: 1.78, back: -1.68, sill: 0.42, nose: 0.98, bonnet: 1.08, waist: 1.12, rear: 1.12, round: 0.08,
    top: { front: 0.66, back: -1.62, lean: 0.24, slope: 0.08, high: 0.5, half: 0.74, roof: 0.06, cuts: [-0.72, -0.64] }, addMore: addBadger,
  },
};

/** The body seen from the side, with both arches. */
function outlineOf({ base, radius, front, back, sill, nose, bonnet, waist, rear, round, top }: Car, steps: number): Point[] {
  const open = radius + 0.06;
  const start = (Math.asin(Math.max(-0.9, Math.min(1, (sill - radius) / open))) * 180) / Math.PI;
  const arch = (x: number) => arc([x, radius], open, 180 - start, start, steps);
  return [
    [back + 0.05, sill], ...arch(-base / 2), ...arch(base / 2), [front - 0.05, sill], [front, sill + 0.08],
    [front, nose - round], ...arc([front - round, nose - round], round, 20, 78, 4), [top.front + 0.08, bonnet], [top.front, waist], [top.back, waist],
    [back + round, rear], ...arc([back + round, rear - round], round, 100, 172, 4), [back, sill + 0.08],
  ];
}

function addWheel(b: Kit, x: number, z: number, radius: number, rim: string): void {
  const side = Math.sign(z);
  b.rod(radius, 0.19, [x, radius, z], 'z', '#1d2125', { gloss: 0.12, dirt: 1 }, b.isSmall ? 10 : 20);
  b.rod(radius * 0.62, 0.02, [x, radius, z + side * 0.096], 'z', rim, { gloss: 0.6, metal: 0.4, dirt: 0.8 }, 16);
  b.fine(() => b.rod(radius * 0.2, 0.03, [x, radius, z + side * 0.1], 'z', blend(rim, '#20262c', 0.35), chrome, 10));
}

function addCar(b: Kit, car: Car, { plate }: CarLook): void {
  const { base, radius, wide, front, back, sill, waist, rear, top, addMore } = car;
  const half = wide / 2;
  const [paint, look] = b.paint();
  b.profile(outlineOf(car, b.isSmall ? 5 : 10), wide, paint, look, 0.07);
  // What one sees between the wheels and below
  b.box([base + radius * 2.6, 0.3, wide - 0.5], [0, sill - 0.04, 0], '#14181c', plastic);
  for (const x of [base / 2, -base / 2]) b.box([radius * 2.1, radius * 1.5, wide - 0.42], [x, 0.16, 0], '#101316', plastic);
  const high = waist + top.high;
  const glass = new Shell([
    { y: waist - 0.02, front: top.front, back: top.back, half: top.half, round: [0.24, 0.3], cuts: top.cuts },
    { y: high, front: top.front - top.lean, back: top.back + top.slope, half: top.half - 0.12, round: [0.2, 0.26], cuts: top.cuts.map((c) => c - 0.02) },
    { y: high + top.roof, front: top.front - top.lean - 0.2, back: top.back + top.slope + 0.14, half: top.half - 0.26, round: [0.16, 0.2], cuts: top.cuts.map((c) => c - 0.04) },
  ]);
  // The roof has the second colour. Only the modern one is the same all over.
  const roof: [string, Look] = car === cars.sparrow ? b.paint() : [b.coat.second, { gloss: 0.5, rust: 0.4 }];
  const skin = (row: number, column: Column): Skin => {
    if (row > 0) return roof;
    if (column.startsWith('corner')) return b.isSmall || column === 'corner0' ? { frame: [0.03, 0.01, 0.03, 0.07] } : { frame: [0.03, 0, 0.03, 0] };
    // The pillar between two doors of the one with the short cab
    if (car === cars.badger && column === 'side1') return b.paint();
    return { frame: [0.04, column === 'back' ? 0.07 : 0.035, 0.045, column === 'back' ? 0.07 : 0.035] };
  };
  glass.build(b, skin, { steps: b.isSmall ? 2 : 4, frontCuts: [], lining: '#8d8f90', top: roof });
  // Seats and a wheel, seen through the windows
  b.fine(() => {
    for (const [x, z] of [[0.02, 0.34], [0.02, -0.34]] as const) { b.block([0.44, 0.16, 0.44], [x, waist - 0.3, z], '#4a4038', { gloss: 0.1 }, 0.05); b.block([0.12, 0.58, 0.42], [x - 0.24, waist - 0.24, z], '#4a4038', { gloss: 0.1 }, 0.05, { z: 10 }); }
    b.block([0.14, 0.5, wide - 0.5], [top.back + 0.62, waist - 0.3, 0], '#4a4038', { gloss: 0.1 }, 0.05);
    b.block([0.26, 0.14, wide - 0.34], [top.front - 0.26, waist - 0.13, 0], dark, plastic, 0.04);
    b.place([top.front - 0.5, waist + 0.02, -0.34], { z: 24 }, () => b.turned([[0.17, -0.014], [0.2, -0.014], [0.2, 0.014], [0.17, 0.014]], [0, 0, 0], '#20262c', { gloss: 0.3 }, 16));
  });
  for (const x of [base / 2, -base / 2]) for (const z of [half - 0.1, -half + 0.1]) addWheel(b, x, z, radius, car === cars.sparrow ? '#c3ccd3' : bright);
  // Doors, with a seam around each and a handle
  const seam = blend(b.coat.main, '#0c1118', 0.6);
  b.fine(() => b.mirrored(() => {
    const [from, to] = [top.cuts.at(-1)! - (car === cars.sparrow ? 0.03 : 0.1), top.front - 0.1];
    for (const x of [from, to]) b.box([0.014, waist - sill - 0.16, 0.01], [x, sill + 0.1, half + 0.001], seam);
    b.box([to - from, 0.014, 0.01], [(from + to) / 2, sill + 0.1, half + 0.001], seam);
    b.box([0.16, 0.03, 0.03], [from + 0.14, waist - 0.14, half + 0.012], ...(car === cars.ladybird ? [bright, chrome] as [string, Look] : [dark, plastic] as [string, Look]));
    if (car === cars.sparrow) { b.box([0.014, waist - sill - 0.3, 0.01], [-0.86, sill + 0.24, half + 0.001], seam); b.box([0.16, 0.03, 0.03], [-0.72, waist - 0.14, half + 0.012], dark, plastic); }
  }));
  b.mirrored(() => { b.box([0.05, 0.03, 0.12], [top.front - 0.12, waist + 0.06, half + 0.02], dark, plastic); b.block([0.08, 0.13, 0.17], [top.front - 0.12, waist + 0.05, half + 0.13], car === cars.badger ? dark : paint, car === cars.badger ? plastic : look, 0.03); });
  addMore(b, car);
  const low = sill + 0.13;
  addNumber(b, plate, [front + 0.075, low, 0], 1, 0.05);
  addNumber(b, plate, [back - (car === cars.badger ? 0.03 : 0.012), Math.min(rear - 0.2, low + 0.22), car === cars.badger ? 0.42 : 0], -1, 0.02);
  b.mirrored(() => b.lamp([back - 0.1, rear - 0.18, half - 0.2], 0.45, '#ff2a1a'));
  b.shine([front + 2.4, 0], [4, 3], '#ffe9bf', 0.5);
}

/** Round eyes, much chrome, a roof of another colour, and a suitcase for the next holiday. */
function addLadybird(b: Kit, { front, back, wide, sill, nose, rear, waist, top }: Car): void {
  const half = wide / 2;
  b.mirrored(() => {
    b.rod(0.15, 0.14, [front - 0.05, nose - 0.14, half - 0.24], 'x', bright, chrome, 18); b.rod(0.12, 0.04, [front + 0.03, nose - 0.14, half - 0.24], 'x', '#fffbe9', white, 16); b.lamp([front + 0.12, nose - 0.14, half - 0.24], 0.7, '#ffe9bf');
    b.rod(0.045, 0.05, [front - 0.02, sill + 0.14, half - 0.16], 'x', '#ff9620', amber, 10); b.rod(0.065, 0.05, [back - 0.01, rear - 0.2, half - 0.22], 'x', red, tail, 12);
    b.fine(() => b.box([2.1, 0.024, 0.014], [-0.1, waist - 0.24, half + 0.006], bright, chrome));
  });
  for (const [x, out] of [[front + 0.04, 1], [back - 0.04, -1]] as const) { b.block([0.07, 0.09, wide + 0.02], [x, sill + 0.01, 0], bright, chrome, 0.03); b.fine(() => b.mirrored(() => b.block([0.06, 0.16, 0.07], [x + out * 0.04, sill - 0.01, 0.42], bright, chrome, 0.02))); }
  b.fine(() => { b.box([0.02, 0.03, 0.5], [front - 0.005, nose - 0.26, 0], bright, chrome); });
  const y = waist + top.high + top.roof;
  b.mirrored(() => b.bar([-0.72, y + 0.05, 0.38], [0.06, y + 0.05, 0.38], 0.03, bright, chrome));
  for (const x of [-0.66, -0.33, 0]) b.box([0.04, 0.025, 0.86], [x, y + 0.05, 0], '#a3703f', { gloss: 0.15 });
  b.block([0.5, 0.17, 0.62], [-0.36, y + 0.075, 0.04], '#8a4b34', { gloss: 0.35 }, 0.03);
  b.fine(() => { for (const z of [-0.14, 0.22]) b.box([0.51, 0.18, 0.04], [-0.36, y + 0.072, z], '#d9b98a', { gloss: 0.3 }); });
}

/** Simple and friendly: large eyes, a smile, and nothing that one does not need. */
function addSparrow(b: Kit, { front, back, wide, sill, nose, rear, waist, top }: Car): void {
  const half = wide / 2;
  b.mirrored(() => {
    b.place([front - 0.1, nose - 0.16, half - 0.27], { y: -24 }, () => { b.block([0.12, 0.19, 0.4], [0.06, -0.06, 0], '#151a1f', { gloss: 0.7 }, 0.04); b.block([0.05, 0.13, 0.3], [0.11, -0.03, 0.02], '#f4f9fc', white, 0.03); b.fine(() => b.box([0.02, 0.03, 0.3], [0.13, -0.05, 0.02], '#ff9620', amber)); });
    b.lamp([front + 0.08, nose - 0.14, half - 0.26], 0.6, '#eef4ff');
    b.block([0.06, 0.36, 0.13], [back + 0.02, rear - 0.34, half - 0.1], red, tail, 0.03);
  });
  b.facing([[-0.44, 0.1], [0.44, 0.1], [0.34, -0.02], [-0.34, -0.02]], 0.05, [front + 0.01, sill + 0.24, 0], '#151a1f', plastic, 0.02);
  for (const [x, w] of [[front + 0.01, wide], [back - 0.01, wide]] as const) b.block([0.09, 0.16, w - 0.08], [x, sill - 0.01, 0], dark, plastic, 0.03);
  b.fine(() => { b.rod(0.05, 0.02, [front - 0.01, nose - 0.12, 0], 'x', bright, chrome, 14); b.block([0.16, 0.04, top.half * 1.3], [top.back + top.slope + 0.06, waist + top.high + 0.02, 0], dark, plastic, 0.015); b.box([0.02, 0.5, 0.012], [0.02, sill + 0.1, half + 0.002], blend(b.coat.main, '#0c1118', 0.6)); });
}

/** Square and honest: a rack, a spare wheel behind, and a shovel for the snow. */
function addBadger(b: Kit, { front, back, wide, sill, nose, rear, waist, top, radius, base: long }: Car): void {
  const half = wide / 2;
  b.mirrored(() => {
    b.rod(0.13, 0.08, [front - 0.0, nose - 0.24, half - 0.27], 'x', dark, plastic, 18); b.rod(0.105, 0.04, [front + 0.04, nose - 0.24, half - 0.27], 'x', '#fffbe9', white, 16); b.lamp([front + 0.13, nose - 0.24, half - 0.27], 0.65, '#ffe9bf');
    b.block([0.05, 0.07, 0.12], [front + 0.005, nose - 0.47, half - 0.25], '#ff9620', amber, 0.015); b.block([0.05, 0.22, 0.1], [back - 0.005, rear - 0.4, half - 0.09], red, tail, 0.02);
    // Wide arches over the wheels
    for (const x of [long / 2, -long / 2]) b.profile([...arc([x, radius], radius + 0.15, 8, 172, 8), ...arc([x, radius], radius + 0.055, 172, 8, 8)], 0.09, dark, plastic, 0, half + 0.01);
    b.box([long - radius * 2.6, 0.05, 0.14], [0, sill - 0.06, half - 0.01], dark, plastic);
  });
  for (let i = -3; i <= 3; i++) b.box([0.03, 0.22, 0.045], [front + 0.005, nose - 0.35, i * 0.095], '#20262c', plastic);
  for (const x of [front + 0.06, back - 0.05]) b.block([0.13, 0.15, wide + 0.02], [x, sill - 0.05, 0], iron, steel, 0.03);
  b.rod(radius * 0.94, 0.19, [back - 0.13, rear - 0.34, -0.2], 'x', '#1d2125', { gloss: 0.12 }, 20); b.rod(radius * 0.6, 0.02, [back - 0.23, rear - 0.34, -0.2], 'x', b.coat.second, { gloss: 0.5 }, 16);
  const y = waist + top.high + top.roof;
  b.mirrored(() => { b.bar([-1.36, y + 0.1, 0.52], [0.3, y + 0.1, 0.52], 0.035, iron, steel); for (const x of [-1.2, -0.5, 0.2]) b.box([0.035, 0.12, 0.035], [x, y - 0.02, 0.52], iron, steel); });
  for (const x of [-1.3, -0.95, -0.6, -0.25, 0.1]) b.box([0.05, 0.03, 1.08], [x, y + 0.09, 0], iron, steel);
  b.fine(() => { b.bar([-1.2, y + 0.14, -0.34], [-0.1, y + 0.14, -0.34], 0.035, '#a3703f', { gloss: 0.15 }); b.block([0.28, 0.03, 0.22], [0.04, y + 0.125, -0.34], '#c3ccd3', steel, 0.01); b.block([0.46, 0.2, 0.5], [-0.9, y + 0.12, 0.18], '#4f6b43', { gloss: 0.15 }, 0.06); });
}

/** All shapes of a small car. `isSmall` is for the map. */
export function buildCar(look: CarLook, isSmall = false): Kit {
  const b = new Kit(isSmall);
  const car = cars[look.model];
  const coat: Coat = { main: look.main, second: look.second, scheme: 'plain', rims: bright, area: [car.back, 0, car.front - car.back, 1.6] };
  b.coats[0] = coat;
  b.part('body', () => addCar(b, car, look));
  b.paintFaces();
  return b;
}
export const createCar = (look: CarLook): Model => new Model(buildCar(look), [{ model: 'bozena', dirt: look.dirt ?? 0 }]);
/** How much room it takes on the road, in metres. */
export const carSize = (model: CarModelId): { long: number; wide: number; high: number } => { const { front, back, wide, waist, top } = cars[model]; return { long: front - back + 0.2, wide, high: waist + top.high + top.roof }; };
