import { plateOf } from '../catalogue/vehicles';
import { onSprings, setArea } from './area';
import type { Job } from './cab';
import { addBoiler, addContainer, addDigger, addHeap, addPipes, addSteel, addTimber, isBulk } from './cargo';
import { addFlap, addTailLamp } from './chassis';
import { blend, type Kit, type Look, type Point, type Vec } from './kit';
import { amber, bright, chrome, dark, iron, orange, plastic, red, steel } from './looks';
import { addWheels, axleHeight } from './wheel';
import { addNumber } from './number';

/** Front and rear end of all trailers. They turn around the pin at the origin. */
const nose = 1.92;
const tail = -7.45;
const axles = [-3.85, -5.0, -6.15];
const sides = 16;

/** The two legs. They hang at `at` while a truck pulls the trailer, and stand on the ground when it is alone. */
function addLegs({ b, isAlone }: Job, [x, y, z]: Vec, top: number): void {
  const look = ['#5b646d', steel] as const;
  b.mirrored(() => {
    b.box([0.12, top - y - 0.05, 0.12], [x, y + 0.05, z], ...look);
    if (isAlone) b.box([0.08, y + 0.06, 0.08], [x, 0.04, z], '#c9d1d8', steel).box([0.34, 0.05, 0.3], [x, 0, z], ...look);
    else b.box([0.3, 0.05, 0.26], [x, y, z], ...look);
  });
}

interface Under {
  radius: number;
  /** Upper edge of the frame. */
  floor: number;
  colour?: [string, Look];
  /** Where the frame gets low behind the truck. */
  neck?: number;
  hasGuards?: boolean;
}

/** Frame, axles, wheels, legs, guards and lamps, which are nearly the same on all trailers. */
function addRunningGear(job: Job, { radius, floor, colour = [iron, steel], neck = 0.1, hasGuards = true }: Under): void {
  const { b, fitted, vehicle, damage } = job;
  const y = axleHeight(radius, b.isSmall ? 10 : sides);
  for (const z of [0.48, -0.48]) {
    b.box([neck - tail - 0.05, 0.24, 0.12], [(neck + tail) / 2, floor - 0.24, z], ...colour);
    b.box([nose - neck - 0.1, 0.1, 0.12], [(nose + neck) / 2, floor - 0.1, z], ...colour);
  }
  b.box([1.6, 0.04, 1.2], [0.6, floor - 0.13, 0], iron, steel).rod(0.05, 0.14, [0, floor - 0.17, 0], 'y', '#9aa5ae', steel, 8);
  b.box([0.1, 0.12, 1.5], [-0.72, floor - 0.27, 0], '#5b646d', steel);
  addLegs(job, [-0.72, 0.31, 0.72], floor - 0.2);
  for (const x of axles) {
    b.part('brakes', () => b.rod(0.1, 1.9, [x, y, 0], 'z', '#30363d', steel, 8));
    b.mirrored(() => b.box([0.2, floor - 0.2 - y, 0.1], [x, y, 0.48], '#4a535c', steel));
    addWheels(b, { x, outer: 1.22, radius, width: 0.38, hub: 'out', style: fitted.wheels!, tyres: 'tyres', sides });
  }
  for (const x of [-1.2, -2.9]) b.box([0.06, 0.08, 2.36], [x, floor - 0.14, 0], iron, steel);
  b.mirrored(() => b.box([nose - tail - 0.3, 0.07, 0.04], [(nose + tail) / 2, floor - 0.065, 1.19], iron, steel)); // it carries the side lamps
  const end = axles.at(-1)! - radius - 0.1;
  b.mirrored(() => {
    addFlap(b, [end, 0.22, 1.0], fitted.mudguards === 'flaps-sign' ? (vehicle.sign || 'TD') : null, floor - 0.2);
    addTailLamp(b, [tail + 0.04, floor - 0.42, 0.88], damage > 1);
  });
  b.box([0.1, 0.12, 2.3], [tail + 0.1, 0.46, 0], '#c7ced4', steel);
  b.box([0.06, 0.1, 2.2], [tail + 0.12, floor - 0.38, 0], iron, steel);
  for (const z of [0.5, -0.5]) b.box([0.08, floor - 0.78, 0.1], [tail + 0.1, 0.55, z], iron, steel);
  // The plate hangs from the bar with the lamps.
  b.mirrored(() => b.box([0.012, 0.16, 0.04], [tail + 0.084, floor - 0.52, 0.16], iron, steel));
  addNumber(b, plateOf(vehicle), [tail + 0.074, floor - 0.52, 0], -1);
  b.shine([tail - 1.1, 0], [3, 3.4], '#ff3a22', 0.3);
  if (fitted.skirts === 'skirts-trailer') {
    const [paint, look] = b.paint(0.06);
    b.mirrored(() => {
      b.profile([[-0.95, 0.42], [-0.62, floor], [axles[0]! + radius + 0.14, floor], [axles[0]! + radius + 0.14, 0.36], [-0.95, 0.36]], 0.05, paint, look, 0.012, 1.2);
      b.box([-axles[0]! - radius - 1.14, 0.07, 0.06], [(axles[0]! + radius - 0.8) / 2, 0.325, 1.2], dark, plastic);
    });
  } else if (hasGuards) {
    b.mirrored(() => {
      for (const at of [0.52, 0.82]) b.box([2.05, 0.09, 0.03], [-2.05, at, 1.18], '#c7ced4', { gloss: 0.5, metal: 0.4 });
      for (const x of [-1.2, -2.9]) b.box([0.07, floor - 0.6, 0.05], [x, 0.5, 1.145], '#8d979f', steel);
    });
  }
  const side = vehicle.model === 'flatbed' ? 1.264 : 1.222;
  if (fitted.sidelamps === 'lamps-marker') {
    b.mirrored(() => {
      for (let i = 0; i < 8; i++) {
        const x = nose - 0.4 - i * 1.2;
        b.box([0.12, 0.05, 0.03], [x, floor - 0.055, side + 0.005], orange, { ...amber, glowPower: 1 });
        b.lamp([x, floor - 0.02, side + 0.08], 0.34, '#ff8a14');
      }
    });
  } else b.fine(() => b.mirrored(() => { for (const x of [1.2, -1.8, -6.9]) b.box([0.1, 0.045, 0.02], [x, floor - 0.053, side], orange, amber); }));
  b.anchor('tyres', [axles[1]!, y + radius * 0.85, 1.2]).anchor('brakes', [axles[0]!, y, 1.25]);
  b.hidden(() => b.part('brakes', () => b.mirrored(() => {
    for (const x of axles) {
      b.turned([[radius * 0.62, 0], [radius * 0.62, 0.04], [0.12, 0.05], [0, 0.05]], [x, y, 1.12], '#c6ced5', { gloss: 0.7, metal: 0.7, rust: 1 }, 18);
      b.block([0.14, 0.2, 0.1], [x - radius * 0.48, y - 0.1, 1.12], '#c9402f', { gloss: 0.6 }, 0.03);
    }
  })));
}

interface Walls { nose: number; tail: number; floor: number; roof: number; half: number }

/** A box with hard walls, in the paint of the vehicle. */
export function addBoxBody(b: Kit, { nose, tail, floor, roof, half, isSmooth = false }: Walls & { isSmooth?: boolean }): void {
  const [paint, look] = b.paint(0, { gloss: 0.55, rust: 0.5 });
  const long = nose - tail;
  const middle = (nose + tail) / 2;
  const rail: [string, Look] = ['#cfd6dc', { gloss: 0.55, metal: 0.35, rust: 0.3 }];
  // Long walls are divided, so that light and simple paint schemes have something to work with.
  const parts = b.isSmall ? 8 : 1;
  const quads = Array.from({ length: parts }, (_, i): [Vec, Vec, Vec, Vec][] => {
    const [x0, x1] = [tail + (long * i) / parts, tail + (long * (i + 1)) / parts];
    const rows = b.isSmall ? [floor, floor + (roof - floor) * 0.34, floor + (roof - floor) * 0.67, roof] : [floor, roof];
    return rows.slice(1).map((y1, k) => [[x0, rows[k]!, half], [x1, rows[k]!, half], [x1, y1, half], [x0, y1, half]]);
  }).flat();
  b.mirrored(() => b.faces(quads, paint, look));
  b.faces([[[nose, floor, half], [nose, floor, -half], [nose, roof, -half], [nose, roof, half]], [[tail, roof, half], [nose, roof, half], [nose, roof, -half], [tail, roof, -half]]], paint, look);
  b.faces([[[tail, floor, -half], [nose, floor, -half], [nose, floor, half], [tail, floor, half]]], dark, plastic);
  b.mirrored(() => {
    b.box([long + 0.04, 0.1, 0.05], [middle, floor - 0.02, half], ...rail);
    b.box([long + 0.04, 0.09, 0.05], [middle, roof - 0.07, half], ...rail);
    b.box([0.09, roof - floor - 0.01, 0.09], [nose - 0.03, floor + 0.005, half - 0.03], ...rail);
    b.fine(() => { if (!isSmooth) for (let x = tail + 0.6; x < nose - 0.3; x += 0.62) b.box([0.05, roof - floor - 0.16, 0.022], [x, floor + 0.08, half + 0.006], paint, look); });
  });
}

/** Two doors behind, with their bars. */
export function addDoors(b: Kit, { tail, floor, roof, half }: Omit<Walls, 'nose'>, colour = '#e2e7ea'): void {
  const x = tail - 0.02;
  const high = roof - floor;
  b.box([0.08, high + 0.035, half * 2 + 0.034], [tail + 0.03, floor - 0.026, 0], '#aeb7be', { gloss: 0.5, metal: 0.3, rust: 0.4 });
  b.mirrored(() => {
    b.box([0.05, high - 0.14, half - 0.08], [x, floor + 0.05, half / 2 - 0.02], colour, { gloss: 0.5, rust: 0.4 });
    b.fine(() => {
      for (const z of [0.2, half * 0.74]) {
        b.rod(0.022, high - 0.12, [x - 0.05, floor + high / 2, z], 'y', '#7f8a93', steel, 6);
        b.box([0.03, 0.03, 0.26], [x - 0.07, floor + 0.55, z + 0.1], '#7f8a93', steel);
      }
      for (const part of [0.14, 0.5, 0.86]) b.box([0.05, 0.09, 0.12], [x - 0.01, floor + high * part, half - 0.05], '#7f8a93', steel);
    });
  });
}

/** Curtains in shallow folds, with straps below. */
function addCurtains(b: Kit, { nose, tail, floor, roof, half }: Walls): void {
  const [paint, look] = b.paint(0, { gloss: 0.35, rust: 0 });
  const [low, high] = [floor + 0.12, roof - 0.1];
  const folds = b.isSmall ? 6 : 38;
  const step = (nose - tail - 0.2) / folds;
  const at = (i: number): Point => [tail + 0.1 + i * step, half + (b.isSmall ? 0 : i % 2 ? 0.018 : -0.008)];
  const rows = b.isSmall ? [low, low + (high - low) * 0.34, low + (high - low) * 0.67, high] : [low, high];
  b.mirrored(() => {
    b.faces(Array.from({ length: folds }, (_, i) => rows.slice(1).map((y1, k): [Vec, Vec, Vec, Vec] => {
      const [[x0, z0], [x1, z1], y0] = [at(i), at(i + 1), rows[k]!];
      return [[x0, y0, z0], [x1, y0, z1], [x1, y1, z1], [x0, y1, z0]];
    })).flat(), paint, look);
    b.fine(() => {
      for (let x = tail + 0.5; x < nose - 0.2; x += 0.74) {
        b.box([0.05, 0.3, 0.012], [x, floor + 0.0, half + 0.026], '#39424c', plastic);
      }
    });
  });
}

const walls: Walls = { nose, tail, floor: 1.22, roof: 3.88, half: 1.25 };

/** Where the hoses and the cable of a truck go in. One sees them only when the trailer is alone. */
function addPlugs(b: Kit, x = nose): void {
  b.fine(() => {
    b.box([0.03, 0.16, 0.7], [x + 0.01, 1.36, 0], '#30373e', plastic);
    for (const [z, colour] of [[-0.24, '#c9402f'], [0, '#1b2127'], [0.24, '#f2c230']] as const) b.box([0.05, 0.08, 0.1], [x + 0.03, 1.4, z], colour, plastic);
  });
}

/** The name of the company in large letters, and a sticker at the back. */
function addSigns({ b, vehicle, fitted }: Job, { half, floor, roof }: Walls, out = 0.03): void {
  const middle = (floor + roof) / 2 + 0.06;
  if (vehicle.sign) {
    const isDark = fitted.scheme === 'scheme-roof' || fitted.scheme === 'scheme-wave';
    b.mirrored(() => b.picture({ kind: 'text', text: vehicle.sign!, style: 'bare', colours: ['', isDark ? blend(b.coat.main, '#0c1118', 0.55) : b.coat.second] }, [4.4, 0.86], [-1.0, middle, half + out], [1, 0, 0], [0, 1, 0]));
  }
  const id = fitted['sticker-back'];
  if (id) b.mirrored(() => b.picture({ kind: 'sticker', id }, [1.05, 1.05], [tail + 1.05, middle, half + out + 0.004], [1, 0, 0], [0, 1, 0]));
  if (fitted['sticker-door']) b.picture({ kind: 'sticker', id: fitted['sticker-door'] }, [0.7, 0.7], [tail - 0.055, middle + 0.2, -0.66], [0, 0, 1], [0, 1, 0]);
}

function addCurtainsider(job: Job): void {
  const { b } = job;
  const { floor, roof, half } = walls;
  const long = nose - tail;
  const middle = (nose + tail) / 2;
  const rail: [string, Look] = ['#dfe4e8', { gloss: 0.5, rust: 0.3 }];
  addRunningGear(job, { radius: 0.5, floor: 1.2 });
  b.block([long - 0.02, 0.2, half * 2 - 0.02], [middle, floor - 0.04, 0], blend(b.coat.main, '#0c1118', 0.45), { gloss: 0.5, rust: 0.7 }, 0.03);
  b.block([long + 0.04, 0.16, half * 2 + 0.06], [middle, roof - 0.12, 0], ...rail, 0.05);
  b.block([0.12, roof - floor - 0.1, half * 2], [nose - 0.06, floor + 0.1, 0], ...rail, 0.03);
  addPlugs(b);
  addCurtains(b, walls);
  addDoors(b, walls);
  setArea(b, [tail, nose], [floor + 0.6, roof - 0.75]);
  addSigns(job, walls);
}

function addBoxTrailer(job: Job): void {
  addRunningGear(job, { radius: 0.5, floor: 1.2 });
  addBoxBody(job.b, walls);
  addPlugs(job.b);
  addDoors(job.b, walls);
  setArea(job.b, [tail, nose], [walls.floor + 0.62, walls.roof - 0.75]);
  addSigns(job, walls, 0.02);
}

function addReefer(job: Job): void {
  const { b } = job;
  const body = { ...walls, nose: nose - 0.06 };
  addRunningGear(job, { radius: 0.5, floor: 1.2 });
  addBoxBody(b, { ...body, isSmooth: true });
  addPlugs(b, body.nose);
  addDoors(b, body, '#eef2f4');
  // The cooling unit in front
  const x = body.nose + 0.1;
  b.block([0.24, 1.42, 1.62], [x, 2.3, 0], '#dce3e8', { gloss: 0.6, rust: 0.3 }, 0.05);
  b.box([0.02, 0.5, 1.36], [x + 0.121, 2.42, 0], '#1b2127', plastic);
  b.fine(() => {
    for (let i = 0; i < 5; i++) b.box([0.02, 0.03, 1.34], [x + 0.13, 2.47 + i * 0.095, 0], '#7e8992', plastic);
    for (const z of [-0.38, 0.38]) {
      b.place([x + 0.12, 3.33, z], { y: 90 }, () => {
        b.turned([[0.27, 0], [0.24, 0.025], [0.22, 0.01]], [0, 0, 0], '#8b959e', steel, 14);
        b.turned([[0.22, 0.008], [0, 0.008]], [0, 0, 0], '#171c21', plastic, 14);
        for (let i = 0; i < 4; i++) b.place([0, 0, 0.012], { z: i * 45 }, () => b.box([0.4, 0.03, 0.006], [0, -0.015, 0], '#5a646d', plastic));
      });
    }
    b.box([0.02, 0.05, 0.3], [x + 0.125, 3.04, 0], '#4fd38a', { gloss: 0.8, glow: '#4fe39a', glowPower: 0.5 });
  });
  b.block([0.9, 0.46, 0.5], [-1.4, 0.62, 0.85], '#cfd6dc', { gloss: 0.6, metal: 0.4 }, 0.1); // tank of the unit
  setArea(b, [tail, nose], [walls.floor + 0.62, walls.roof - 0.75]);
  addSigns(job, walls, 0.02);
}

function addTipper(job: Job): void {
  const { b, vehicle } = job;
  const [paint, look] = b.paint(0, { gloss: 0.55, rust: 1 });
  addRunningGear(job, { radius: 0.5, floor: 1.2 });
  const [front, back] = [1.75, tail + 0.12];
  const [low, high, half] = [1.24, 2.95, 1.22];
  // An open trough, seen from behind: its outer side, and back along the inner one
  const outer: Point[] = [[half, high], [half, low + 0.5], [half - 0.12, low + 0.2], [half - 0.42, low], [0.42 - half, low], [0.12 - half, low + 0.2], [-half, low + 0.5], [-half, high]];
  const inner = outer.map(([z, y]): Point => [z * 0.955, y === high ? high : low + 0.06 + (y - low) * 0.96]).toReversed();
  b.facing([...outer.toReversed(), ...inner.toReversed()], front - back, [front, 0, 0], paint, look);
  b.facing(outer, 0.1, [front + 0.02, 0, 0], paint, look);
  b.place([back, high, 0], { z: -4 }, () => {
    b.facing(outer.map(([z, y]): Point => [z * 1.02, y - high]), 0.09, [0, 0, 0], paint, look);
    const id = job.fitted['sticker-door'];
    if (id) b.picture({ kind: 'sticker', id }, [0.7, 0.7], [-0.1, -0.75, 0], [0, 0, 1], [0, 1, 0]);
  });
  const [darker, darkLook] = b.paint(0.14, { gloss: 0.5, rust: 1 });
  b.mirrored(() => {
    b.block([front - back + 0.06, 0.13, 0.13], [(front + back) / 2, high - 0.08, half + 0.0], darker, darkLook, 0.03);
    b.fine(() => { for (let i = 0; i < 8; i++) b.box([0.1, high - low - 0.5, 0.07], [front - 0.5 - i * 1.13, low + 0.46, half + 0.02], darker, darkLook); });
    b.rod(0.045, 0.3, [back - 0.02, high + 0.03, half - 0.1], 'z', '#8d979f', steel, 8);
  });
  b.block([1.3, 0.16, 1.5], [-0.7, 1.12, 0], iron, steel, 0.03);
  b.rod(0.13, 1.5, [front + 0.08, 2.0, 0], 'y', '#aeb7be', steel, 10).rod(0.09, 0.5, [front + 0.08, 2.9, 0], 'y', bright, chrome, 10);
  const cargo = vehicle.cargo;
  if (isBulk(cargo)) addHeap(b, { from: back + 0.1, to: front - 0.12, half: half - 0.08, y: high - 0.42, high: 0.55 }, cargo);
  else b.faces([[[back, low + 0.3, half - 0.15], [front, low + 0.3, half - 0.15], [front, low + 0.3, 0.15 - half], [back, low + 0.3, 0.15 - half]]], '#6d747a', { gloss: 0.3, rust: 1 });
  setArea(b, [back, front], [low + 0.55, high - 0.45]);
  const sign = { ...walls, half: half + 0.06, floor: low, roof: high };
  addSigns({ ...job, fitted: { ...job.fitted, 'sticker-door': undefined } }, sign, 0.0);
}

function addTanker(job: Job): void {
  const { b } = job;
  const [paint, look] = b.paint(0, { gloss: 0.85, metal: 0.25, rust: 0.4 });
  addRunningGear(job, { radius: 0.5, floor: 1.2 });
  const [front, back] = [1.86, tail + 0.05];
  const [y, wide, high] = [2.42, 1.22, 1.16];
  const long = front - back;
  b.place([back, y, 0], { y: 90 }, () => b.scaled([wide, high, 1], () => {
    const parts = b.isSmall ? 4 : 1;
    const middle = Array.from({ length: parts + 1 }, (_, i): Point => [1, 0.24 + ((long - 0.48) * i) / parts]);
    b.turned([[0, 0], [0.72, 0.03], [0.93, 0.12], ...middle, [0.93, long - 0.12], [0.72, long - 0.03], [0, long]], [0, 0, 0], paint, look, 22);
    b.fine(() => {
      for (const x of [0.3, long / 3, (long * 2) / 3, long - 0.3]) b.turned([[1.0, x - 0.045], [1.016, x - 0.04], [1.016, x + 0.04], [1.0, x + 0.045]], [0, 0, 0], '#aab4bd', { gloss: 0.7, metal: 0.5 }, 22);
    });
  }));
  const top = y + high;
  b.box([long - 1.3, 0.05, 0.62], [(front + back) / 2, top - 0.0, 0], '#7f8a93', steel);
  b.fine(() => {
    b.mirrored(() => {
      b.pipe([[front - 0.8, top, 0.32], [front - 0.8, top + 0.32, 0.32], [back + 0.75, top + 0.32, 0.32], [back + 0.75, top, 0.32]], 0.02, '#c9d1d8', chrome, 5);
      b.pipe([[back - 0.03, 0.95, 0.2], [back - 0.05, y + 0.6, 0.2], [back + 0.5, top + 0.02, 0.2]], 0.022, '#c9d1d8', chrome, 5);
    });
    for (let i = 0; i < 8; i++) b.box([0.03, 0.03, 0.4], [back - 0.05, 1.05 + i * 0.27, 0], '#c9d1d8', chrome);
  });
  for (const x of [0.6, -2.8, -6.0]) b.rod(0.24, 0.14, [x, top + 0.1, 0], 'y', '#aab4bd', steel, 12, 0.21);
  b.mirrored(() => {
    b.box([long - 0.5, 0.07, 0.09], [(front + back) / 2, y - 0.92, 0.92], '#7f8a93', steel);
    for (const x of [1.1, -1.4, -4.4, -6.6]) b.box([0.16, 0.5, 0.24], [x, 1.18, 0.66], iron, steel);
  });
  b.block([0.9, 0.5, 0.5], [-1.6, 0.58, 0.88], '#c9d1d8', { gloss: 0.6, metal: 0.4, rust: 0.4 }, 0.05);
  b.box([0.03, 0.26, 0.36], [tail - 0.02, 0.98, -0.62], orange, { gloss: 0.5 });
  setArea(b, [back, front], [y - 0.42, y + 0.44]);
  // Signs would sink into the round side, so they lie on flat plates.
  if (job.vehicle.sign) {
    b.mirrored(() => {
      b.box([3.2, 0.62, 0.03], [-1.7, y - 0.31, wide - 0.005], b.coat.second, { gloss: 0.6 });
      b.picture({ kind: 'text', text: job.vehicle.sign!, style: 'bare', colours: ['', b.coat.main] }, [3.0, 0.54], [-1.7, y, wide + 0.02], [1, 0, 0], [0, 1, 0]);
    });
  }
  const behind = job.fitted['sticker-door'];
  if (behind) b.picture({ kind: 'sticker', id: behind }, [0.5, 0.5], [back - 0.005, y + 0.1, -0.5], [0, 0, 1], [0, 1, 0]);
  const id = job.fitted['sticker-back'];
  if (id) b.mirrored(() => b.picture({ kind: 'sticker', id }, [0.62, 0.62], [tail + 1.15, y, wide + 0.012], [1, 0, 0], [0, 1, 0]));
}

function addContainerChassis(job: Job): void {
  const { b, vehicle } = job;
  addRunningGear(job, { radius: 0.5, floor: 1.16, colour: b.paint(0.12, { gloss: 0.5, rust: 1 }), neck: -0.5 });
  const [paint, look] = b.paint(0.12, { gloss: 0.5, rust: 1 });
  for (const x of [nose - 0.14, -0.5, -3.2, -5.6, tail + 0.14]) {
    b.block([0.2, 0.16, 2.44], [x, 1.02, 0], paint, look, 0.02);
    b.fine(() => b.mirrored(() => b.box([0.12, 0.08, 0.12], [x, 1.17, 1.13], '#c9d1d8', steel)));
  }
  setArea(b, [tail, nose], [1.0, 1.2]);
  if (vehicle.cargo === 'container') {
    addContainer(b, { nose: nose - 0.04, tail: tail + 0.04, floor: 1.2, roof: 3.8, half: 1.22 });
    setArea(b, [tail, nose], [1.85, 3.1]);
    addSigns(job, { ...walls, half: 1.22, floor: 1.2, roof: 3.8 }, 0.035);
  }
  addDoorSticker(job, vehicle.cargo === 'container');
}

/** On a trailer without doors the stickers go on the frame behind. */
function addDoorSticker({ b, fitted }: Job, hasDoors: boolean, x = tail - 0.012, y = 0.94): void {
  if (hasDoors) return;
  const id = fitted['sticker-door'] ?? fitted['sticker-back'];
  if (!id) return;
  b.box([0.03, 0.42, 0.42], [x + 0.03, y - 0.21, 0], '#c9d1d8', { gloss: 0.5 });
  b.picture({ kind: 'sticker', id }, [0.38, 0.38], [x + 0.01, y, 0], [0, 0, 1], [0, 1, 0]);
}

const planks = ['#9a7245', '#a67d4e', '#8f683d'];

function addFlatbed(job: Job): void {
  const { b, vehicle, fitted } = job;
  const [paint, look] = b.paint(0, { gloss: 0.6, rust: 0.8 });
  addRunningGear(job, { radius: 0.5, floor: 1.16 });
  const long = nose - tail;
  const middle = (nose + tail) / 2;
  const floor = 1.28;
  b.mirrored(() => b.block([long, 0.18, 0.09], [middle, floor - 0.17, 1.22], paint, look, 0.02));
  b.block([0.1, 0.18, 2.5], [tail + 0.04, floor - 0.17, 0], paint, look, 0.02).box([long - 0.1, 0.06, 2.36], [middle, floor - 0.1, 0], iron, steel);
  const count = b.isSmall ? 1 : 9;
  for (let i = 0; i < count; i++) b.box([long - 0.12, 0.05, 2.34 / count - 0.012], [middle, floor - 0.04, ((i + 0.5) / count - 0.5) * 2.34], planks[(i * 2) % 3]!, { gloss: 0.1 });
  b.block([0.1, 1.15, 2.46], [nose - 0.05, floor - 0.02, 0], paint, look, 0.02);
  b.fine(() => { for (const z of [-0.8, 0, 0.8]) b.box([0.05, 1.1, 0.09], [nose - 0.11, floor, z], '#c9d1d8', steel); });
  const isTimber = vehicle.cargo === 'timber' || vehicle.cargo === 'pipes';
  b.mirrored(() => { for (const x of [1.2, -0.4, -2.6, -4.2, -6.6]) b.box([0.09, isTimber ? 1.5 : 0.24, 0.07], [x, floor - 0.106, 1.2], '#aeb7be', steel); });
  setArea(b, [tail, nose], [1.12, 1.24]);
  if (fitted.scheme === 'scheme-roof') setArea(b, [tail, nose], [1.12, 1.62]);
  if (vehicle.cargo === 'steel') addSteel(b, floor + 0.01);
  if (vehicle.cargo === 'timber') addTimber(b, floor + 0.01);
  if (vehicle.cargo === 'pipes') addPipes(b, floor + 0.01);
  addDoorSticker(job, false);
}

function addLowLoader(job: Job): void {
  const { b, fitted, vehicle, damage } = job;
  const [paint, look] = b.paint(0, { gloss: 0.6, rust: 0.8 });
  const radius = 0.42;
  const y = axleHeight(radius, b.isSmall ? 10 : sides);
  const rear = [-5.0, -5.95, -6.9];
  const [deck, high] = [0.62, 1.0];
  const side: Point[] = [
    [nose, 1.2], [nose, 1.42], [-0.5, 1.42], [-0.98, deck], [-4.2, deck], [-4.5, high], [tail, high], [tail, high - 0.2], [-4.42, high - 0.22], [-4.2, deck - 0.24], [-1.16, deck - 0.24], [-0.72, 1.2],
  ];
  b.mirrored(() => b.profile(side, 0.16, paint, look, 0.025, 1.08));
  for (const [from, to, at] of [[-4.15, -1.05, deck], [tail + 0.05, -4.5, high]] as const) {
    const count = b.isSmall ? 1 : 6;
    for (let i = 0; i < count; i++) b.box([to - from, 0.05, 2.0 / count - 0.015], [(from + to) / 2, at - 0.05, ((i + 0.5) / count - 0.5) * 2.0], planks[(i * 2) % 3]!, { gloss: 0.1 });
    b.box([to - from, 0.08, 2.0], [(from + to) / 2, at - 0.14, 0], iron, steel);
  }
  b.box([nose + 0.55, 0.06, 2.0], [(nose - 0.55) / 2, 1.35, 0], '#59626b', steel);
  b.box([1.6, 0.14, 1.2], [0.7, 1.2, 0], iron, steel).rod(0.05, 0.14, [0, 1.14, 0], 'y', '#9aa5ae', steel, 8);
  for (const x of rear) {
    b.part('brakes', () => b.rod(0.09, 1.9, [x, y, 0], 'z', '#30363d', steel, 8));
    b.mirrored(() => b.box([0.2, high - 0.12 - y, 0.1], [x, y, 0.48], '#4a535c', steel));
    addWheels(b, { x, outer: 1.22, radius, width: 0.34, hub: 'out', style: fitted.wheels!, tyres: 'tyres', sides });
  }
  b.mirrored(() => {
    b.profile([[-7.38, 1.04], [-4.5, 1.04], [-4.42, 0.96], [-4.42, 0.92], [-7.38, 0.92]], 0.34, dark, plastic, 0, 1.08);
    addFlap(b, [-7.4, 0.2, 1.05], fitted.mudguards === 'flaps-sign' ? (vehicle.sign || 'TD') : null, 0.86);
    addTailLamp(b, [tail + 0.02, high - 0.24, 0.5], damage > 1);
    // Ramps, which stand up during the trip
    b.place([tail - 0.04, high - 0.04, 0.62], { z: 8 }, () => {
      b.box([0.08, 1.35, 0.07], [0, 0, 0.27], paint, look).box([0.08, 1.35, 0.07], [0, 0, -0.27], paint, look);
      b.fine(() => { for (let i = 0; i < 7; i++) b.box([0.05, 0.05, 0.5], [0, 0.08 + i * 0.19, 0], '#8d979f', steel); });
    });
    // Striped boards for wide loads
    b.fine(() => {
      for (const x of [nose + 0.02, tail - 0.1]) for (let i = 0; i < 4; i++) b.box([0.02, 0.09, 0.3], [x, 1.02 + i * 0.09 + (x > 0 ? 0.22 : 0), 1.08], i % 2 ? '#f4f6f7' : red, { gloss: 0.5 });
    });
  });
  // The plate is on a bar between the ramps.
  b.box([0.03, 0.05, 0.7], [tail - 0.03, high + 0.05, 0], iron, steel);
  addNumber(b, plateOf(vehicle), [tail - 0.047, high + 0.075, 0], -1, 0.006);
  if (fitted.sidelamps === 'lamps-marker') {
    b.mirrored(() => {
      for (let i = 0; i < 4; i++) {
        b.box([0.12, 0.05, 0.03], [-1.4 - i * 0.85, deck - 0.14, 1.165], orange, { ...amber, glowPower: 1 });
        b.lamp([-1.4 - i * 0.85, deck - 0.1, 1.22], 0.34, '#ff8a14');
      }
    });
  }
  addLegs(job, [-0.42, 0.37, 0.6], 1.36);
  setArea(b, [tail, nose], [0.72, 1.22]);
  if (vehicle.cargo === 'digger') addDigger(b, [-2.55, deck, 0]);
  if (vehicle.cargo === 'boiler') addBoiler(b, [-2.6, deck, 0]);
  addDoorSticker(job, false, tail, 0.72);
  b.shine([tail - 1.1, 0], [3, 3.4], '#ff3a22', 0.3);
  b.anchor('tyres', [rear[1]!, y + radius * 0.85, 1.2]).anchor('brakes', [rear[0]!, y, 1.25]);
  b.hidden(() => b.part('brakes', () => b.mirrored(() => {
    for (const x of rear) {
      b.turned([[radius * 0.62, 0], [radius * 0.62, 0.04], [0.12, 0.05], [0, 0.05]], [x, y, 1.12], '#c6ced5', { gloss: 0.7, metal: 0.7, rust: 1 }, 18);
      b.block([0.12, 0.18, 0.1], [x - radius * 0.48, y - 0.09, 1.12], '#c9402f', { gloss: 0.6 }, 0.03);
    }
  })));
}

const builders: Partial<Record<Job['vehicle']['model'], (job: Job) => void>> = {
  curtain: addCurtainsider, box: addBoxTrailer, reefer: addReefer, tipper: addTipper, tanker: addTanker, container: addContainerChassis, flatbed: addFlatbed, lowloader: addLowLoader,
};

/** A trailer. The origin is below its pin, so that it fits behind any truck. */
export function addTrailer(job: Job): void {
  const { b, vehicle } = job;
  onSprings(job, () => builders[vehicle.model]!(job));
  b.anchor('body', [-1.6, vehicle.model === 'lowloader' ? 0.6 : vehicle.model === 'flatbed' || vehicle.model === 'container' ? 1.2 : 2.0, 1.27]);
}

