import type { Kit, Point, Vec } from '../models/kit';
import { bright, chrome, dark, iron, plastic, red, steel, tail, white } from '../models/looks';
import { type CarrierLook, carrierParts, inkAt } from './look';
import { addBogie, collector, insulator, lampAt } from './rail';
import { darkWindow } from './window';

// Two more locomotives: an old one with a diesel engine and a round face, and a large one with six axles for the heaviest trains.

const parts = carrierParts.train;
const clear = '#00000000';
/** X of a slanted front at a height. */
const frontOf = (nose: readonly Point[]) => (y: number): number => { const i = Math.max(1, nose.findIndex(([, h]) => h >= y)); const [[ax, ay], [bx, by]] = [nose[i - 1]!, nose[i]!]; return ax + ((bx - ax) * (y - ay)) / (by - ay); };

/** Buffers, hook and hoses at an end that looks along X. */
function addCoupling(b: Kit, end: number): void {
  b.mirrored(() => {
    b.block([0.3, 0.42, 0.42], [end - 0.12, 0.86, 0.87], iron, steel, 0.04);
    b.rod(0.13, 0.42, [end + 0.16, 1.06, 0.87], 'x', '#6d7780', steel, 12);
    b.rod(0.24, 0.06, [end + 0.38, 1.06, 0.87], 'x', '#8b959d', steel, 16);
  });
  b.part(parts.couplings, () => {
    b.block([0.34, 0.24, 0.16], [end - 0.02, 0.94, 0], iron, steel, 0.03);
    b.fine(() => {
      b.pipe([[end + 0.14, 1.06, 0], [end + 0.3, 1.0, 0], [end + 0.28, 0.86, 0], [end + 0.16, 0.84, 0]], 0.045, '#4a525a', steel, 8);
      for (const z of [-0.3, 0.3]) b.pipe([[end - 0.04, 0.98, z], [end + 0.22, 0.9, z], [end + 0.2, 0.6, z * 1.1], [end + 0.06, 0.5, z * 1.2]], 0.03, '#16191d', plastic, 6);
    });
  });
}

/** The old one: 16.6 m long, with a loud engine and a chimney that is never clean. */
export function addDiesel(b: Kit, look: CarrierLook): void {
  const nose: Point[] = [[7.72, 1.1], [7.98, 1.4], [8.02, 2.0], [7.9, 2.5], [7.62, 2.66], [7.05, 3.55], [6.7, 3.82]];
  const [half, frontAt] = [1.42, frontOf(nose)];
  b.anchor(parts.motors, [0.6, 2.5, 1.5]).anchor(parts.transformer, [0, 0.5, 1.35]).anchor(parts.brakes, [-3.6, 0.55, 1.3]).anchor(parts.wheels, [-5.9, 0.62, 1.3]).anchor(parts.collector, [-2.6, 4.4, 0.3]).anchor(parts.couplings, [8.3, 1.0, 0.1]);
  b.profile([...nose, ...nose.map(([x, y]): Point => [-x, y]).reverse()], half * 2, ...b.paint(), 0.2);
  b.facing([[1.36, 3.6], [1.2, 3.94], [0.8, 4.14], [-0.8, 4.14], [-1.2, 3.94], [-1.36, 3.6]], 13.3, [6.65, 0, 0], '#a7aeb2', { gloss: 0.3, dirt: 1 }, 0.05);
  b.block([15.5, 0.32, 2.76], [0, 0.86, 0], iron, steel, 0.05);
  for (const turn of [0, 180]) b.place([0, 0, 0], { y: turn }, () => {
    const pane = (y: number, z: number): Vec => [frontAt(y) + 0.012, y, z];
    for (const side of [1, -1]) {
      const [l, r] = side > 0 ? [1.2, 0.07] : [-0.07, -1.2];
      darkWindow(b, [pane(2.74, l), pane(2.74, r), pane(3.46, r * 0.95), pane(3.46, l * 0.95)], [0.06, 0.06, 0.06, 0.06]);
      b.fine(() => b.bar([frontAt(2.74) + 0.05, 2.74, side * 0.6], [frontAt(3.25) + 0.05, 3.25, side * 0.3], 0.024, '#14181c', plastic));
    }
    // Large round lamps with rings of chrome, the third one above the windows
    b.mirrored(() => { b.rod(0.24, 0.1, [7.98, 1.72, 0.92], 'x', bright, chrome, 20); lampAt(b, [8.05, 1.72, 0.92], 0.17); b.rod(0.09, 0.08, [8.0, 1.34, 0.92], 'x', red, tail, 12); });
    b.block([0.5, 0.34, 0.5], [6.86, 3.78, 0], ...b.paint(0.05), 0.1);
    lampAt(b, [7.13, 3.95, 0], 0.14);
    b.fine(() => {
      for (const z of [-0.55, 0.55]) b.pipe([[7.98, 2.52, z], [8.1, 2.56, z], [8.1, 2.56, z * 0.3], [7.98, 2.52, z * 0.3]], 0.02, bright, chrome, 6);
      b.block([0.06, 0.9, 1.6], [8.0, 1.24, 0], ...b.paint(0.12), 0.02);
      // Two trumpets
      for (const z of [-0.14, 0.14]) { b.rod(0.03, 0.6, [6.5, 4.3, z], 'x', '#d9b65a', chrome, 8); b.rod(0.1, 0.16, [6.86, 4.3, z], 'x', '#d9b65a', chrome, 12, 0.03); }
    });
    b.facing([[-1.28, 0.2], [1.28, 0.2], [1.15, 0.72], [-1.15, 0.72]], 0.06, [7.95, 0, 0], '#8c2f27', steel, 0, 8);
    b.picture({ kind: 'text', text: look.registration, style: 'plate', colours: ['#22282e', '#ffffff'] }, [0.95, 0.19], [8.06, 2.16, 0], [0, 0, -1], [-0.06, 1, 0]);
    addCoupling(b, 8.0);
    b.mirrored(() => {
      darkWindow(b, [[5.62, 2.62, half + 0.012], [6.5, 2.62, half + 0.012], [6.42, 3.36, half + 0.012], [5.62, 3.36, half + 0.012]], [0.06, 0.06, 0.06, 0.06]);
      darkWindow(b, [[4.72, 2.55, half + 0.012], [5.2, 2.55, half + 0.012], [5.2, 3.3, half + 0.012], [4.72, 3.3, half + 0.012]], [0.05, 0.05, 0.05, 0.05]);
      b.fine(() => {
        for (const x of [4.6, 5.32]) { b.box([0.02, 2.3, 0.02], [x, 1.16, half - 0.005], '#1c2228', plastic); b.pipe([[x, 1.3, half + 0.07], [x, 2.5, half + 0.07]], 0.022, bright, chrome, 6); }
        for (const y of [0.25, 0.55]) b.box([0.5, 0.04, 0.22], [4.96, y, half - 0.12], '#59636c', steel);
        for (const dx of [-0.22, 0.22]) b.box([0.05, 0.9, 0.05], [4.96 + dx, 0.1, half - 0.12], iron, steel);
      });
    });
  });
  b.mirrored(() => {
    const z = half + 0.012;
    // Round windows with rings, and louvres beside the engine
    for (const x of [-3.6, -1.9, 1.9, 3.6]) { b.rod(0.31, 0.03, [x, 2.98, z], 'z', bright, chrome, 22); b.rod(0.24, 0.045, [x, 2.98, z], 'z', '#14202a', { gloss: 1 }, 20); }
    b.part(parts.motors, () => { b.box([2.5, 1.15, 0.03], [0, 2.36, z - 0.01], '#1b2126', plastic); b.fine(() => { for (let i = 0; i < 10; i++) b.box([2.4, 0.05, 0.03], [0, 2.41 + i * 0.107, z + 0.012], '#8d979e', steel, { x: -28 }); }); });
    b.fine(() => { for (const x of [-4.2, -2.7, 2.7, 4.2]) b.box([0.015, 2.2, 0.012], [x, 1.2, z - 0.006], '#39424a', { gloss: 0.2 }); b.box([0.34, 0.16, 0.02], [-4.0, 1.42, z], '#c9ae62', chrome); });
    b.picture({ kind: 'text', text: look.company, style: 'bare', colours: [clear, inkAt(look, 0, 1.62, 5, 0.5, look.scheme === 'plain' ? '#ffffff' : look.second)] }, [5.4, 0.68], [0, 1.62, z + 0.012], [1, 0, 0], [0, 1, 0]);
    if (look.name) b.picture({ kind: 'text', text: look.name, style: 'plate', colours: ['#a5282a', '#ffffff'] }, [1.3, 0.24], [-4.0, 1.9, z + 0.012], [1, 0, 0], [0, 1, 0]);
  });
  // The roof: a fan, a silencer, and two pipes with soot around them
  b.part(parts.collector, () => {
    b.rod(0.98, 0.2, [-2.6, 4.2, 0], 'y', '#6b757c', steel, 26);
    b.rod(0.86, 0.06, [-2.6, 4.3, 0], 'y', '#20262b', steel, 26);
    b.fine(() => { for (let i = 0; i < 6; i++) b.box([1.64, 0.03, 0.14], [-2.6, 4.34, 0], '#59636b', steel, { y: i * 30, x: 14 }); });
  });
  b.part(parts.motors, () => {
    b.block([2.6, 0.34, 1.1], [1.1, 4.1, 0], '#4d555b', steel, 0.08);
    for (const x of [0.6, 1.6]) { b.rod(0.17, 0.5, [x, 4.6, 0], 'y', '#2b2f33', steel, 14); b.rod(0.13, 0.02, [x, 4.86, 0], 'y', '#0d0f11', steel, 14); }
    b.hidden(() => { b.block([4.4, 1.5, 1.2], [0, 1.2, 0], '#4b8a5a', steel, 0.1); for (let i = 0; i < 6; i++) b.mirrored(() => b.rod(0.16, 0.5, [-1.75 + i * 0.7, 2.8, 0.3], 'y', '#8b959d', steel, 10)); });
  });
  b.fine(() => { b.box([5.4, 0.03, 0.5], [3.9, 4.15, 0], '#7f8990', steel); for (const x of [3.6, 5.4]) b.rod(0.22, 0.08, [x, 4.16, 0.5], 'y', '#8b959d', steel, 14); });
  // The tank for diesel, with its cap and its gauge
  b.part(parts.transformer, () => {
    b.block([3.1, 0.72, 2.5], [0, 0.18, 0], '#59636c', steel, 0.14);
    b.fine(() => b.mirrored(() => { b.rod(0.1, 0.08, [1.2, 0.72, 1.28], 'z', '#c9402f', plastic, 12); b.box([0.1, 0.42, 0.02], [-1.2, 0.32, 1.26], bright, chrome); }));
  });
  for (const x of [-4.55, 4.55]) addBogie(b, x);
}

/** The large one: six axles, a hard nose, and lamps like a thin line. */
export function addHeavy(b: Kit, look: CarrierLook): void {
  const nose: Point[] = [[9.02, 1.08], [9.3, 1.35], [9.32, 2.2], [8.86, 2.62], [8.02, 3.86], [7.6, 4.02]];
  const [half, frontAt] = [1.5, frontOf(nose)];
  b.anchor(parts.motors, [5.2, 0.7, 1.35]).anchor(parts.transformer, [0, 0.55, 1.35]).anchor(parts.brakes, [-3.6, 0.55, 1.3]).anchor(parts.wheels, [-7.2, 0.62, 1.3]).anchor(parts.collector, [-5.9, 5.2, 0.4]).anchor(parts.couplings, [9.55, 1.0, 0.1]);
  b.profile([...nose, ...nose.map(([x, y]): Point => [-x, y]).reverse()], half * 2, ...b.paint(), 0.08);
  b.facing([[1.44, 3.84], [1.18, 4.16], [-1.18, 4.16], [-1.44, 3.84]], 15, [7.5, 0, 0], '#8f999f', { gloss: 0.35, dirt: 1 }, 0.04);
  b.block([18.2, 0.34, 2.9], [0, 0.84, 0], iron, steel, 0.05);
  for (const turn of [0, 180]) b.place([0, 0, 0], { y: turn }, () => {
    const pane = (y: number, z: number): Vec => [frontAt(y) + 0.012, y, z];
    // One dark face with the window in it
    b.faces([[[frontAt(2.64) + 0.006, 2.64, 1.44], [frontAt(2.64) + 0.006, 2.64, -1.44], [frontAt(3.84) + 0.006, 3.84, -1.34], [frontAt(3.84) + 0.006, 3.84, 1.34]]], '#1a2026', { gloss: 0.7 });
    darkWindow(b, [pane(2.84, 1.28), pane(2.84, -1.28), pane(3.66, -1.18), pane(3.66, 1.18)], [0.03, 0.03, 0.03, 0.03]);
    b.fine(() => b.bar([frontAt(2.84) + 0.05, 2.84, 0], [frontAt(3.45) + 0.05, 3.45, 0.5], 0.03, '#14181c', plastic));
    // Thin lines of light, white above and red below
    b.mirrored(() => {
      b.box([0.05, 0.09, 0.9], [9.31, 2.02, 0.92], bright, white);
      b.box([0.05, 0.06, 0.9], [9.31, 1.88, 0.92], red, tail);
      b.box([0.05, 0.3, 0.09], [9.31, 1.72, 1.36], bright, white);
      b.lamp([9.44, 2.04, 0.92], 1.3, '#f3f6ff');
    });
    b.box([0.05, 0.06, 1.3], [frontAt(3.9) + 0.06, 3.88, 0], bright, white);
    b.lamp([frontAt(3.9) + 0.16, 3.9, 0], 0.9, '#f3f6ff');
    // The nose that takes a hit, and a plough
    b.block([0.16, 0.5, 2.1], [9.3, 1.3, 0], '#2b3238', plastic, 0.05);
    b.fine(() => { for (let i = 0; i < 4; i++) b.box([0.03, 0.05, 1.9], [9.39, 1.36 + i * 0.1, 0], '#59636c', steel); });
    b.facing([[-1.36, 0.14], [1.36, 0.14], [1.24, 0.74], [-1.24, 0.74]], 0.06, [9.2, 0, 0], '#2b3238', steel, 0, 10);
    b.fine(() => { for (const z of [-1, -0.5, 0, 0.5, 1]) b.box([0.03, 0.42, 0.16], [9.25, 0.22, z], '#e0aa28', plastic); });
    b.picture({ kind: 'text', text: look.registration, style: 'bare', colours: [clear, '#ffffff'] }, [0.9, 0.17], [frontAt(2.72) + 0.02, 2.73, 0], [0, 0, -1], [-0.56, 0.83, 0]);
    addCoupling(b, 9.35);
    b.mirrored(() => {
      darkWindow(b, [[7.2, 2.56, half + 0.012], [8.3, 2.56, half + 0.012], [7.72, 3.46, half + 0.012], [7.2, 3.46, half + 0.012]], [0.05, 0.05, 0.05, 0.05]);
      darkWindow(b, [[6.34, 2.5, half + 0.012], [6.84, 2.5, half + 0.012], [6.84, 3.4, half + 0.012], [6.34, 3.4, half + 0.012]], [0.05, 0.05, 0.05, 0.05]);
      b.fine(() => {
        for (const x of [6.22, 6.96]) { b.box([0.02, 2.4, 0.02], [x, 1.16, half - 0.005], '#1c2228', plastic); b.pipe([[x, 1.3, half + 0.07], [x, 2.5, half + 0.07]], 0.022, bright, chrome, 6); }
        for (const y of [0.25, 0.55]) b.box([0.5, 0.04, 0.22], [6.59, y, half - 0.1], '#59636c', steel);
        b.block([0.26, 0.09, 0.1], [7.95, 3.5, half + 0.06], dark, plastic, 0.02);
      });
    });
  });
  b.mirrored(() => {
    const z = half + 0.012;
    // Ribs that make the thin wall stiff, and a long grille below the roof
    b.fine(() => { for (let i = 0; i < 9; i++) b.box([11.6, 0.045, 0.025], [0, 1.5 + i * 0.2, z - 0.008], ...b.paint(0.1)); });
    b.box([11, 0.42, 0.03], [0, 3.36, z - 0.01], '#1b2126', plastic);
    b.fine(() => { for (let i = 0; i < 34; i++) b.box([0.05, 0.4, 0.035], [-5.4 + i * 0.327, 3.37, z + 0.008], '#767f86', steel); });
    b.picture({ kind: 'text', text: look.company, style: 'bare', colours: [clear, inkAt(look, 0, 2.3, 8, 0.9, look.scheme === 'plain' ? '#ffffff' : look.second)] }, [8.6, 1.1], [0, 2.3, z + 0.03], [1, 0, 0], [0, 1, 0]);
    b.picture({ kind: 'text', text: look.registration, style: 'bare', colours: [clear, inkAt(look, 5.3, 1.34, 1.2, 0.2)] }, [1.25, 0.22], [5.3, 1.34, z + 0.03], [1, 0, 0], [0, 1, 0]);
    if (look.name) b.picture({ kind: 'text', text: look.name, style: 'plate', colours: ['#a5282a', '#ffffff'] }, [1.5, 0.26], [-5.9, 2.9, z + 0.03], [1, 0, 0], [0, 1, 0]);
  });
  for (const x of [-3.2, 0, 3.2]) b.block([2.5, 0.3, 1.9], [x, 4.14, 0], '#767f86', steel, 0.05);
  b.fine(() => {
    for (const x of [-3.8, -2.6, -0.6, 0.6, 2.6, 3.8]) { b.rod(0.4, 0.05, [x, 4.47, 0], 'y', '#262c32', steel, 20); for (let i = 0; i < 4; i++) b.box([0.76, 0.02, 0.04], [x, 4.5, 0], '#5c666e', steel, { y: i * 45 }); }
    for (const x of [-4.8, 4.8]) insulator(b, [x, 4.12, 0.62]);
    b.pipe([[-6.2, 4.48, 0.62], [6.2, 4.48, 0.62]], 0.03, '#b98a4a', chrome, 6);
  });
  b.part(parts.collector, () => { collector(b, 6.0, 1, true); collector(b, -6.0, -1, false); });
  b.part(parts.transformer, () => {
    b.block([4.2, 0.8, 2.6], [0, 0.14, 0], '#59636c', steel, 0.08);
    b.fine(() => { for (let i = 0; i < 9; i++) b.mirrored(() => b.box([0.05, 0.62, 0.05], [-1.8 + i * 0.45, 0.22, 1.31], '#3c444b', steel)); });
  });
  for (const x of [-5.25, 5.25]) addBogie(b, x, [-1.85, 0, 1.85]);
}
