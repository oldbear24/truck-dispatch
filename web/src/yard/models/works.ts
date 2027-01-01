import type { Builder, Point, Vec } from './kit';
import { barrel, lampPost, matt, pallet, pane, roofUnit, solarRoof, tyreStack, wallLamp } from './props';

// The own workshop for trains, planes and boats, and what loads them, in three levels. The front is at 0 along Z, to the rails, the apron or the
// water. A workshop takes 34 by 26 m, and a carrier stands inside. What loads takes 30 by 12 m.

export type LandKind = 'train' | 'plane' | 'boat';
export type WorksLevel = 1 | 2 | 3;
export const worksSize = { wide: 34, deep: 26 } as const;
export const loaderSize = { wide: 30, deep: 12 } as const;
/** Where the middle of a carrier stands inside, and how it is turned, in degrees. A boat stays in the water before the hall. */
export const standIn: Record<LandKind, { x: number; z: number; turn: number }> = { train: { x: 0, z: -7.2, turn: 0 }, plane: { x: 0, z: -12.4, turn: -90 }, boat: { x: 0, z: 6.4, turn: 0 } };

const coat = { gloss: 0.4 };
const plain = { gloss: 0.2 };
const tin = { gloss: 0.45, metal: 0.25 };
const warm = { gloss: 0.5, glow: '#ffe2ad', glowPower: 0.8 };
const orange = '#e8683a';
const yellow = '#ffb81c';

function floor(b: Builder, colour = '#8d9397'): void {
  b.block([worksSize.wide, 0.4, worksSize.deep], [0, -0.38, -worksSize.deep / 2], colour, matt, 0.04);
}

interface Hall { x?: number; w: number; d: number; h: number; back: number; wall: string; look?: object; /** Open at both ends, for rails, or only in front. */ open: 'ends' | 'front'; door: readonly [wide: number, high: number]; /** Where the opening is, along Z for the ends. */ at?: number }
/** Four walls with thickness and a wide opening, so that one sees inside. */
function shell(b: Builder, { x = 0, w, d, h, back, wall, look = plain, open, door: [dw, dh], at = 0 }: Hall): void {
  const [z0, z1, t] = [back, back + d, 0.32];
  const middle = (z0 + z1) / 2;
  b.box([w, h, t], [x, 0, z0 + t / 2], wall, look);
  if (open === 'ends') {
    b.box([w, h, t], [x, 0, z1 - t / 2], wall, look);
    for (const s of [1, -1]) {
      const px = x + s * (w / 2 - t / 2);
      const [before, behind] = [at + dw / 2, at - dw / 2];
      b.box([t, h, z1 - before], [px, 0, (z1 + before) / 2], wall, look);
      b.box([t, h, behind - z0], [px, 0, (behind + z0) / 2], wall, look);
      b.box([t, h - dh, dw], [px, dh, at], wall, look);
      b.box([t + 0.12, 0.3, dw + 0.5], [px, dh, at], '#39424c', matt);
    }
  } else {
    for (const s of [1, -1]) {
      b.box([t, h, d], [x + s * (w / 2 - t / 2), 0, middle], wall, look);
      b.box([(w - dw) / 2, h, t], [x + s * (dw / 2 + (w - dw) / 4), 0, z1 - t / 2], wall, look);
    }
    b.box([dw, h - dh, t], [x, dh, z1 - t / 2], wall, look);
    b.box([dw + 0.5, 0.3, t + 0.12], [x, dh, z1 - t / 2], '#39424c', matt);
  }
  b.box([w - 0.6, 0.03, d - 0.6], [x, 0.02, middle], '#a7adb0', { gloss: 0.3 });
  // Lamps below the roof, which light the hall
  for (let i = -1; i <= 1; i++) for (const z of [middle - d / 4, middle + d / 4]) b.box([w / 6, 0.08, 0.34], [x + (i * w) / 3.4, h - 0.35, z], '#fff4d8', warm);
  b.lightOnGround([x, middle], [w * 0.9, d * 0.9], '#ffdca0', 0.35, 0.06);
}

/** A round roof over the width. */
function roundRoof(b: Builder, w: number, d: number, h: number, back: number, rise: number, colour: string): void {
  const steps = 12;
  const at = (i: number): Point => { const a = (i / steps) * Math.PI; return [-Math.cos(a) * (w / 2 + 0.3), h + Math.sin(a) * rise]; };
  const outer = Array.from({ length: steps + 1 }, (_, i) => at(i));
  b.profile([...outer, ...outer.toReversed().map(([x, y]): Point => [x * 0.985, y - 0.22])], d + 0.5, colour, tin, 0, back + d / 2);
  // The wall below it at both ends
  for (const z of [back + 0.16]) b.profile([[-w / 2, h - 0.02], ...outer.slice(1, -1).map(([x, y]): Point => [x * 0.97, y - 0.2]), [w / 2, h - 0.02]], 0.3, '#c9d0d5', tin, 0, z);
  for (let i = 1; i < 6; i++) b.profile([...outer, ...outer.toReversed().map(([x, y]): Point => [x * 0.999, y - 0.02])].map(([x, y]): Point => [x * 1.004, y + 0.04]), 0.14, '#aab3b9', tin, 0, back + (d * i) / 6);
}

/** Teeth with glass to the north, as old factories have them. */
function sawRoof(b: Builder, w: number, d: number, h: number, back: number, colour: string): void {
  const teeth = Math.round(w / 6.5);
  const wide = w / teeth;
  for (let i = 0; i < teeth; i++) {
    const x = -w / 2 + i * wide;
    b.profile([[x, h], [x + wide, h], [x + 0.35, h + 2.1]], d + 0.3, colour, plain, 0.02, back + d / 2);
    b.box([0.08, 1.55, d - 1], [x + 0.22, h + 0.32, back + d / 2], '#cfe4ee', { gloss: 0.9, glow: '#ffe2ad', glowPower: 0.35 }, { z: -9 });
  }
}

function flatRoof(b: Builder, w: number, d: number, h: number, back: number, edge: string): void {
  b.box([w, 0.16, d], [0, h, back + d / 2], '#87929b', matt);
  for (const s of [1, -1]) { b.box([w + 0.3, 0.6, 0.3], [0, h - 0.1, back + d / 2 + s * (d / 2)], edge, coat); b.box([0.3, 0.6, d + 0.3], [s * (w / 2), h - 0.1, back + d / 2], edge, coat); }
}

/** A wrench in a circle, as at the workshop of the trucks. */
function sign(b: Builder, [x, y, z]: Vec, size: number): void {
  b.rod(size, 0.14, [x, y, z], 'z', '#ffffff', { gloss: 0.4, glow: '#ffffff', glowPower: 0.25 }, 20);
  b.rod(size * 0.88, 0.05, [x, y, z + 0.07], 'z', '#2f3943', { gloss: 0.4 }, 20);
  b.place([x, y, z + 0.1], { z: 45 }, () => { b.box([0.2 * size, 0.9 * size, 0.06], [0, -0.45 * size, 0], yellow, { gloss: 0.4, glow: yellow, glowPower: 0.5 }); for (const end of [1, -1]) for (const side of [1, -1]) b.box([0.17 * size, 0.34 * size, 0.06], [side * 0.17 * size, end * 0.52 * size - 0.17 * size, 0], yellow, { gloss: 0.4, glow: yellow, glowPower: 0.5 }); });
}

/** A beam with a hook that goes across the hall. */
function beamCrane(b: Builder, w: number, y: number, z: number, d: number, at = 0.2): void {
  for (const s of [1, -1]) b.box([w - 1, 0.35, 0.3], [0, y - 0.35, z + s * (d / 2 - 0.5)], '#59636c', matt);
  b.box([0.7, 0.6, d - 0.8], [w * at, y, z], yellow, coat);
  b.block([1, 0.7, 1], [w * at, y - 0.5, z + d * 0.12], '#39424c', coat, 0.05);
  b.box([0.05, 2, 0.05], [w * at, y - 2.5, z + d * 0.12], '#20262c', matt);
  b.box([0.3, 0.34, 0.16], [w * at, y - 2.8, z + d * 0.12], yellow, coat);
}

/** Two rails on their sleepers, along X. */
export function rails(b: Builder, x0: number, x1: number, z: number): void {
  for (let x = x0 + 0.4; x < x1; x += 0.9) b.box([0.26, 0.05, 2.5], [x, 0.01, z], '#6b5a4c', matt);
  for (const s of [-0.72, 0.72]) b.box([x1 - x0, 0.14, 0.09], [(x0 + x1) / 2, 0.03, z + s], '#8b959d', { gloss: 0.6, metal: 0.5 });
}
function wheelset(b: Builder, x: number, z: number, turn: number): void {
  b.place([x, 0.62, z], { y: turn }, () => { b.rod(0.09, 2, [0, 0, 0], 'z', '#59636c', tin, 10); for (const s of [-0.72, 0.72]) { b.rod(0.6, 0.12, [0, 0, s], 'z', '#767f86', tin, 22); b.rod(0.45, 0.14, [0, 0, s], 'z', '#a5342a', plain, 20); } });
}
function bench(b: Builder, x: number, z: number, turn = 0): void {
  b.place([x, 0, z], { y: turn }, () => { b.block([2.6, 0.12, 0.8], [0, 0.85, 0], '#8a633f', matt, 0.02); for (const s of [-1.1, 1.1]) b.box([0.12, 0.85, 0.7], [s, 0, 0], '#39424c', matt); b.block([0.7, 1.5, 0.5], [1.9, 0, 0], '#c9402f', coat, 0.04); for (let i = 0; i < 4; i++) b.box([0.5, 0.05, 0.04], [1.9, 0.3 + i * 0.3, 0.26], '#e3e9ee', tin); b.box([0.3, 0.22, 0.2], [-0.6, 0.97, 0], '#3d78b8', coat); });
}

const works: Record<LandKind, Record<WorksLevel, (b: Builder) => void>> = {
  train: {
    1: (b) => {
      rails(b, -17, 17, -7.2);
      shell(b, { w: 25, d: 9.5, h: 6.2, back: -12, wall: '#b6c0c6', look: tin, open: 'ends', door: [5.4, 5.4], at: -7.2 });
      b.profile([[-12.8, 6.1], [12.8, 6.1], [12.8, 6.3], [0, 7.5], [-12.8, 6.3]].map(([x, y]): Point => [x!, y!]), 9.9, '#8a949b', tin, 0, -7.25);
      for (let x = -11.5; x < 12; x += 1.15) b.box([0.08, 6, 0.05], [x, 0.1, -2.45], '#a3adb3', tin);
      sign(b, [0, 4.6, -2.34], 0.85);
      wheelset(b, -9, -18, 20); wheelset(b, -6.5, -19, 65); wheelset(b, -11, -21, 100);
      bench(b, 5, -15, 180); barrel(b, [9, 0, -14.5], '#3d78b8'); barrel(b, [9.8, 0, -15], '#c9402f'); tyreStack(b, [12, 0, -16], 2);
    },
    2: (b) => {
      rails(b, -17, 17, -7.2); rails(b, -17, 15, -13.6);
      shell(b, { w: 30, d: 17, h: 7.4, back: -19.5, wall: '#b06a4c', open: 'ends', door: [12.2, 5.8], at: -10.4 });
      sawRoof(b, 30, 17, 7.4, -19.5, '#5b6873');
      for (let i = 0; i < 6; i++) { pane(b, [-12 + i * 4.8, 2.2, -2.47], [2.4, 3.2], 0.6); b.box([0.5, 7.3, 0.3], [-14.4 + i * 4.8, 0, -2.44], '#9a5a40', plain); }
      beamCrane(b, 30, 6.1, -11, 16, 0.24);
      sign(b, [0, 8.1, -2.5], 1.15);
      b.rod(0.55, 12, [12.6, 6, -21], 'y', '#a2573f', plain, 14, 0.42);
      wheelset(b, -12, -22.5, 90); wheelset(b, -10.4, -22.5, 90); wheelset(b, -8.8, -22.5, 90); bench(b, 2, -17.8); wallLamp(b, [-15.4, 5, -2.4], 6);
    },
    3: (b) => {
      rails(b, -17, 17, -7.2); rails(b, -17, 17, -13.6);
      shell(b, { w: 33, d: 21, h: 8.6, back: -23.5, wall: '#e8ecef', look: coat, open: 'ends', door: [12.4, 6.2], at: -10.4 });
      flatRoof(b, 33, 21, 8.6, -23.5, orange);
      b.box([31.6, 1.7, 0.1], [0, 5.6, -2.46], '#9fc4d6', { gloss: 0.9, glow: '#ffe2ad', glowPower: 0.5 });
      b.box([31.6, 1.2, 0.1], [0, 1.0, -2.46], '#39424c', coat);
      beamCrane(b, 33, 7.1, -13, 20, 0.2); beamCrane(b, 33, 7.1, -13, 20, -0.26);
      sign(b, [-12.6, 3.9, -2.42], 1.3); solarRoof(b, [-6, 8.85, -14], 7, 4);
      for (const x of [5, 10]) roofUnit(b, [x, 8.8, -17], 1.6);
      for (const [x, z] of [[-4, -7.2], [4, -7.2]] as const) for (const s of [-2, 2]) b.block([0.7, 2.2, 0.7], [x, 0, z + s], yellow, coat, 0.06);
      bench(b, 9, -20.5); bench(b, -3, -20.5); for (const x of [-15.5, 15.5]) lampPost(b, [x, 0, -1], x < 0 ? 0 : 180);
    },
  },
  plane: {
    1: (b) => {
      const [w, d, h, back] = [32.6, 22, 3.6, -23.5];
      for (const s of [1, -1]) b.box([0.3, h, d], [s * (w / 2 - 0.15), 0, back + d / 2], '#c9d0d5', tin);
      b.box([w, h, 0.3], [0, 0, back + 0.15], '#c9d0d5', tin);
      roundRoof(b, w, d, h, back, 6.6, '#b6c0c6');
      b.box([w - 1, 0.03, d - 1], [0, 0.02, back + d / 2], '#a7adb0', { gloss: 0.3 });
      for (const x of [-7, 0, 7]) b.box([4, 0.08, 0.4], [x, h + 5.2 - Math.abs(x) * 0.12, back + 10], '#fff4d8', warm);
      b.lightOnGround([0, back + d / 2], [28, 20], '#ffdca0', 0.35, 0.06);
      bench(b, -11, -21.5); barrel(b, [12, 0, -21], '#3d78b8'); barrel(b, [13, 0, -20.4], '#c9402f'); b.block([2, 1.1, 1.2], [13.4, 0, -4], yellow, coat, 0.1); pallet(b, [-13.4, 0, -6], 2, '#8a633f');
    },
    2: (b) => {
      shell(b, { w: 33, d: 23, h: 9.6, back: -24.5, wall: '#d5dce1', look: tin, open: 'front', door: [30, 8.5] });
      b.profile([[-16.9, 9.5], [16.9, 9.5], [16.9, 9.8], [0, 11.9], [-16.9, 9.8]].map(([x, y]): Point => [x!, y!]), 23.5, '#59636c', tin, 0, -13);
      for (const s of [1, -1]) for (let i = 0; i < 3; i++) { b.box([2.2, 8.4, 0.14], [s * (15.6 - i * 0.32), 0.05, -1.3 + i * 0.2], '#3b7fcb', coat); b.box([1.5, 1, 0.16], [s * (15.6 - i * 0.32), 5.4, -1.3 + i * 0.2], '#cfe4ee', { gloss: 0.9, glow: '#ffe2ad', glowPower: 0.4 }); }
      b.box([30, 0.7, 0.2], [0, 8.9, -1.4], '#3b7fcb', coat); sign(b, [0, 10.4, -1.25], 1.1);
      for (const s of [1, -1]) { b.box([0.14, 3.2, 0.14], [s * 5, 0, -19], yellow, coat); b.box([3.4, 0.14, 2.2], [s * 5, 3.2, -19], '#59636c', matt); b.box([3.4, 0.06, 0.06], [s * 5, 4.2, -18], yellow, coat); }
      bench(b, -12, -22.8); bench(b, 11, -22.8); wallLamp(b, [15.9, 6.8, -1.4], 7); wallLamp(b, [-15.9, 6.8, -1.4], 7);
    },
    3: (b) => {
      shell(b, { w: 34, d: 24.5, h: 10.6, back: -25.5, wall: '#f4f6f7', look: coat, open: 'front', door: [31, 9] });
      flatRoof(b, 34, 24.5, 10.6, -25.5, '#3b7fcb');
      b.box([31, 1.2, 0.16], [0, 9.35, -0.94], '#9fc4d6', { gloss: 0.9, glow: '#ffe2ad', glowPower: 0.6 });
      for (const s of [1, -1]) { b.box([0.2, 7, 18], [s * 17.05, 2.2, -13], '#9fc4d6', { gloss: 0.9, glow: '#ffe2ad', glowPower: 0.3 }); for (let i = 0; i < 3; i++) b.box([1.1, 8.9, 0.14], [s * (15.9 - i * 0.2), 0.05, -0.7 + i * 0.16], '#dfe5e8', coat); }
      beamCrane(b, 33, 9.4, -13, 23, 0.3); solarRoof(b, [-7, 10.9, -14], 7, 5); for (const x of [6, 11]) roofUnit(b, [x, 10.8, -19], 1.7);
      // Steps around the tail, so that people can reach it
      for (const s of [1, -1]) { for (const y of [2.6, 5.2]) { b.box([2.4, 0.16, 5], [s * 3.6, y, -22], '#59636c', matt); b.box([0.06, 1, 5], [s * 2.5, y + 0.16, -22], yellow, coat); } for (const z of [-24, -20]) b.box([0.18, 5.3, 0.18], [s * 4.7, 0, z], yellow, coat); }
      sign(b, [-13.4, 9.9, -0.8], 0.9); bench(b, -12.5, -24); bench(b, 11.5, -24);
      for (let i = -4; i <= 4; i++) b.box([0.5, 0.04, 0.5], [i * 3.4, 0.01, 0.4], '#5fe08a', { glow: '#5fe08a', glowPower: 0.8 });
    },
  },
  boat: {
    1: (b) => {
      shell(b, { w: 15, d: 13, h: 5.6, back: -18, wall: '#7c5a3c', open: 'front', door: [10, 4.6] });
      for (const s of [1, -1]) b.place([s * 4.1, 6.9, -11.5], { z: s * -27 }, () => b.block([9.1, 0.22, 14], [0, -0.1, 0], '#4f5b53', matt, 0.03));
      b.profile([[-7.5, 5.5], [7.5, 5.5], [0, 9.2]], 0.3, '#7c5a3c', plain, 0, -17.8); b.profile([[-7.5, 5.5], [7.5, 5.5], [0, 9.2]], 0.3, '#7c5a3c', plain, 0, -5.2);
      for (let y = 0.5; y < 5.5; y += 0.55) for (const s of [1, -1]) b.box([0.05, 0.05, 12.8], [s * 7.53, y, -11.5], '#5f4229', matt);
      propeller(b, 10, -6, 1.1); anchor(b, -10.5, -5); bench(b, 3, -16.6); barrel(b, [-9.5, 0, -12], '#3d78b8'); pallet(b, [11, 0, -13], 2, '#8a633f');
      slip(b, 8);
    },
    2: (b) => {
      shell(b, { w: 24, d: 16, h: 8, back: -20.5, wall: '#b9775a', open: 'front', door: [17, 6.6] });
      sawRoof(b, 24, 16, 8, -20.5, '#59636c');
      outBeam(b, 7.2, -20, 6.5, 4.5); for (const x of [-10.3, 10.3]) pane(b, [x, 2, -4.47], [1.9, 3], 0.6);
      sign(b, [0, 8.9, -4.4], 1.1); propeller(b, 14, -5, 1.4); propeller(b, 14, -8.4, 1.0); anchor(b, -14, -5); bench(b, 6, -19); bench(b, -5, -19);
      slip(b, 14);
    },
    3: (b) => {
      shell(b, { w: 33, d: 20, h: 10.4, back: -24.5, wall: '#e8ecef', look: coat, open: 'front', door: [27, 8.6] });
      flatRoof(b, 33, 20, 10.4, -24.5, '#2f9f86');
      b.box([27, 1, 0.16], [0, 8.95, -4.42], '#9fc4d6', { gloss: 0.9, glow: '#ffe2ad', glowPower: 0.6 });
      outBeam(b, 9.3, -24, 6.5, 8.5); outBeam(b, 9.3, -24, 6.5, -8.5); solarRoof(b, [-7, 10.7, -14], 7, 4); roofUnit(b, [9, 10.6, -18], 1.7);
      sign(b, [-14.8, 7.4, -4.3], 1.1); propeller(b, 12, -20, 1.6); propeller(b, 8, -21, 1.3); anchor(b, -15, -2.5); bench(b, 0, -23); bench(b, -9, -23);
      for (const x of [-16, 16]) lampPost(b, [x, 0, -2.6], x < 0 ? 0 : 180);
      slip(b, 24);
    },
  },
};

/** Two beams that reach out over the water, with a hook that lifts an engine out of a boat. */
function outBeam(b: Builder, y: number, back: number, front: number, x: number): void {
  for (const s of [-0.7, 0.7]) b.box([0.4, 0.7, front - back], [x + s, y, (front + back) / 2], yellow, coat);
  b.block([2, 0.9, 1.4], [x, y + 0.7, front - 3], '#39424c', coat, 0.06);
  for (const s of [-0.3, 0.3]) b.box([0.05, 3, 0.05], [x + s, y - 2.9, front - 3], '#20262c', matt);
  b.block([1.5, 1, 1.1], [x, y - 4, front - 3], '#4b8a5a', coat, 0.1);
}
/** Rails that go down into the water, for small boats. */
function slip(b: Builder, wide: number): void {
  b.box([wide, 0.06, 4.4], [0, 0.01, -2.3], '#a7adb0', matt);
  for (const s of [-0.32, 0.32]) b.box([0.16, 0.16, 7], [s * wide, 0.02, -1.5], '#59636c', tin, { x: 2 });
}
function propeller(b: Builder, x: number, z: number, r: number): void {
  b.place([x, r + 0.1, z], { x: -12 }, () => { b.rod(r * 0.2, 0.4, [0, 0, 0], 'z', '#c9913a', { gloss: 0.8, metal: 0.7 }, 14); for (let i = 0; i < 4; i++) b.place([0, 0, 0], { z: i * 90 + 20 }, () => b.block([r * 0.5, r * 0.9, 0.08], [0, r * 0.1, 0], '#d2a04a', { gloss: 0.8, metal: 0.7 }, 0.03, { y: 28 })); });
}
function anchor(b: Builder, x: number, z: number): void {
  b.place([x, 0.14, z], { y: 30, x: -90 }, () => { b.rod(0.1, 2, [0, 1, 0], 'y', '#2f3943', tin, 10); b.box([1.1, 0.14, 0.14], [0, 1.7, 0], '#2f3943', tin); for (const s of [1, -1]) b.bar([0, 0, 0], [s * 0.85, 0.6, 0], 0.16, '#2f3943', tin); b.rod(0.18, 0.06, [0, 2.1, 0], 'z', '#2f3943', tin, 14); });
}

/** A wheel with its tyre, for the machines that load. */
const wheelAt = (b: Builder, x: number, y: number, z: number, r: number, w: number) => { b.rod(r, w, [x, y, z], 'z', '#1f2326', matt, 18); b.rod(r * 0.55, w + 0.04, [x, y, z], 'z', '#c9d2d8', tin, 14); };

const loaders: Record<LandKind, Record<WorksLevel, (b: Builder) => void>> = {
  train: {
    1: (b) => stacker(b, -4, -5),
    2: (b) => { gantry(b, 0, 11, 9, yellow); stacker(b, -10.5, -7); },
    3: (b) => { gantry(b, -7, 12, 10.5, yellow); gantry(b, 7, 12, 10.5, yellow); },
  },
  plane: {
    1: (b) => { scissor(b, -3, -5, 1.6); cart(b, 6, -6, 2); },
    2: (b) => { scissor(b, -6, -5, 2.4); belt(b, 5, -4.5); cart(b, 11, -8, 3); },
    3: (b) => { scissor(b, -9, -5, 3); scissor(b, 9, -5, 2.2); b.box([12, 0.9, 4.6], [0, 0, -7], '#59636c', matt); for (let i = 0; i < 20; i++) b.rod(0.09, 4.2, [-5.6 + i * 0.59, 0.98, -7], 'z', '#c9d2d8', tin, 8); for (const x of [-4, -0.6, 3]) b.block([2.4, 1.7, 2.8], [x, 1.08, -7], ['#e8ecef', '#3b7fcb', '#c98a1b'][Math.round((x + 4) / 3.5)]!, coat, 0.16); b.box([12.6, 0.2, 5.4], [0, 4.6, -7], '#3b7fcb', coat); for (const x of [-6, 6]) for (const z of [-9.4, -4.6]) b.box([0.2, 4.6, 0.2], [x, 0, z], '#dfe5e8', coat); },
  },
  boat: {
    1: (b) => mastCrane(b, 0, -4.5, 7, 9, '#3d6b86'),
    2: (b) => { mastCrane(b, -4, -5, 10, 15, '#2f6fb0'); pallet(b, [8, 0, -6], 3, '#8a633f'); pallet(b, [10, 0, -6.4], 2, '#c98a1b'); },
    3: (b) => { for (const dx of [-3.6, 3.6]) for (const z of [-1.8, -9.4]) { b.bar([dx, 0.8, z], [dx * 0.5, 7.4, -5.6 + (z + 5.6) * 0.45], 0.6, '#2f6fb0', coat); b.box([1.7, 0.8, 0.9], [dx, 0, z], '#2f3943', matt); } b.block([4.8, 0.7, 5], [0, 7.4, -5.6], '#2f6fb0', coat, 0.06); b.place([0, 8.1, -5.6], {}, () => mastCrane(b, 0, 0, 9, 21, '#2f6fb0', true)); },
  },
};

/** A gantry over the track, as at the large terminal. */
function gantry(b: Builder, x: number, wide: number, high: number, colour: string): void {
  for (const dx of [-3.4, 3.4]) { for (const z of [-1.2, -1.2 - wide + 2.4]) { b.bar([x + dx, 0.8, z], [x + dx * 0.72, high, z], 0.6, colour, coat); b.box([1.7, 0.8, 0.8], [x + dx, 0, z], '#2f3943', matt); } b.box([0.7, 1, wide + 9], [x + dx * 0.36, high, -wide / 2 + 4], colour, coat); }
  b.block([3.4, 0.9, 2.4], [x, high + 1, 3], '#39444e', coat, 0.05);
  b.block([1.3, 1.6, 1.5], [x + 2, high - 1.5, 3], colour, coat, 0.08);
  for (const dx of [-1.4, 1.4]) b.box([0.06, 3.4, 0.06], [x + dx, high - 3.3, 3], '#20262c', matt);
  b.box([9, 0.3, 2.2], [x, high - 3.6, 3], yellow, coat);
}
/** A vehicle with a long arm that takes a container from above. */
function stacker(b: Builder, x: number, z: number): void {
  b.place([x, 0, z], {}, () => {
    b.block([7.4, 1.3, 3], [0, 0.8, 0], yellow, coat, 0.12); b.block([1.7, 1.9, 1.5], [-1.2, 2.1, 0.5], '#2f3943', { gloss: 0.7 }, 0.1); b.block([1.8, 1.1, 2.8], [-3.2, 2, 0], yellow, coat, 0.1);
    for (const wx of [-2.5, 2.6]) for (const s of [1, -1]) wheelAt(b, wx, 0.85, s * 1.5, 0.85, 0.7);
    b.bar([-2.6, 3.2, -0.5], [5.6, 6.6, -0.5], 0.75, '#39444e', coat); b.bar([0.6, 2, -0.5], [2.8, 5.2, -0.5], 0.3, '#c9d2d8', tin);
    b.box([1, 1.2, 1], [5.6, 5.2, -0.5], yellow, coat); b.box([2.2, 0.35, 11.6], [5.6, 4.9, -0.5], yellow, coat); b.block([2.4, 2.55, 11.9], [5.6, 2.3, -0.5], '#c9402f', { gloss: 0.3 }, 0.05);
  });
}
/** A platform that goes up to the door of a plane. */
function scissor(b: Builder, x: number, z: number, high: number): void {
  b.place([x, 0, z], {}, () => {
    b.block([3, 0.5, 6.4], [0, 0.5, 0], '#f4f6f7', coat, 0.06);
    for (const s of [1, -1]) { for (const wz of [-2.2, 2.2]) { b.rod(0.45, 0.35, [s * 1.3, 0.45, wz], 'x', '#1f2326', matt, 16); } b.bar([s * 1.1, 1, -2.4], [s * 1.1, high, 2.4], 0.16, '#59636c', matt); b.bar([s * 1.1, 1, 2.4], [s * 1.1, high, -2.4], 0.16, '#59636c', matt); b.box([0.06, 0.9, 6.2], [s * 1.5, high + 0.2, 0], yellow, coat); }
    b.block([3.1, 0.22, 6.4], [0, high, 0], '#8b959d', coat, 0.03); b.block([1.1, 1.3, 1.1], [-0.9, high + 0.22, -2.4], '#3b7fcb', { gloss: 0.6 }, 0.08); b.block([2.2, 1.5, 2.6], [0.1, high + 0.22, 1], '#c98a1b', { gloss: 0.2 }, 0.12);
  });
}
function belt(b: Builder, x: number, z: number): void {
  b.place([x, 0, z], {}, () => { b.block([1.7, 0.7, 3.4], [0, 0.5, -1], yellow, coat, 0.08); for (const s of [1, -1]) for (const wz of [-2.2, 0.2]) b.rod(0.36, 0.28, [s * 0.8, 0.36, wz], 'x', '#1f2326', matt, 14); b.place([0, 1.9, 0.2], { x: -17 }, () => { b.box([1, 0.24, 7.6], [0, 0, 0], '#39424c', matt); b.box([0.8, 0.04, 7.6], [0, 0.24, 0], '#20262c', matt); for (const [dz, c] of [[-2, '#c98a1b'], [0.3, '#3b7fcb'], [2.4, '#c9402f']] as const) b.block([0.6, 0.5, 0.7], [0, 0.28, dz], c, { gloss: 0.2 }, 0.06); }); });
}
function cart(b: Builder, x: number, z: number, count: number): void {
  for (let i = 0; i < count; i++) b.place([x + i * 0.2, 0, z + i * 2.7], { y: 8 * i }, () => { b.box([1.5, 0.14, 2.3], [0, 0.42, 0], '#59636c', matt); for (const s of [1, -1]) for (const wz of [-0.8, 0.8]) b.rod(0.2, 0.12, [s * 0.65, 0.2, wz], 'x', '#1f2326', matt, 12); b.block([1.2, 0.9, 1.9], [0, 0.56, 0], ['#c98a1b', '#3b7fcb', '#4e9a5b'][i % 3]!, { gloss: 0.2 }, 0.1); });
}
/** A crane that turns on a column. Its arm looks over the water. */
function mastCrane(b: Builder, x: number, z: number, high: number, reach: number, colour: string, isBare = false): void {
  if (!isBare) { b.rod(1.2, 0.5, [x, 0.25, z], 'y', '#8d9397', matt, 20); b.rod(0.55, high * 0.55, [x, high * 0.275 + 0.4, z], 'y', colour, coat, 16); }
  const y = isBare ? 0 : high * 0.55 + 0.5;
  b.block([2.6, 2, 3.4], [x, y, z - 0.8], colour, coat, 0.1); b.block([2.2, 1.6, 1.4], [x, y + 0.2, z - 3], '#39444e', coat, 0.08); b.block([1.1, 1.5, 1.3], [x + 1.5, y + 0.3, z + 0.9], '#eef1f2', { gloss: 0.6 }, 0.08); b.box([1.14, 0.8, 1], [x + 1.5, y + 0.9, z + 1.1], '#22303b', { gloss: 0.9 });
  const tip: Vec = [x, y + high * 0.75, z + reach];
  for (const s of [-0.6, 0.6]) { b.bar([x + s, y + 1.8, z + 0.6], [tip[0] + s * 0.3, tip[1], tip[2]], 0.3, colour, coat); b.bar([x + s, y + 2, z - 1.8], [x + s * 0.5, y + high * 0.62, z - 0.6], 0.22, colour, coat); b.bar([x + s * 0.5, y + high * 0.62, z - 0.6], [tip[0] + s * 0.3, tip[1], tip[2]], 0.06, '#20262c', matt); }
  for (let i = 1; i < 6; i++) { const t = i / 6; const at = (u: number): Vec => [x, y + 1.8 + (tip[1] - y - 1.8) * u, z + 0.6 + (reach - 0.6) * u]; const [p, q] = [at(t), at(t + 0.08)]; b.bar([p[0] - 0.6 + 0.4 * t, p[1], p[2]], [q[0] + 0.6 - 0.4 * t, q[1], q[2]], 0.1, colour, coat); }
  b.box([0.06, high * 0.55, 0.06], [x, tip[1] - high * 0.55, tip[2]], '#20262c', matt); b.box([0.5, 0.5, 0.3], [x, tip[1] - high * 0.55 - 0.5, tip[2]], yellow, coat); b.block([1.8, 1.2, 1.8], [x, tip[1] - high * 0.55 - 1.9, tip[2]], '#8a633f', matt, 0.05);
}

export function addWorks(b: Builder, kind: LandKind, level: WorksLevel): void {
  floor(b);
  works[kind][level](b);
}
export function addLoader(b: Builder, kind: LandKind, level: WorksLevel): void {
  b.block([loaderSize.wide, 0.4, loaderSize.deep], [0, -0.38, -loaderSize.deep / 2], '#7f868a', matt, 0.04);
  loaders[kind][level](b);
}
