import type { Kit, Look, Vec } from './kit';
import { bright, chrome, plastic, steel } from './looks';
import { axleHeight } from './wheel';

export interface Under {
  /** Front end of the radiator, and the steered and driven axles. */
  front: number;
  steer: number;
  drive: number[];
  radius: number;
  /** Outer side of the tyres. */
  outer: number;
  /** Height of the middle of the engine, and its size: 1 for a truck. */
  height: number;
  size: number;
  battery: Vec;
}

const cast: Look = { gloss: 0.4, metal: 0.4, rust: 1 };

/** Everything below the paint. It only shows when one of these parts is chosen. */
export function addUnder(b: Kit, { front, steer, drive, radius, outer, height: y, size: s, battery }: Under): void {
  const axle = axleHeight(radius);
  const last = Math.min(...drive);
  b.hidden(() => {
    const engine = front - 0.3 * s - 0.62 * s;
    b.part('cooling', () => {
      b.block([0.1, 0.95 * s, 1.05 * s], [front - 0.12 * s, y - 0.4 * s, 0], '#8fa0ad', cast, 0.03);
      b.box([0.02, 0.8 * s, 0.9 * s], [front - 0.055 * s, y - 0.33 * s, 0], '#39444e', plastic);
      b.place([front - 0.24 * s, y + 0.05 * s, 0], {}, () => {
        for (let i = 0; i < 6; i++) b.place([0, 0, 0], { x: i * 60 }, () => b.box([0.03, 0.34 * s, 0.12 * s], [0, 0.04, 0], '#e9edf0', plastic, { y: 24 }));
      });
      b.pipe([[front - 0.15 * s, y + 0.5 * s, 0.3 * s], [front - 0.4 * s, y + 0.55 * s, 0.3 * s], [engine + 0.3 * s, y + 0.38 * s, 0.2 * s]], 0.05 * s, '#2f8fae', plastic);
    }).anchor('cooling', [front - 0.1 * s, y + 0.2 * s, 0.5 * s]);
    b.part('engine', () => {
      b.block([1.05 * s, 0.55 * s, 0.5 * s], [engine, y - 0.22 * s, 0], '#6d7780', cast, 0.05);
      b.block([1.0 * s, 0.16 * s, 0.34 * s], [engine, y + 0.33 * s, 0], '#b8402f', { gloss: 0.6, rust: 0.8 }, 0.04);
      for (let i = 0; i < 6; i++) b.rod(0.055 * s, 0.12 * s, [engine + (i - 2.5) * 0.155 * s, y + 0.2 * s, 0.29 * s], 'z', '#9a7a5a', cast, 7);
      b.pipe([[engine - 0.42 * s, y + 0.2 * s, 0.37 * s], [engine + 0.42 * s, y + 0.2 * s, 0.37 * s]], 0.06 * s, '#8a6a4c', cast);
      b.rod(0.15 * s, 0.05, [engine + 0.56 * s, y, 0], 'x', bright, chrome, 14);
      b.ball([0.3 * s, 0.3 * s, 0.24 * s], [engine - 0.4 * s, y + 0.36 * s, 0.36 * s], bright, chrome);
    }).anchor('engine', [engine, y + 0.35 * s, 0.3 * s]);
    b.part('oil', () => {
      b.block([0.8 * s, 0.17 * s, 0.4 * s], [engine, y - 0.4 * s, 0], '#c98a2b', { gloss: 0.7, rust: 0.3 }, 0.04);
      for (const x of [-0.2, 0.05]) {
        b.rod(0.075 * s, 0.26 * s, [engine + x * s, y - 0.06 * s, -0.35 * s], 'y', '#e0a030', { gloss: 0.6 }, 10);
        b.rod(0.08 * s, 0.05 * s, [engine + x * s, y + 0.08 * s, -0.35 * s], 'y', '#23282d', plastic, 10);
      }
    }).anchor('oil', [engine - 0.1 * s, y - 0.3 * s, 0.25 * s]);
    const box = engine - 0.86 * s;
    b.part('gearbox', () => {
      b.rod(0.3 * s, 0.24 * s, [box + 0.22 * s, y - 0.02, 0], 'x', '#5b646d', cast, 12, 0.27 * s);
      b.block([0.55 * s, 0.4 * s, 0.38 * s], [box - 0.17 * s, y - 0.2 * s, 0], '#7d868e', cast, 0.05);
      b.pipe([[box - 0.44 * s, y - 0.06 * s, 0], [last + 0.12, axle, 0]], 0.06 * s, '#a9b2ba', cast);
      b.ball([0.42 * s, 0.4 * s, 0.4 * s], [last, axle, 0], '#7d868e', cast);
    }).anchor('gearbox', [box - 0.1 * s, y, 0.22 * s]);
    b.part('suspension', () => {
      b.mirrored(() => {
        for (const x of [steer, ...drive]) {
          for (let i = 0; i < 3; i++) b.box([(1.15 - i * 0.28) * s, 0.035, 0.09], [x, axle + 0.1 + (2 - i) * 0.045 * s, outer - 0.62], '#4f8fc4', { gloss: 0.5, rust: 1 });
          b.pipe([[x + 0.2 * s, axle, outer - 0.5], [x + 0.34 * s, axle + 0.5 * s, outer - 0.55]], 0.045, '#d9b23a', { gloss: 0.6, rust: 0.6 });
        }
      });
    }).anchor('suspension', [last + 0.5 * s, axle + 0.28, outer - 0.4]);
    b.part('brakes', () => {
      b.mirrored(() => {
        for (const x of [steer, ...drive]) {
          b.turned([[0.36 * radius / 0.56, 0], [0.36 * radius / 0.56, 0.04], [0.12, 0.045], [0, 0.05]], [x, axle, outer - 0.1], '#c6ced5', { gloss: 0.7, metal: 0.7, rust: 1 }, 18);
          b.block([0.14, 0.2, 0.1], [x - 0.27 * radius / 0.56, axle - 0.1, outer - 0.1], '#c9402f', { gloss: 0.6 }, 0.03);
        }
      });
    }).anchor('brakes', [steer, axle, outer + 0.08]);
    b.part('battery', () => {
      const [x, h, z] = battery;
      for (const at of [-0.13, 0.13]) {
        b.block([0.22, 0.24, 0.3], [x + at, h, z], '#1d2328', plastic, 0.02);
        b.box([0.2, 0.05, 0.28], [x + at, h + 0.24, z], '#2f6fb8', plastic);
        b.rod(0.025, 0.06, [x + at, h + 0.31, z - 0.08], 'y', '#d8362c', steel, 6);
        b.rod(0.025, 0.06, [x + at, h + 0.31, z + 0.08], 'y', '#c9d1d8', steel, 6);
      }
      b.pipe([[x, h + 0.32, z - 0.08], [x + 0.3, h + 0.4, z - 0.3], [engine - 0.2 * s, y + 0.1, 0.3 * s]], 0.02, '#d8362c', plastic, 5);
    });
    if (!b.anchors.has(`${b.unit}:battery`)) b.anchor('battery', battery);
  });
}
