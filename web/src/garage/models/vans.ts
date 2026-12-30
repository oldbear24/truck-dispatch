import { plateOf } from '../catalogue/vehicles';
import { addDoor, addFloorOfCab, addIndicator, addInside, addLower, addWipers, type Cab, type Job, onBumper } from './cab';
import { addExtras } from './extras';
import { arc, blend, type Kit, type Look, type Point } from './kit';
import { bright, chrome, dark, iron, plastic, red, steel, tail, white } from './looks';
import { type Column, Shell, type Skin } from './shell';
import { onSprings, setArea } from './area';
import { addUnder } from './under';
import { addWheels, axleHeight } from './wheel';
import { addNumber } from './number';

interface Van {
  cab: Cab;
  /** Distance between the axles, and the size of the wheels and their arches. */
  base: number;
  radius: number;
  arch: number;
  /** Front end, rear end and half of the width of the lower part, and its lower and upper edge. */
  front: number;
  back: number;
  half: number;
  sill: number;
  top: number;
  round: Point;
  bumper: { out: number; low: number; high: number };
  skin: (job: Job) => (row: number, column: Column) => Skin;
  frontCuts: number[];
  addFace: (job: Job, van: Van) => void;
}

const glassRow = (b: Kit, column: Column, isSplit: boolean): Skin | undefined => {
  if (column.startsWith('front')) return { frame: [0.04, isSplit ? 0.025 : 0, 0.04, 0] };
  if (b.isSmall && column === 'corner0') return { frame: [0.04, 0, 0.04, 0.1] };
  if (column.startsWith('corner') && column !== 'corner0') return { frame: [0.04, 0, 0.04, column === 'corner1' ? 0.03 : 0] };
};

const fleaRound: Point = [0.36, 0.42];
const flea: Van = {
  base: 2.65, radius: 0.37, arch: 0.45, front: 0.85, back: -3.55, half: 0.91, sill: 0.36, top: 1.0, round: fleaRound, bumper: { out: 0.13, low: 0.3, high: 0.45 },
  cab: {
    shell: new Shell([
      { y: 1.0, front: 0.86, back: -3.56, half: 0.91, round: fleaRound, cuts: [-2.6, -1.3, -0.72, 0.16] },
      { y: 1.12, front: 0.82, back: -3.56, half: 0.905, round: fleaRound, cuts: [-2.6, -1.3, -0.72, 0.14] },
      { y: 1.24, front: 0.68, back: -3.54, half: 0.89, round: [0.34, 0.4], cuts: [-2.6, -1.3, -0.72, 0.14] },
      { y: 1.8, front: 0.3, back: -3.44, half: 0.79, round: [0.34, 0.4], cuts: [-2.6, -1.3, -0.72, -0.12] },
      { y: 1.95, front: 0.08, back: -3.32, half: 0.7, round: [0.4, 0.4], cuts: [-2.6, -1.3, -0.72, -0.4] },
      { y: 2.03, front: -0.24, back: -3.1, half: 0.52, round: [0.3, 0.3], cuts: [-2.6, -1.3, -0.72, -0.6] },
    ]),
    windscreen: { low: 1.24, high: 1.8, half: 0.74 }, window: { back: -0.72, front: 0.14, low: 1.24, high: 1.8 }, door: { back: -0.8, low: 0.46 },
    roof: { y: 2.02, front: -0.16, back: -3.1, half: 0.62 }, bumper: { x: 0.98, low: 0.28, high: 0.46, half: 0.94 }, plate: { y: 1.055, width: 0.52 }, floor: 1.02, sill: 0.36, waist: [0.82, 1.17],
  },
  frontCuts: [0],
  skin: ({ b }) => (row, column) => {
    if (row === 2) {
      if (column === 'side1' || column === 'side3') return { frame: [0.05, 0.05, 0.05, 0.05] };
      const pane = glassRow(b, column, true);
      if (pane) return pane;
    }
    return b.paint();
  },
  addFace: addFleaFace,
};

const largoRound: Point = [0.42, 0.4];
const largo: Van = {
  base: 3.35, radius: 0.39, arch: 0.47, front: 0.93, back: -4.35, half: 1.02, sill: 0.34, top: 1.0, round: largoRound, bumper: { out: 0.1, low: 0.26, high: 0.56 },
  cab: {
    shell: new Shell([
      { y: 1.0, front: 0.94, back: -4.36, half: 1.02, round: largoRound, cuts: [-0.98, -0.9, 0.16] },
      { y: 1.14, front: 0.86, back: -4.36, half: 1.015, round: largoRound, cuts: [-0.98, -0.9, 0.16] },
      { y: 1.36, front: 0.5, back: -4.35, half: 1.0, round: [0.3, 0.34], cuts: [-0.98, -0.9, 0.12] },
      { y: 2.1, front: -0.08, back: -4.32, half: 0.92, round: [0.3, 0.34], cuts: [-0.98, -0.9, -0.42] },
      { y: 2.42, front: -0.5, back: -4.28, half: 0.88, round: [0.36, 0.36], cuts: [-0.98, -0.9, -0.88] },
      { y: 2.6, front: -1.0, back: -4.2, half: 0.8, round: [0.3, 0.3], cuts: [-1.7, -1.6, -1.4] },
      { y: 2.65, front: -1.3, back: -4.1, half: 0.68, round: [0.3, 0.3], cuts: [-1.9, -1.8, -1.7] },
    ]),
    windscreen: { low: 1.36, high: 2.1, half: 0.84 }, window: { back: -0.9, front: 0.12, low: 1.36, high: 2.1 }, door: { back: -0.96, low: 0.44 },
    roof: { y: 2.62, front: -1.2, back: -4.1, half: 0.72 }, bumper: { x: 1.03, low: 0.26, high: 0.56, half: 1.05 }, plate: { y: 1.24, width: 0.56 }, floor: 1.04, sill: 0.34, waist: [0.86, 1.3],
  },
  frontCuts: [],
  skin: ({ b }) => (row, column) => {
    if (row === 2) {
      if (column === 'side2') return { frame: [0.05, 0.05, 0.05, 0.05] };
      if (column === 'side1') return ['#1c2127', { gloss: 0.6 }];
      const pane = glassRow(b, column, false);
      if (pane) return pane;
    }
    return b.paint();
  },
  addFace: addLargoFace,
};

/** A van. The origin is in the middle between its axles. */
export function addVan(job: Job): void {
  const { b, vehicle, fitted, damage } = job;
  const van = vehicle.model === 'flea' ? flea : largo;
  const { cab, base, radius, arch, front, back, half, sill, top, round } = van;
  const steer = base / 2;
  const axle = axleHeight(radius);
  const [paint, look] = b.paint();
  onSprings(job, () => b.place([steer, 0, 0], {}, () => {
    cab.shell.build(b, van.skin(job), { steps: 4, frontCuts: van.frontCuts, lining: '#8d8f90', top: [paint, look] });
    // The front half has one arch, and the rear half the other one.
    const middle = -base / 2;
    addLower(b, {
      front, back: middle, half, sill, top, round, arch, axle, shade: 0, cut: 0, hasSteps: false, isHanging: damage > 1,
      bumper: { ...van.bumper, ...(vehicle.model === 'flea' ? { colour: '#cfd7dc', look: { gloss: 0.7, metal: 0.5, rust: 0.9 } } : { colour: dark, look: plastic }) },
    });
    const start = (Math.asin(Math.min(1, (sill - axle) / arch)) * 180) / Math.PI;
    const steps = b.isSmall ? 5 : 9;
    b.profile([[middle, sill], [middle, top], [back, top], [back, sill], ...arc([-base, axle], arch, 180 - start, start, steps)], half * 2, paint, look);
    b.box([arch * 2 + 0.1, top - 0.45, half * 1.3], [-base, 0.42, 0], '#14181c', plastic);
    b.fine(() => b.profile([...arc([-base, axle], arch + 0.03, 6, 174, steps), ...arc([-base, axle], arch - 0.025, 174, 6, steps)], half * 2 + 0.05, dark, plastic));
    b.box([base, 0.06, half * 1.7], [-base / 2, sill - 0.03, 0], '#14181c', plastic);
    addFloorOfCab(b, { ...cab, shell: new Shell(cab.shell.rings.slice(0, 2).map((r) => ({ ...r, back: cab.window.back - 0.25 }))) });
    addInside(b, cab);
    // A wall between the seats and the load
    b.fine(() => b.box([0.03, cab.windscreen.high - 0.9, half * 1.68], [cab.window.back - 0.12, 0.96, 0], '#8b9299', { gloss: 0.2 }));
    addDoor(b, cab, blend(b.coat.main, '#0c1118', 0.6), vehicle.model === 'flea' ? [bright, chrome] : [dark, plastic]);
    addWipers(b, cab);
    addTail(job, van);
    van.addFace(job, van);
    addExtras(job, cab);
    if (fitted.roof === 'roof-rack') addRack(b, van, vehicle.model === 'flea');
    b.mirrored(() => addSmallFlap(job, [-base - arch + 0.03, sill - 0.14, half - 0.17]));
    setArea(b, [steer + back, steer + front], cab.waist);
  }));
  const style = fitted.wheels!;
  addWheels(b, { x: steer, outer: half + 0.02, radius, width: 0.25, hub: 'out', style, tyres: 'tyres-1' });
  addWheels(b, { x: -steer, outer: half + 0.02, radius, width: 0.25, hub: 'out', style, tyres: 'tyres-2' });
  addUnder(b, { front: steer + front - 0.05, steer, drive: [-steer], radius, outer: half, height: 0.8, size: 0.62, battery: [steer - 0.55, 0.62, -0.5] });
  b.anchor('tyres-1', [steer, axle + radius * 0.8, half]).anchor('tyres-2', [-steer, axle + radius * 0.8, half]).anchor('body', [-0.3, top + 0.1, half + 0.02]);
  b.part('suspension', () => b.mirrored(() => b.rod(0.07, half * 2 - 0.4, [-steer, axle, 0], 'z', '#30363d', steel, 8)));
}

function addSmallFlap({ b, fitted, vehicle }: Job, [x, y, z]: [number, number, number]): void {
  if (fitted.mudguards !== 'flaps-sign') return void b.box([0.02, 0.24, 0.27], [x, y, z], '#15181b', { gloss: 0.15 });
  b.box([0.02, 0.28, 0.3], [x, y - 0.04, z], '#15181b', { gloss: 0.15 });
  b.picture({ kind: 'text', text: vehicle.sign || 'TD', style: 'rubber' }, [0.26, 0.11], [x - 0.014, y + 0.08, z], [0, 0, 1], [0, 1, 0]);
}

/** Rear doors with windows, lamps and bumper. */
function addTail({ b, fitted, vehicle, damage }: Job, { cab: { shell, window }, back, half, sill, top }: Van): void {
  const isOld = vehicle.model === 'flea';
  const high = isOld ? 1.78 : 2.36;
  const seam = blend(b.coat.main, '#0c1118', 0.6);
  const metal: [string, Look] = isOld ? [bright, chrome] : [dark, plastic];
  b.fine(() => {
    b.box([0.02, high - sill - 0.1, 0.022], [back - 0.006, sill + 0.08, 0], seam);
    b.mirrored(() => {
      b.box([0.02, high - sill - 0.1, 0.02], [back - 0.004, sill + 0.08, half * 0.86], seam);
      for (const y of [sill + 0.25, high - 0.3]) b.box([0.04, 0.09, 0.05], [back - 0.014, y, half * 0.9], ...metal);
    });
    b.box([0.04, 0.05, 0.18], [back - 0.02, top - 0.04, 0.16], ...metal);
  });
  // The windows lie on the wall, which leans forward a little.
  b.mirrored(() => {
    const [y0, y1] = [window.low + 0.03, (isOld ? 1.7 : 2.0)];
    const x = shell.at(y0).back;
    const slope = (Math.atan2(shell.at(y1).back - x, y1 - y0) * 180) / Math.PI;
    b.place([x - 0.012, y0, half * 0.42], { z: -slope }, () => {
      b.block([0.02, y1 - y0, half * 0.6], [0, 0, 0], '#1c2127', { gloss: 0.4 }, 0.008);
      b.box([0.02, y1 - y0 - 0.08, half * 0.6 - 0.08], [-0.004, 0.04, 0], '#1b2a39', { gloss: 1, metal: 0.1 });
    });
    b.block([0.06, isOld ? 0.26 : 0.52, 0.13], [back - 0.02, isOld ? 0.6 : 0.72, half - 0.11], red, tail, 0.025);
    b.fine(() => b.box([0.06, 0.09, 0.11], [back - 0.028, isOld ? 0.52 : 0.6, half - 0.11], '#ff9620', { gloss: 1, glow: '#ff8a14', glowPower: 0.3 }));
    b.lamp([back - 0.14, 0.78, half - 0.11], 0.6, '#ff2a1a');
  });
  const isLoose = damage > 1;
  b.rod(0.035, 0.36, [back + 0.05, 0.285, half * 0.55], 'x', '#59626b', steel, 8).outlet([back - 0.14, 0.285, half * 0.55]);
  b.block([0.14, 0.14, half * 2], [back - 0.05, 0.32, 0], ...(isOld ? ['#cfd7dc', { gloss: 0.7, metal: 0.5, rust: 0.9 }] as [string, Look] : [dark, plastic] as [string, Look]), 0.04, { x: isLoose ? -4 : 0 });
  addNumber(b, plateOf(vehicle), [back - 0.024, 0.62, 0], -1, 0.03);
  const id = fitted['sticker-back'];
  if (id) b.picture({ kind: 'sticker', id }, [0.36, 0.36], [back - 0.016, 0.84, -half * 0.46], [0, 0, 1], [0, 1, 0]);
}

/** Two big eyes and a small beak that looks like a smile. One door comes from another van. */
function addFleaFace({ b, vehicle, damage }: Job, { front, bumper, half }: Van): void {
  flea.cab.shell.trim(b, [1.105, 1.135], 0.014, bright, chrome, true);
  const mended = '#d98a3a';
  b.box([0.88, 0.55, 0.012], [-0.29, 0.45, half + 0.001], mended, { gloss: 0.5, rust: 0.7 });
  for (const [low, high] of [[1.0, 1.1], [1.14, 1.2]] as const) flea.cab.shell.patch(b, [[-0.73, low], [0.15, low], [0.15, high], [-0.73, high]], mended, { gloss: 0.5, rust: 0.7 }, 0.005);
  b.mirrored(() => {
    b.rod(0.2, 0.2, [front - 0.07, 0.79, 0.57], 'x', bright, chrome, 18);
    b.rod(0.16, 0.05, [front + 0.02, 0.79, 0.57], 'x', '#fffbe9', white, 16);
    b.fine(() => b.ball([0.08, 0.3, 0.3], [front + 0.04, 0.79, 0.57], '#fffbe9', white, {}, 10));
    b.lamp([front + 0.16, 0.79, 0.57], 0.95, '#ffe9bf');
    addIndicator(b, [front - 0.08, 1.0, 0.66], [0.1, 0.075, 0.12]);
  });
  b.part('cooling', () => {
    const smile = arc([0, 0.98], 0.4, 218, 322, b.isSmall ? 3 : 7);
    b.pipe(smile.map(([z, y]) => [front + 0.02, y, z]), 0.024, bright, chrome, 6);
    b.fine(() => { for (const z of [-0.2, -0.1, 0, 0.1, 0.2]) b.box([0.03, 0.022, 0.07], [front + 0.004, 0.69 + Math.abs(z) * 0.25, z], '#20262c', plastic); });
    b.facing([[-0.1, 0.09], [0.1, 0.09], [0, -0.08]], 0.09, [front + 0.055, 0.86, 0], b.coat.second, { gloss: 0.7, rust: 0.4 }, 0.014);
  });
  // Somebody has parked by ear.
  onBumper(b, { high: bumper.high, half }, damage > 1, () => addNumber(b, plateOf(vehicle), [front + bumper.out + 0.018, 0.375, 0], 1, 0.04));
  b.shine([front + 2.9, 0], [4.8, 3.6], '#ffe2ae', 0.55);
}

/** Big slanted eyes that reach around the corner, and a beak between them. */
function addLargoFace({ b, vehicle, damage }: Job, { front, bumper, half, cab }: Van): void {
  b.mirrored(() => {
    b.place([front - 0.06, 0.66, 0.66], { y: -34 }, () => {
      const eye: Point[] = [[-0.26, 0.05], [0.14, 0.0], [0.34, 0.16], [0.3, 0.36], [-0.1, 0.24]];
      const small = eye.map(([z, y]): Point => [0.03 + (z - 0.03) * 0.82, 0.17 + (y - 0.17) * 0.78]);
      b.facing(eye.map(([z, y]): Point => [z, y]), 0.1, [0.05, 0, 0], '#151a1f', { gloss: 0.7 }, 0.015);
      b.facing(small, 0.05, [0.062, 0, 0], '#f4f9fc', white, 0.01);
      b.fine(() => b.box([0.012, 0.035, 0.42], [0.066, 0.045, 0.02], '#ff9620', { gloss: 1, glow: '#ff8a14', glowPower: 0.4 }, { x: 5 }));
    });
    b.lamp([front + 0.12, 0.86, 0.74], 0.6, '#eef4ff');
    b.fine(() => b.box([4.0, 0.1, 0.03], [-1.7, 0.62, 1.032], dark, plastic));
  });
  b.part('cooling', () => {
    b.facing([[-0.34, 0.36], [0.34, 0.36], [0.24, 0.1], [0, 0], [-0.24, 0.1]], 0.08, [front + 0.035, 0.6, 0], '#151a1f', plastic, 0.02);
    b.fine(() => { for (const [y, w] of [[0.27, 0.56], [0.19, 0.5], [0.11, 0.38]] as const) b.box([0.02, 0.025, w], [front + 0.036, 0.6 + y, 0], '#8b98a5', chrome); });
    b.facing([[-0.13, 0.1], [0.13, 0.1], [0, -0.08]], 0.07, [front + 0.06, 0.9, 0], b.coat.second, { gloss: 0.7 }, 0.012);
  });
  onBumper(b, { high: bumper.high, half }, damage > 1, () => addNumber(b, plateOf(vehicle), [front + bumper.out + 0.018, 0.42, 0], 1, 0.04));
  const seam = blend(b.coat.main, '#0c1118', 0.6);
  // A sliding door on the right side
  cab.shell.seam(b, [[-2.35, 2.36], [-2.35, 1.0]], seam);
  cab.shell.seam(b, [[-1.06, 2.36], [-1.06, 1.0]], seam);
  cab.shell.seam(b, [[-1.06, 2.36], [-2.35, 2.36]], seam);
  b.fine(() => {
    b.box([2.6, 0.035, 0.02], [-2.75, 1.3, 1.008], '#aab4bd', plastic);
    for (const x of [-2.35, -1.06]) b.box([0.022, 0.56, 0.012], [x, 0.44, 1.021], seam);
  });
  b.shine([front + 3.1, 0], [5.2, 3.8], '#eef2ff', 0.55);
}

/** A rack with everything that did not fit inside: grandfather's suitcase, or a ladder. */
function addRack(b: Kit, { cab: { roof }, radius }: Van, isOld: boolean): void {
  const long = Math.min(2.3, roof.front - roof.back - 0.3);
  const middle = roof.back + long / 2 + 0.2;
  const y = roof.y;
  b.mirrored(() => {
    b.box([long, 0.045, 0.05], [middle, y + 0.1, roof.half * 0.95], '#59626b', steel);
    for (const part of [-0.42, 0, 0.42]) b.box([0.045, 0.18, 0.04], [middle + part * long, y - 0.07, roof.half * 0.95], iron, steel);
  });
  for (let i = 0; i < 6; i++) b.box([0.1, 0.035, roof.half * 1.95], [middle + ((i - 2.5) / 5) * (long - 0.12), y + 0.14, 0], isOld ? '#a3703f' : '#8d979f', { gloss: 0.15 });
  const top = y + 0.178;
  if (isOld) {
    b.place([middle - 0.55, top + 0.1, -0.08], { x: -90 }, () => {
      b.turned([[radius * 0.6, -0.1], [radius - 0.05, -0.1], [radius, -0.05], [radius, 0.05], [radius - 0.05, 0.1], [radius * 0.6, 0.1]], [0, 0, 0], '#23272c', { gloss: 0.12 }, 18);
      b.turned([[radius * 0.62, 0.07], [0.08, 0.05], [0, 0.07]], [0, 0, 0], '#b8bfc4', { gloss: 0.4, rust: 1 }, 14);
    });
    b.block([0.46, 0.22, 0.68], [middle + 0.42, top, 0.06], '#8a4b34', { gloss: 0.35 }, 0.04);
    b.fine(() => {
      for (const z of [-0.14, 0.26]) b.box([0.475, 0.236, 0.05], [middle + 0.42, top - 0.008, z], '#d9b98a', { gloss: 0.3 });
      b.box([0.03, 0.03, 0.16], [middle + 0.66, top + 0.1, 0.06], '#5a3222', { gloss: 0.3 });
    });
  } else {
    b.mirrored(() => b.box([long + 0.35, 0.07, 0.03], [middle, top, 0.19], '#e0a92e', { gloss: 0.4 }));
    b.fine(() => { for (let i = 0; i < 9; i++) b.rod(0.014, 0.38, [middle + ((i - 4) / 4) * (long / 2), top + 0.035, 0], 'z', '#c9d1d8', steel, 5); });
  }
}

