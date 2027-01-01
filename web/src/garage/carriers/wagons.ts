import type { Kit, Point, Vec } from '../models/kit';
import { amber, bright, chrome, dark, iron, plastic, red, steel, tail } from '../models/looks';
import { addContainer } from './container';

// The wagons of a train. They look along X, stand on rails at 0, and each is 16.2 m long from buffer to buffer, as `wagonLong` says.

export const wagonKinds = ['container', 'open', 'closed', 'tank', 'cooled', 'cars'] as const;
export type WagonKind = (typeof wagonKinds)[number];
export interface WagonLook {
  kind: WagonKind;
  /** The paint of the wagon itself. */
  paint: string;
  /** The colour of its freight, or null when it is empty. */
  load: string | null;
  /** The sign on its side. */
  number: string;
}
/** The usual paint of each kind. */
export const wagonPaint: Record<WagonKind, string> = { container: '#4a545c', open: '#7c4a35', closed: '#c3cbd1', tank: '#d7dcdf', cooled: '#eef1f2', cars: '#3f5f7d' };

const [half, floor] = [7.5, 1.2];
const radius = 0.46;

export function addWagon(b: Kit, look: WagonLook): void {
  addUnder(b, look);
  builders[look.kind](b, look);
}

function addUnder(b: Kit, { paint, number, kind }: WagonLook): void {
  for (const x of [-5.3, 5.3]) addBogie(b, x);
  // Two long beams that are deeper in the middle, with beams across
  b.mirrored(() => b.profile([[-half, 0.98], [-3.6, 0.94], [-2.8, 0.66], [2.8, 0.66], [3.6, 0.94], [half, 0.98], [half, floor], [-half, floor]], 0.14, kind === 'container' || kind === 'cars' ? paint : iron, steel, 0.02, 1.16));
  for (const x of [-7.35, -3.2, 0, 3.2, 7.35]) b.box([0.3, 0.2, 2.3], [x, 0.98, 0], iron, steel);
  for (const way of [1, -1]) {
    const end = way * half;
    b.mirrored(() => {
      b.rod(0.1, 0.5, [end + way * 0.3, 1.06, 0.87], 'x', '#6d7780', steel, 10);
      b.rod(0.22, 0.05, [end + way * 0.57, 1.06, 0.87], 'x', '#8b959d', steel, 14);
    });
    b.fine(() => {
      b.pipe([[end, 1.02, 0], [end + way * 0.3, 0.98, 0], [end + way * 0.34, 0.8, 0], [end + way * 0.2, 0.76, 0]], 0.045, '#4a525a', steel, 8);
      for (const z of [-0.32, 0.32]) b.pipe([[end, 0.96, z], [end + way * 0.26, 0.86, z], [end + way * 0.24, 0.56, z * 1.1]], 0.028, '#16191d', plastic, 6);
      // A step and a handle for the people who couple the wagons
      b.mirrored(() => { b.box([0.4, 0.04, 0.24], [end - way * 0.28, 0.42, 1.3], '#59636c', steel); b.pipe([[end - way * 0.44, 0.44, 1.32], [end - way * 0.44, 1.02, 1.28]], 0.018, '#59636c', steel, 5); b.pipe([[end - way * 0.1, 0.44, 1.32], [end - way * 0.1, 1.02, 1.28]], 0.018, '#59636c', steel, 5); });
    });
  }
  b.fine(() => {
    // The brake: a cylinder, its rods, an air tank, and the wheel of the hand brake on one side
    b.rod(0.2, 0.7, [-0.9, 0.78, 0.3], 'x', '#59636c', steel, 14);
    b.rod(0.16, 1.1, [1.1, 0.78, -0.35], 'x', '#59636c', steel, 14);
    b.pipe([[-4.4, 0.62, 0], [-1.3, 0.72, 0.3]], 0.025, '#767f86', steel, 5);
    b.pipe([[4.4, 0.62, 0], [-0.5, 0.72, 0.3]], 0.025, '#767f86', steel, 5);
    b.mirrored(() => {
      b.place([2.1, 0.86, 1.26], {}, () => b.turned([[0.17, -0.02], [0.2, 0], [0.17, 0.02]], [0, 0, 0], '#c9402f', steel, 16));
      b.picture({ kind: 'text', text: number, style: 'bare', colours: ['#00000000', '#ffffff'] }, [2.5, 0.17], [-1.2, 1.09, 1.24], [1, 0, 0], [0, 1, 0]);
      for (const x of [-7.2, 7.2]) b.box([0.16, 0.1, 0.02], [x, 1.05, 1.235], '#f4b53f', amber);
    });
  });
}

function addBogie(b: Kit, x: number): void {
  for (const dx of [-0.9, 0.9]) {
    b.rod(0.075, 2, [x + dx, radius, 0], 'z', '#4a525a', steel, 8);
    b.mirrored(() => {
      b.wheel([x + dx, radius, 0.74], () => {
        b.rod(radius, 0.12, [x + dx, radius, 0.77], 'z', '#767f86', { gloss: 0.45, metal: 0.5, rust: 0.7 }, 22);
        b.rod(radius + 0.03, 0.03, [x + dx, radius, 0.69], 'z', '#9aa3aa', { gloss: 0.7, metal: 0.7 }, 22);
        b.fine(() => b.rod(radius - 0.12, 0.02, [x + dx, radius, 0.84], 'z', '#5a4338', steel, 20));
      });
      b.block([0.34, 0.3, 0.2], [x + dx, 0.34, 1.0], '#4a3a33', steel, 0.03);
      b.fine(() => { for (const s of [-0.2, 0.2]) for (let i = 0; i < 3; i++) b.rod(0.065, 0.028, [x + dx + s, 0.56 + i * 0.06, 1.0], 'y', '#8d6a3a', steel, 8); b.block([0.08, 0.28, 0.14], [x + dx - Math.sign(dx) * 0.52, 0.34, 0.78], '#2f363c', steel, 0.02); });
    });
  }
  b.mirrored(() => b.profile([[x - 1.25, 0.64], [x - 0.62, 0.62], [x - 0.4, 0.34], [x + 0.4, 0.34], [x + 0.62, 0.62], [x + 1.25, 0.64], [x + 1.25, 0.82], [x - 1.25, 0.82]], 0.12, '#4a3a33', steel, 0.02, 1.0));
  b.box([0.5, 0.2, 2], [x, 0.66, 0], '#4a3a33', steel);
  b.rod(0.24, 0.2, [x, 0.92, 0], 'y', '#39424b', steel, 14);
}

const builders: Record<WagonKind, (b: Kit, look: WagonLook) => void> = {
  container(b, { load }) {
    b.fine(() => { for (const x of [-6.6, -3.3, 3.3, 6.6]) b.mirrored(() => { b.block([0.34, 0.1, 0.26], [x, floor - 0.04, 1.08], '#59636c', steel, 0.02); b.rod(0.05, 0.1, [x, floor + 0.1, 1.12], 'y', '#f4b53f', steel, 8); }); });
    if (load) addContainer(b, [0, floor + 0.04, 0], load);
  },

  open(b, { paint, load }) {
    const [long, high, wide, thick] = [14.6, 1.75, 2.7, 0.07];
    b.box([long, 0.08, wide], [0, floor, 0], '#4a3a33', steel);
    b.mirrored(() => {
      b.box([long, high, thick], [0, floor, wide / 2], paint, { gloss: 0.2, rust: 1 });
      b.box([long + 0.06, 0.1, 0.16], [0, floor + high - 0.05, wide / 2 + 0.03], paint, { gloss: 0.25, rust: 1 });
      b.fine(() => { for (let i = 0; i <= 12; i++) b.profile([[i * 1.2 - 7.26, floor], [i * 1.2 - 7.14, floor], [i * 1.2 - 7.14, floor + high], [i * 1.2 - 7.26, floor + high]], 0.12, paint, { gloss: 0.2, rust: 1 }, 0, wide / 2 + 0.06); });
      // Two flaps on each side let the freight out
      b.fine(() => { for (const x of [-3, 3]) { b.box([2.1, 0.7, 0.03], [x, floor + 0.14, wide / 2 + 0.05], paint, { gloss: 0.3, rust: 1 }); b.rod(0.03, 2.2, [x, floor + 0.9, wide / 2 + 0.11], 'x', '#767f86', steel, 6); } });
    });
    for (const s of [1, -1]) b.box([thick, high, wide], [s * (long / 2), floor, 0], paint, { gloss: 0.2, rust: 1 });
    if (load) heap(b, load, long - 0.3, wide - 0.14, floor + 0.85, 1.05);
  },

  closed(b, { paint, load }) {
    const [long, high, wide] = [14.7, 2.55, 2.74];
    // Smooth walls that slide, and a round roof
    const arch: Point[] = Array.from({ length: 9 }, (_, i) => { const a = (i / 8) * Math.PI; return [Math.cos(a) * (wide / 2), floor + high + Math.sin(a) * 0.52] as Point; });
    b.facing([[wide / 2, floor], ...arch, [-wide / 2, floor]], long, [long / 2, 0, 0], paint, { gloss: 0.55, metal: 0.25, rust: 0.5 }, 0.03);
    b.mirrored(() => b.fine(() => {
      for (const x of [-7.2, 0, 7.2]) b.box([0.14, high + 0.04, 0.05], [x, floor, wide / 2], '#7e8991', steel);
      for (const x of [-6, -4.8, -3.6, -2.4, -1.2, 1.2, 2.4, 3.6, 4.8, 6]) b.box([0.03, high - 0.2, 0.02], [x, floor + 0.1, wide / 2], '#98a2a9', steel);
      for (const y of [0.02, high - 0.06]) b.box([long, 0.07, 0.07], [0, floor + y, wide / 2 + 0.03], '#59636c', steel);
      for (const x of [-0.5, 0.5]) b.pipe([[x, floor + 0.6, wide / 2 + 0.03], [x, floor + 0.6, wide / 2 + 0.13], [x, floor + 1.4, wide / 2 + 0.13], [x, floor + 1.4, wide / 2 + 0.03]], 0.024, '#c9402f', plastic, 6);
      if (load) b.box([1.5, 0.5, 0.02], [-3, floor + 1.5, wide / 2 + 0.01], load, { gloss: 0.5 });
    }));
  },

  tank(b, { paint, load }) {
    const [long, r, y] = [13.6, 1.34, floor + 1.52];
    b.place([0, y, 0], { y: 90 }, () => b.turned([[0, -long / 2], [0.55, -long / 2 + 0.05], [1.05, -long / 2 + 0.22], [r, -long / 2 + 0.55], [r, long / 2 - 0.55], [1.05, long / 2 - 0.22], [0.55, long / 2 - 0.05], [0, long / 2]], [0, 0, 0], paint, { gloss: 0.6, metal: 0.15, rust: 0.6 }, 28));
    for (const x of [-4.6, 4.6]) b.facing([[1.2, floor - 0.02], [1.1, y - 0.72], [0.5, y - 1.26], [-0.5, y - 1.26], [-1.1, y - 0.72], [-1.2, floor - 0.02]], 0.5, [x + 0.25, 0, 0], iron, steel, 0.02);
    b.fine(() => {
      for (const x of [-4.6, -1.6, 1.6, 4.6]) b.place([x, y, 0], { y: 90 }, () => b.turned([[r + 0.005, -0.05], [r + 0.025, -0.05], [r + 0.025, 0.05], [r + 0.005, 0.05]], [0, 0, 0], '#8b959d', steel, 28));
      // The dome with its lid, a walkway on top, and a ladder
      b.rod(0.36, 0.3, [0, y + r + 0.08, 0], 'y', paint, steel, 18);
      b.rod(0.4, 0.06, [0, y + r + 0.25, 0], 'y', '#767f86', steel, 18);
      for (const s of [-1, 1]) b.box([2.6, 0.04, 0.5], [s * 1.9, y + r + 0.04, 0], '#767f86', steel);
      for (const z of [-0.3, 0.3]) b.pipe([[-3.2, y + r + 0.06, z], [-3.2, y + r + 0.5, z], [3.2, y + r + 0.5, z], [3.2, y + r + 0.06, z]], 0.02, '#c9a12f', plastic, 5);
      for (const z of [-0.2, 0.2]) b.pipe([[7.0, floor, z], [7.0, y + 0.9, z], [6.3, y + r + 0.04, z]], 0.022, '#767f86', steel, 5);
      for (let i = 0; i < 8; i++) b.rod(0.016, 0.4, [7.0, floor + 0.25 + i * 0.3, 0], 'z', '#767f86', steel, 5);
      // The outlet below, and the signs that warn
      b.rod(0.12, 0.5, [0, floor - 0.12, 0], 'y', '#3d78b8', steel, 10);
      b.mirrored(() => {
        b.box([0.02 + 0.5, 0.36, 0.02], [-2.6, y - 0.18, r + 0.01], load ? '#ef8a2c' : '#aab3b9', { gloss: 0.5 });
        b.box([0.5, 0.02, 0.025], [-2.6, y - 0.01, r + 0.012], dark, plastic);
        if (load) b.place([-3.5, y, r + 0.012], { z: 45 }, () => b.box([0.36, 0.36, 0.02], [0, -0.18, 0], load, { gloss: 0.5 }));
      });
    });
  },

  cooled(b, { paint, load }) {
    const [long, high, wide] = [14.4, 2.75, 2.7];
    b.block([long, high, wide], [-0.1, floor, 0], paint, { gloss: 0.6, rust: 0.3 }, 0.08);
    b.box([long + 0.04, 0.12, wide + 0.04], [-0.1, floor, 0], '#59636c', steel);
    b.fine(() => {
      // The machine that cools, with its grille and a green lamp when it works
      b.block([0.36, 1.5, 2], [7.24, floor + 1.05, 0], '#d9dfe3', plastic, 0.05);
      for (let i = 0; i < 7; i++) b.box([0.03, 0.05, 1.5], [7.44, floor + 1.25 + i * 0.13, 0], '#59636c', steel);
      b.ball([0.1, 0.1, 0.1], [7.44, floor + 2.35, 0.8], '#27c36a', load ? { gloss: 1, glow: '#2bff88', glowPower: 0.9 } : { gloss: 1 });
      b.mirrored(() => {
        b.box([2.5, 2.2, 0.03], [0, floor + 0.25, wide / 2], '#dfe5e8', { gloss: 0.6 });
        for (const x of [-1.25, 0, 1.25]) b.box([0.02, 2.2, 0.035], [x, floor + 0.25, wide / 2 + 0.005], '#8b959d', steel);
        for (const x of [-0.3, 0.3]) b.rod(0.022, 2.1, [x, floor + 1.35, wide / 2 + 0.05], 'y', bright, chrome, 6);
        b.box([long, 0.2, 0.012], [-0.1, floor + 2.3, wide / 2 + 0.002], '#3d9fd0', { gloss: 0.6 });
        if (load) b.box([1.5, 0.5, 0.02], [-4, floor + 1.3, wide / 2 + 0.01], load, { gloss: 0.5 });
      });
    });
  },

  cars(b, { paint, load }) {
    const upper = floor + 1.92;
    for (const y of [floor - 0.02, upper]) b.box([15, 0.1, 2.6], [0, y, 0], y === upper ? '#59636c' : iron, steel);
    b.mirrored(() => {
      for (const x of [-7.3, -3.7, 0, 3.7, 7.3]) b.box([0.16, 1.96, 0.1], [x, floor, 1.32], paint, { gloss: 0.4, rust: 0.8 });
      b.box([15, 0.24, 0.08], [0, upper - 0.1, 1.34], paint, { gloss: 0.5, rust: 0.6 });
      b.fine(() => { for (const y of [0.35, 0.6]) b.pipe([[-7.4, upper + y, 1.33], [7.4, upper + y, 1.33]], 0.02, '#c9a12f', plastic, 5); for (const x of [-7.4, -4.9, -2.45, 0, 2.45, 4.9, 7.4]) b.rod(0.022, 0.6, [x, upper + 0.38, 1.33], 'y', '#c9a12f', plastic, 5); });
    });
    if (!load) return;
    const tones = [load, '#d9dde0', '#2f3a44', '#8a2c22'];
    for (const [deck, y] of [floor + 0.08, upper + 0.1].entries()) for (let i = 0; i < 3; i++) addCar(b, [-4.9 + i * 4.9, y, 0], tones[(i + deck * 2) % tones.length]!);
  },
};

/** A small car on a wagon. */
function addCar(b: Kit, [x, y, z]: Vec, colour: string): void {
  const paint = { gloss: 0.85, dirt: 0.2 };
  b.profile([[2.05, 0.3], [2.1, 0.62], [1.95, 0.78], [0.95, 0.9], [0.35, 1.38], [-1.05, 1.42], [-1.75, 0.95], [-2.05, 0.9], [-2.1, 0.34], [-1.9, 0.24], [1.9, 0.24]].map(([a, h]): Point => [x + a!, y + h!]), 1.72, colour, paint, 0.08, z);
  // On the map, six cars with round wheels would be half of the wagon.
  if (b.isSmall) for (const dx of [-1.28, 1.3]) b.box([0.52, 0.5, 1.76], [x + dx, y + 0.02, z], '#1d2125', { gloss: 0.15 });
  else for (const dx of [-1.28, 1.3]) for (const s of [1, -1]) { b.rod(0.31, 0.2, [x + dx, y + 0.31, z + s * 0.78], 'z', '#1d2125', { gloss: 0.15 }, 14); b.fine(() => b.rod(0.19, 0.22, [x + dx, y + 0.31, z + s * 0.79], 'z', '#aab2b8', chrome, 12)); }
  for (const s of [1, -1]) b.faces([s > 0 ? [[x - 1.45, y + 0.95, z + 0.868], [x + 0.72, y + 0.95, z + 0.868], [x + 0.28, y + 1.32, z + 0.868], [x - 1.0, y + 1.35, z + 0.868]] : [[x + 0.72, y + 0.95, z - 0.868], [x - 1.45, y + 0.95, z - 0.868], [x - 1.0, y + 1.35, z - 0.868], [x + 0.28, y + 1.32, z - 0.868]]], '#14202a', { gloss: 1 });
  b.faces([[[x + 0.98, y + 0.94, z + 0.74], [x + 0.98, y + 0.94, z - 0.74], [x + 0.42, y + 1.37, z - 0.66], [x + 0.42, y + 1.37, z + 0.66]], [[x - 1.76, y + 0.98, z - 0.72], [x - 1.76, y + 0.98, z + 0.72], [x - 1.12, y + 1.41, z + 0.64], [x - 1.12, y + 1.41, z - 0.64]]], '#14202a', { gloss: 1 });
  b.fine(() => { for (const s of [1, -1]) { b.box([0.05, 0.12, 0.34], [x + 2.08, y + 0.58, z + s * 0.6], bright, chrome); b.box([0.05, 0.12, 0.3], [x - 2.08, y + 0.66, z + s * 0.62], red, tail); } });
}

/** Coal, gravel or scrap with small hills. */
function heap(b: Kit, colour: string, long: number, wide: number, y: number, high: number): void {
  const [n, m] = b.isSmall ? [8, 2] : [22, 6];
  const at = (i: number, k: number): Vec => {
    const [u, v] = [i / n, k / m];
    const edge = Math.min(1, Math.min(u, 1 - u) * 7) * Math.sin(Math.PI * v) ** 0.6;
    const bumps = 0.72 + 0.2 * Math.sin(u * 21 + v * 3) + 0.08 * Math.sin(u * 47 + v * 11);
    return [(u - 0.5) * long, y + edge * bumps * high, (v - 0.5) * wide];
  };
  b.faces(Array.from({ length: n * m }, (_, i) => { const [a, c] = [i % n, Math.floor(i / n)]; return [at(a, c + 1), at(a + 1, c + 1), at(a + 1, c), at(a, c)] as [Vec, Vec, Vec, Vec]; }), colour, { gloss: 0.08, dirt: 0 });
}
