import { plateOf } from '../catalogue/vehicles';
import type { Job } from './cab';
import { arc, cutCorners, type Kit, type Look, type Vec } from './kit';
import { bright, chrome, dark, iron, plastic, red, steel, tail } from './looks';
import { addWheels, axleHeight } from './wheel';
import { addNumber } from './number';

export const wheelRadius = 0.56;

export interface Frame {
  front: number;
  rear: number;
  steer: number;
  /** Middles of the driven axles. */
  drive: number[];
  /** The free room between the wheels on both sides: rear and front end. */
  room: [rear: number, front: number];
  /** Outer side of the front wheels, from the middle. */
  outer?: number;
}

/** Frame, axles, wheels and the lamps behind. The origin is below the plate that carries the trailer. */
export function addChassis(job: Job, { front, rear, steer, drive, room, outer = 1.19 }: Frame, hasPlate = true): void {
  const { b, fitted } = job;
  const height = axleHeight(wheelRadius);
  for (const z of [0.42, -0.42]) b.box([front - rear, 0.24, 0.12], [(front + rear) / 2, 0.74, z], iron, steel);
  b.fine(() => { for (const x of [rear + 0.07, drive[0]! + 0.75, room[1]]) b.box([0.12, 0.18, 0.8], [x, 0.76, 0], iron, steel); });
  b.part('suspension', () => {
    b.rod(0.15, 1.9, [steer, height, 0], 'z', '#30363d', steel, 8);
    for (const x of drive) {
      b.rod(0.17, 1.9, [x, height, 0], 'z', '#30363d', steel, 10);
      b.fine(() => {
        b.ball([0.5, 0.46, 0.46], [x, height, 0], '#30363d', steel);
        b.mirrored(() => { for (const at of [x - 0.36, x + 0.36]) b.rod(0.12, 0.26, [at, 0.86, 0.56], 'y', '#1b1f23', plastic, 8); });
      });
    }
  });
  if (hasPlate) {
    b.block([0.95, 0.1, 0.9], [0.05, 1.05, 0], '#1b1f24', { gloss: 0.6, rust: 0.5 }, 0.03);
    b.mirrored(() => b.box([0.6, 0.12, 0.08], [0, 0.96, 0.42], iron, steel));
    b.fine(() => b.box([0.36, 0.105, 0.1], [-0.3, 1.052, 0], '#0c0e10'));
  }
  const style = fitted.wheels!;
  addWheels(b, { x: steer, outer, radius: wheelRadius, width: 0.36, hub: 'out', style, tyres: 'tyres-1' });
  drive.forEach((x, i) => addWheels(b, { x, outer: outer + 0.03, radius: wheelRadius, width: 0.64, hub: 'deep', style, tyres: i ? 'tyres-3' : 'tyres-2' }));
}

/** Mudguards over the driven wheels, flaps behind them, and the rear lamps. */
export function addRearEnd({ b, fitted, vehicle, damage }: Job, { rear, drive }: Frame, isLow = false, plateAt: Vec = [rear - 0.053, 0.84, 0]): void {
  const r = wheelRadius + 0.1;
  const axle = axleHeight(wheelRadius);
  const last = Math.min(...drive);
  const top = isLow ? 0.04 : 0;
  const steps = b.isSmall ? 4 : 8;
  b.mirrored(() => {
    if (!isLow) for (const x of drive) b.profile([...arc([x, axle], r, 18, 162, steps), ...arc([x, axle], r - 0.045, 162, 18, steps)], 0.68, dark, plastic, 0, 0.9);
    addFlap(b, [last - r - 0.01 + top, 0.24, 0.9], fitted.mudguards === 'flaps-sign' ? (vehicle.sign || 'TD') : null, 0.72);
    addTailLamp(b, [rear - 0.02, 0.74, 0.72], damage > 1);
  });
  b.box([0.1, 0.17, 1.9], [rear, 0.755, 0], iron, steel);
  addNumber(b, plateOf(vehicle), plateAt, -1);
}

/** A rubber flap behind a wheel, with a small sign if there is a text for it. It hangs on the frame, whose height is `from`. */
export function addFlap(b: Kit, [x, y, z]: Vec, sign: string | null, from: number): void {
  b.box([0.05, 0.05, 0.8], [x, from, z - 0.1], iron, steel);
  if (from > y + 0.55) b.box([0.04, from - y - 0.45, 0.3], [x, y + 0.47, z], iron, steel);
  b.box([0.03, 0.5, 0.56], [x, y, z], '#15181b', { gloss: 0.15 });
  if (sign) b.picture({ kind: 'text', text: sign, style: 'rubber' }, [0.46, 0.17], [x - 0.019, y + 0.17, z], [0, 0, 1], [0, 1, 0]);
}

export function addTailLamp(b: Kit, [x, y, z]: Vec, isBroken = false): void {
  b.box([0.09, 0.2, 0.5], [x, y, z], '#1a1f24', plastic);
  b.box([0.04, 0.13, 0.26], [x - 0.04, y + 0.035, z + 0.09], red, isBroken ? { ...tail, glowPower: 0.1 } : tail);
  b.fine(() => {
    b.box([0.04, 0.13, 0.08], [x - 0.04, y + 0.035, z - 0.09], '#ff9620', { gloss: 1, glow: '#ff8a14', glowPower: 0.3 });
    b.box([0.04, 0.13, 0.06], [x - 0.04, y + 0.035, z - 0.17], '#f2f5f7', { gloss: 1 });
  });
  b.lamp([x - 0.14, y + 0.1, z + 0.09], 0.7, '#ff2a1a');
}

const alloy: Look = { gloss: 0.6, metal: 0.6, rust: 0.3 };

/** A tank with rounded edges and two straps. */
function addTank(b: Kit, [x, y, z]: Vec, long: number, high: number, isRound: boolean): void {
  if (isRound) {
    b.rod(0.31, long, [x, y + 0.31, z], 'x', bright, chrome, 18);
    b.fine(() => {
      for (const at of [-0.32, 0.32]) b.rod(0.318, 0.05, [x + at * long, y + 0.31, z], 'x', '#8d979f', chrome, 18);
      b.rod(0.24, long + 0.03, [x, y + 0.31, z], 'x', '#c4ccd3', chrome, 14);
    });
  } else {
    const section = (grow: number) => cutCorners(0.6 + grow, high + grow, 0.13);
    b.place([x, y + high / 2, z], { y: 90 }, () => {
      b.profile(section(0), long, '#cfd6dc', alloy, 0.03);
      b.fine(() => { for (const at of [-0.28, 0.28]) b.profile(section(0.024), 0.06, '#555e67', steel, 0, at * long); });
    });
  }
  b.rod(0.07, 0.06, [x - long * 0.3, y + (isRound ? 0.5 : high - 0.1), z + 0.3], 'z', dark, plastic, 8);
}

/** Tanks, battery box, air tanks, skirts and exhaust between the wheels. */
export function addSides({ b, fitted }: Job, { room: [rear, front] }: Frame): void {
  const long = front - rear;
  const middle = (front + rear) / 2;
  const hasSkirts = fitted.skirts === 'skirts-truck';
  b.box([long, 0.04, 1.5], [middle, 0.975, 0], '#59626b', steel);
  const isLong = fitted.tank !== 'tank-standard';
  const isRound = fitted.tank === 'tank-chrome';
  const [low, high] = [0.41, 0.6];
  const tankLong = isLong ? Math.min(1.15, long - 0.42) : 0.78;
  const at = front - tankLong / 2 - 0.02;
  if (!hasSkirts) {
    addTank(b, [at, low, 0.86], tankLong, high, isRound);
  }
  const free = rear + (long - tankLong) / 2 - 0.02;
  b.part('battery', () => {
    b.block([0.4, 0.5, 0.42], [hasSkirts ? middle : free, 0.51, 0.9], '#20262c', plastic, 0.04);
    b.fine(() => { for (const x of [-0.1, 0, 0.1]) b.box([0.04, 0.3, 0.02], [(hasSkirts ? middle : free) + x, 0.61, 1.112], '#363e46', plastic); });
  }).anchor('battery', [hasSkirts ? middle : free, 0.7, 1.12]);
  if (!hasSkirts) {
    if (isLong) b.place([at, 0, 0], { y: 180 }, () => addTank(b, [0, low, 0.86], tankLong, high, isRound));
    else {
      b.block([0.7, 0.5, 0.5], [front - 0.4, 0.51, -0.88], '#39424b', plastic, 0.05);
      b.rod(0.13, 0.62, [rear + 0.4, 0.86, -0.92], 'x', '#59626b', steel, 10);
    }
  }
  b.part('oil', () => {
    b.rod(0.1, 0.34, [free, 0.82, -0.84], 'y', '#d8902b', { gloss: 0.5, rust: 0.4 }, 10);
    b.fine(() => b.rod(0.108, 0.05, [free, 0.72, -0.84], 'y', '#1b1f24', plastic, 10));
  });
  if (hasSkirts) {
    const [paint, look] = b.paint(0.04);
    b.mirrored(() => {
      b.block([long - 0.02, 0.72, 0.07], [middle, 0.32, 1.17], paint, look, 0.025);
      b.box([long - 0.1, 0.05, 0.02], [middle, 0.9, 1.205], b.coat.second, { gloss: 0.6 });
      b.box([long - 0.06, 0.08, 0.03], [middle, 0.25, 1.17], dark, plastic);
      for (const x of [rear + 0.2, front - 0.2]) b.box([0.05, 0.05, 0.5], [x, 0.93, 0.93], iron, steel);
    });
  }
}

/** Air and power lines between truck and trailer. */
export function addLines(b: Kit, x: number): void {
  b.fine(() => {
    for (const [z, colour] of [[0.26, '#d8362c'], [0.1, '#e8b92e'], [-0.08, '#23282d']] as const) {
      b.pipe([[x - 0.022, 1.78, z], [x - 0.1, 1.62, z], [x - 0.12, 1.3, z], [x - 0.08, 1.0, z]] as Vec[], 0.022, colour, { gloss: 0.4 }, 5);
    }
  });
}

/** Exhaust pipes. `cabBack` is the back of the cab, and `top` the height of its roof. */
export function addExhaust({ b, fitted }: Job, cabBack: number, roof: number, [rear, front]: [number, number]): void {
  // No truck may be higher than 4 m, so behind a high cab the pipes end a little below its roof.
  const top = Math.min(roof, 3.66);
  b.part('engine', () => {
    const stack = () => {
      const [x, z] = [cabBack - 0.16, 0.98];
      b.rod(0.115, 1.15, [x, 1.75, z], 'y', bright, chrome, 12);
      b.fine(() => {
        for (let y = 1.3; y < 2.25; y += 0.13) b.rod(0.12, 0.03, [x, y, z], 'y', '#4a525a', steel, 12);
        b.rod(0.075, 0.06, [x, 1.14, z], 'y', '#3a4149', steel, 8);
      });
      b.pipe([[x, 1.0, z - 0.3], [x, 1.12, z], [x, top + 0.02, z], [x - 0.12, top + 0.22, z]] as Vec[], 0.065, bright, chrome, 10);
      b.box([0.15, 0.015, 0.14], [x - 0.13, top + 0.25, z], '#8d979f', chrome, { z: 28 });
      b.outlet([x - 0.16, top + 0.28, z]);
    };
    switch (fitted.exhaust) {
      case 'exhaust-stack': return void b.onLeft(stack);
      case 'exhaust-stacks': return void b.mirrored(stack);
      case 'exhaust-side': return void b.mirrored(() => {
        b.outlet([rear, 0.33, 1.28]);
        for (const y of [0.24, 0.33]) b.pipe([[front + 0.02, y + 0.05, 0.95], [front - 0.1, y, 1.12], [rear + 0.12, y, 1.12], [rear + 0.02, y, 1.24]] as Vec[], 0.048, bright, chrome, 8);
        for (const x of [rear + 0.35, front - 0.35]) b.box([0.05, 0.68, 0.04], [x, 0.3, 0.73], iron, steel).box([0.05, 0.05, 0.4], [x, 0.28, 0.92], iron, steel);
      });
      default:
        b.outlet([rear + 0.08, 0.4, 0.68]);
        b.rod(0.2, 0.62, [front - 0.5, 0.57, 0.25], 'x', '#59626b', steel, 10);
        b.pipe([[front - 0.8, 0.52, 0.25], [rear + 0.2, 0.42, 0.3], [rear + 0.1, 0.4, 0.62]] as Vec[], 0.05, '#4a525a', steel, 6);
    }
  });
}

