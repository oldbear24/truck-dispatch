import type { Kit, Point, Vec } from '../models/kit';
import { bright, chrome, dark, iron, plastic, red, steel, tail, white } from '../models/looks';
import { type CarrierLook, carrierParts, inkAt } from './look';
import { darkWindow } from './window';

// A modern electric locomotive with a cab at each end and four driven axles. It looks along X, stands on rails at 0, and is 19 m long.

const parts = carrierParts.train;
/** The side of one end, from the floor over the nose to the roof. */
const nose: Point[] = [[8.95, 1.12], [9.12, 1.5], [9.08, 2.05], [8.62, 2.5], [7.78, 3.72], [7.34, 3.98]];
const half = 1.47;
const glass = { low: 2.62, high: 3.6 };
/** X of the slanted front at a height. */
const frontAt = (y: number): number => { const i = Math.max(1, nose.findIndex(([, h]) => h >= y)); const [[ax, ay], [bx, by]] = [nose[i - 1]!, nose[i]!]; return ax + ((bx - ax) * (y - ay)) / (by - ay); };

export function addLocomotive(b: Kit, look: CarrierLook): void {
  b.anchor(parts.motors, [5.15, 0.7, 1.35]).anchor(parts.transformer, [0, 0.55, 1.3]).anchor(parts.brakes, [-4.4, 0.55, 1.3]).anchor(parts.wheels, [-6.5, 0.62, 1.3]).anchor(parts.collector, [-5.3, 5.2, 0.4]).anchor(parts.couplings, [9.3, 1.0, 0.1]);
  b.profile([...nose, ...nose.map(([x, y]): Point => [-x, y]).reverse()], half * 2, ...b.paint(), 0.1);
  // A roof with rounded edges, and the floor
  b.block([14.5, 0.3, 2.5], [0, 3.84, 0], '#aeb6bc', { gloss: 0.3, dirt: 1 }, 0.1);
  b.block([17.7, 0.34, 2.84], [0, 0.86, 0], iron, steel, 0.05);
  for (const turn of [0, 180]) b.place([0, 0, 0], { y: turn }, () => addEnd(b, look, turn === 0));
  addSides(b, look);
  addRoof(b);
  b.part(parts.transformer, () => {
    b.block([4.4, 0.78, 2.5], [0, 0.16, 0], '#59636c', steel, 0.08);
    b.fine(() => { for (const x of [-1.7, -0.85, 0, 0.85, 1.7]) b.mirrored(() => b.box([0.06, 0.6, 0.04], [x, 0.24, 1.26], '#3c444b', steel)); });
  });
  for (const x of [-5.15, 5.15]) addBogie(b, x);
}

function addEnd(b: Kit, look: CarrierLook, isFront: boolean): void {
  const pane = (y: number, z: number): Vec => [frontAt(y) + 0.1, y, z];
  // One large windscreen in two halves, with wipers
  for (const side of [1, -1]) {
    const [near, far] = [side * 0.03, side * 1.22];
    const [l, r] = side > 0 ? [far, near] : [near, far];
    darkWindow(b, [pane(glass.low, l), pane(glass.low, r), pane(glass.high, r * 0.94), pane(glass.high, l * 0.94)], [0.07, 0.05, 0.07, 0.05]);
    b.fine(() => {
      b.bar([frontAt(2.55) + 0.15, 2.55, side * 0.55], [frontAt(3.2) + 0.16, 3.2, side * 0.2], 0.022, '#14181c', plastic);
      b.bar([frontAt(2.95) + 0.17, 2.95, side * 0.42], [frontAt(3.4) + 0.17, 3.4, side * 0.14], 0.03, '#14181c', plastic);
    });
  }
  // A dark band over the glass holds the third lamp and the number of the train.
  b.box([0.16, 0.05, 2.1], [7.72, 3.77, 0], dark, plastic);
  lampAt(b, [frontAt(3.66) + 0.13, 3.74, 0], 0.1);
  b.mirrored(() => {
    // Lamps in a dark frame: white in front, red behind
    b.block([0.16, 0.34, 0.72], [9.1, 1.58, 0.98], dark, plastic, 0.05);
    lampAt(b, [9.2, 1.75, 0.82], 0.12);
    b.rod(0.085, 0.05, [9.2, 1.75, 1.13], 'x', red, tail, 12);
    // Buffers
    b.block([0.3, 0.42, 0.42], [9.02, 0.86, 0.87], iron, steel, 0.04);
    b.rod(0.13, 0.42, [9.3, 1.06, 0.87], 'x', '#6d7780', steel, 12);
    b.rod(0.24, 0.06, [9.52, 1.06, 0.87], 'x', '#8b959d', steel, 16);
    // The door of the driver, with a handrail on both sides and steps
    darkWindow(b, [[6.2, 2.5, half + 0.012], [6.72, 2.5, half + 0.012], [6.72, 3.35, half + 0.012], [6.2, 3.35, half + 0.012]], [0.05, 0.05, 0.05, 0.05]);
    darkWindow(b, [[6.98, 2.55, half + 0.012], [7.95, 2.55, half + 0.012], [7.62, 3.4, half + 0.012], [6.98, 3.4, half + 0.012]], [0.05, 0.05, 0.05, 0.05]);
    b.fine(() => {
      for (const x of [6.08, 6.84]) { b.box([0.02, 2.3, 0.02], [x, 1.16, half - 0.005], '#1c2228', plastic); b.pipe([[x + (x < 6.5 ? -0.1 : 0.1), 1.3, half + 0.07], [x + (x < 6.5 ? -0.1 : 0.1), 2.5, half + 0.07]], 0.022, bright, chrome, 6); }
      b.box([0.1, 0.05, 0.06], [6.66, 2.2, half + 0.01], bright, chrome);
      for (const y of [0.25, 0.55]) b.box([0.5, 0.04, 0.22], [6.46, y, half - 0.1], '#59636c', steel);
      b.box([0.05, 0.9, 0.05], [6.24, 0.1, half - 0.1], iron, steel);
      b.box([0.05, 0.9, 0.05], [6.68, 0.1, half - 0.1], iron, steel);
      // Small camera instead of a mirror
      b.block([0.26, 0.09, 0.1], [7.85, 3.48, half + 0.06], dark, plastic, 0.02);
    });
  });
  b.part(parts.couplings, () => {
    b.block([0.34, 0.24, 0.16], [9.12, 0.94, 0], iron, steel, 0.03);
    b.fine(() => {
      b.pipe([[9.28, 1.06, 0], [9.44, 1.0, 0], [9.42, 0.86, 0], [9.3, 0.84, 0]], 0.045, '#4a525a', steel, 8);
      for (const z of [-0.3, 0.3]) b.pipe([[9.1, 0.98, z], [9.36, 0.9, z], [9.34, 0.6, z * 1.1], [9.2, 0.5, z * 1.2]], 0.03, '#16191d', plastic, 6);
    });
  });
  // The plough
  b.facing([[-1.3, 0.16], [1.3, 0.16], [1.2, 0.74], [-1.2, 0.74]], 0.06, [9.05, 0, 0], '#3d464e', steel, 0, 8);
  b.fine(() => { for (const z of [-0.9, -0.45, 0, 0.45, 0.9]) b.box([0.03, 0.4, 0.16], [9.1, 0.24, z], '#e0aa28', plastic); });
  b.picture({ kind: 'text', text: look.registration, style: 'bare', colours: ['#00000000', inkAt(look, 8.9, 2.24, 0.1, 0.14)] }, [0.9, 0.17], [frontAt(2.25) + 0.11, 2.24, 0], [0, 0, -1], [-0.55, 0.83, 0]);
  if (isFront) b.part(parts.motors, () => b.fine(() => b.box([0.02, 0.5, 1], [8.7, 1.2, 0], iron, steel)));
}

export function lampAt(b: Kit, at: Vec, size: number): void {
  b.rod(size + 0.025, 0.05, [at[0] - 0.02, at[1], at[2]], 'x', '#4b535a', chrome, 14);
  b.rod(size, 0.06, at, 'x', bright, white, 14);
  b.lamp([at[0] + 0.12, at[1], at[2]], 1.5, '#fff1cf');
}

function addSides(b: Kit, look: CarrierLook): void {
  b.mirrored(() => {
    const z = half + 0.012;
    // Louvres of the machine room, in frames
    for (const [x, wide] of [[-3.9, 2.1], [-1.3, 2.1], [1.3, 2.1], [3.9, 2.1]] as const) {
      b.box([wide, 0.62, 0.03], [x, 3.02, z - 0.012], '#1b2126', plastic);
      b.fine(() => { for (let i = 0; i < 6; i++) b.box([wide - 0.1, 0.05, 0.03], [x, 3.07 + i * 0.095, z + 0.012], '#8d979e', steel, { x: -28 }); });
    }
    // Welded panels, a service flap and the plate of the works
    b.fine(() => {
      for (const x of [-5.3, -2.6, 0, 2.6, 5.3]) b.box([0.015, 1.7, 0.012], [x, 1.2, z - 0.006], '#39522c', { gloss: 0.2, kind: 'paint', extra: [0.45, 0] });
      b.box([0.9, 0.5, 0.02], [0, 1.24, z - 0.004], ...b.paint(0.16));
      b.box([0.34, 0.16, 0.02], [5.55, 1.5, z], '#c9ae62', chrome);
      b.pipe([[-5.6, 1.16, z + 0.02], [5.6, 1.16, z + 0.02]], 0.02, '#20262c', plastic, 5);
    });
    b.picture({ kind: 'text', text: look.company, style: 'bare', colours: ['#00000000', inkAt(look, 0, 1.5, 6, 0.6, look.scheme === 'plain' ? '#ffffff' : look.second)] }, [6.4, 0.8], [0, 1.5, z + 0.012], [1, 0, 0], [0, 1, 0]);
    b.picture({ kind: 'text', text: look.registration, style: 'bare', colours: ['#00000000', inkAt(look, 4.75, 1.42, 1.2, 0.2)] }, [1.25, 0.22], [4.75, 1.42, z + 0.016], [1, 0, 0], [0, 1, 0]);
    if (look.name) b.picture({ kind: 'text', text: look.name, style: 'plate', colours: ['#a5282a', '#ffffff'] }, [1.5, 0.26], [-5.55, 2.6, z + 0.016], [1, 0, 0], [0, 1, 0]);
  });
}

function addRoof(b: Kit): void {
  b.block([2.4, 0.34, 1.9], [-1.5, 4.12, 0], '#7f8990', steel, 0.05);
  b.block([2.4, 0.34, 1.9], [1.5, 4.12, 0], '#7f8990', steel, 0.05);
  b.fine(() => {
    for (const x of [-2.1, -0.9, 0.9, 2.1]) { b.rod(0.42, 0.05, [x, 4.49, 0], 'y', '#262c32', steel, 20); for (let i = 0; i < 4; i++) b.box([0.8, 0.02, 0.04], [x, 4.52, 0], '#5c666e', steel, { y: i * 45 }); }
    // The high-voltage line along the roof, on insulators
    for (const x of [-4.6, -3.1, 3.1, 4.6]) insulator(b, [x, 4.14, 0.55]);
    b.pipe([[-5.6, 4.5, 0.55], [5.6, 4.5, 0.55]], 0.03, '#b98a4a', chrome, 6);
    b.block([0.9, 0.3, 0.5], [3.1, 4.12, -0.55], '#98a2a9', steel, 0.04);
    for (const x of [-6.6, 6.6]) { b.rod(0.05, 0.26, [x, 4.24, 0.7], 'y', '#dfe4e7', plastic, 8); b.pipe([[x, 4.2, -0.6], [x + 0.5, 4.2, -0.6]], 0.06, '#c9ae62', chrome, 8); }
  });
  b.part(parts.collector, () => {
    collector(b, 5.3, 1, true);
    collector(b, -5.3, -1, false);
  });
}

export function insulator(b: Kit, [x, y, z]: Vec): void {
  for (let i = 0; i < 4; i++) b.rod(0.085, 0.035, [x, y + 0.06 + i * 0.085, z], 'y', '#7a3b25', { gloss: 0.8 }, 10);
  b.rod(0.045, 0.36, [x, y + 0.18, z], 'y', '#7a3b25', { gloss: 0.8 }, 8);
}

/** A current collector with one knee. The front one is down, and the one behind touches the wire. */
export function collector(b: Kit, x: number, way: 1 | -1, isDown: boolean): void {
  for (const [dx, z] of [[-0.55, 0.5], [0.55, 0.5], [-0.55, -0.5], [0.55, -0.5]] as const) insulator(b, [x + dx, 4.1, z]);
  for (const z of [-0.5, 0.5]) b.box([1.5, 0.06, 0.06], [x, 4.46, z], '#a33a2c', steel);
  for (const dx of [-0.7, 0.7]) b.box([0.06, 0.06, 1.06], [x + dx, 4.46, 0], '#a33a2c', steel);
  const [knee, head]: [Vec, Vec] = isDown ? [[x + way * 0.9, 4.6, 0], [x - way * 0.55, 4.72, 0]] : [[x + way * 1.05, 5.15, 0], [x - way * 0.2, 5.95, 0]];
  const foot: Vec = [x - way * 0.55, 4.5, 0];
  b.bar(foot, knee, 0.09, '#a33a2c', steel);
  for (const z of [-0.28, 0.28]) b.bar([knee[0], knee[1], z * 0.5], [head[0], head[1], z], 0.045, '#a33a2c', steel);
  for (const dx of [-0.16, 0.16]) {
    b.box([0.07, 0.05, 1.05], [head[0] + dx, head[1] + 0.02, 0], '#3a4149', steel);
    for (const side of [1, -1]) b.bar([head[0] + dx, head[1] + 0.045, side * 0.52], [head[0] + dx, head[1] - 0.14, side * 0.82], 0.05, '#8b959d', steel);
  }
}

/** `axles` are their places along X, seen from the middle of the bogie. */
export function addBogie(b: Kit, x: number, axles: readonly number[] = [-1.38, 1.38]): void {
  const [gauge, radius] = [0.72, 0.62];
  const end = axles.at(-1)!;
  for (const dx of axles) {
    b.part(parts.wheels, () => {
      b.rod(0.09, 2.1, [x + dx, radius, 0], 'z', '#4a525a', steel, 10);
      b.mirrored(() => b.wheel([x + dx, radius, gauge], () => {
        b.rod(radius, 0.13, [x + dx, radius, gauge + 0.05], 'z', '#767f86', { gloss: 0.5, metal: 0.5, rust: 0.6 }, 28);
        b.rod(radius + 0.035, 0.035, [x + dx, radius, gauge - 0.03], 'z', '#9aa3aa', { gloss: 0.7, metal: 0.7 }, 28);
        b.rod(radius - 0.12, 0.02, [x + dx, radius, gauge + 0.125], 'z', b.coat.rims, steel, 24);
        b.fine(() => { for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; b.rod(0.05, 0.03, [x + dx + Math.cos(a) * 0.32, radius + Math.sin(a) * 0.32, gauge + 0.14], 'z', '#2b3238', steel, 8); } });
      }));
    });
    b.mirrored(() => {
      // The box of the axle and its spring
      b.block([0.42, 0.36, 0.24], [x + dx, 0.46, 1.05], iron, steel, 0.04);
      b.rod(0.16, 0.06, [x + dx, 0.63, 1.19], 'z', '#c9ae62', chrome, 12);
      b.fine(() => { for (const s of [-0.3, 0.3]) for (let i = 0; i < 4; i++) b.rod(0.075, 0.03, [x + dx + s, 0.66 + i * 0.065, 1.05], 'y', '#b8862f', steel, 10); });
    });
    b.part(parts.motors, () => b.hidden(() => b.rod(0.38, 1.05, [x + dx * 0.55, 0.66, 0], 'z', '#3f6fae', steel, 18)));
    b.part(parts.brakes, () => b.mirrored(() => {
      b.hidden(() => b.rod(0.42, 0.06, [x + dx, radius, 0.45], 'z', '#aab2b8', chrome, 20));
      b.fine(() => b.block([0.1, 0.34, 0.16], [x + dx + (dx < 0 ? -0.72 : 0.72), 0.42, gauge + 0.04], '#3c444b', steel, 0.03));
    }));
  }
  b.mirrored(() => {
    b.profile([[x - end - 0.77, 0.78], [x - end + 0.38, 0.78], [x - end + 0.63, 0.5], [x + end - 0.63, 0.5], [x + end - 0.38, 0.78], [x + end + 0.77, 0.78], [x + end + 0.77, 1.0], [x - end - 0.77, 1.0]], 0.16, '#3d464e', steel, 0.03, 1.02);
    b.fine(() => {
      // Large springs under the body, a damper, and the pipe that puts sand on the rails
      for (const s of [-0.34, 0.34]) { for (let i = 0; i < 5; i++) b.rod(0.15, 0.035, [x + s, 0.62 + i * 0.07, 1.14], 'y', '#b8862f', steel, 12); }
      b.bar([x + 0.9, 0.9, 1.2], [x + 1.75, 0.62, 1.2], 0.07, '#c9402f', steel);
      for (const s of [-end - 0.67, end + 0.67]) b.pipe([[x + s, 0.95, 0.95], [x + s, 0.35, 0.9], [x + s * 0.99, 0.12, 0.78]], 0.03, '#59636c', steel, 6);
    });
  });
  for (const way of [-1, 1]) b.box([0.3, 0.16, 2.1], [x + way * (end + 0.57), 0.8, 0], iron, steel);
}
