import { CanvasTexture, Mesh, MeshStandardMaterial, PlaneGeometry, SRGBColorSpace } from 'three';
import type { DecorId, YardLook } from '../decor/catalogue';
import { flagsAt, signAt, spots } from '../decor/spots';
import type { Nature } from '../outside';
import { beds, type Place, yard, type YardPlan } from '../plan';
import { blend, type Builder, type Look } from './kit';
import { dark, plastic, steel } from './looks';
import { lampsAre } from './materials';
import { barrel, matt, tree } from './props';

// What a player has put into the yard for its looks. Everything stands on the ground at the origin, with its front along Z.

/** What the company shows of itself. */
export interface Company { name: string; colours: readonly [string, string] }

const wood = '#a8763f';
const { gate, front } = yard;

/** One straight piece of the border, along X from the origin. */
export const walls: Partial<Record<DecorId, (b: Builder, length: number, nature: Nature) => void>> = {
  'wall-brick': (b, length) => {
    b.box([length, 2.1, 0.3], [length / 2, -0.05, 0], '#b0644a', matt);
    b.box([length, 0.5, 0.36], [length / 2, -0.05, 0], '#8b4a38', { ...matt, isDry: true }); // too narrow for snow
    for (const y of [0.85, 1.35]) b.box([length, 0.05, 0.32], [length / 2, y, 0], '#c98a70', { ...matt, isDry: true });
    b.box([length, 0.14, 0.5], [length / 2, 2.05, 0], '#cfc6b8', matt);
    posts(length, 4.6, (x) => {
      b.box([0.56, 2.3, 0.56], [x, -0.05, 0], '#a2573f', matt);
      b.box([0.7, 0.16, 0.7], [x, 2.25, 0], '#cfc6b8', matt);
    });
  },
  'wall-wood': (b, length) => {
    b.box([length, 0.3, 0.26], [length / 2, -0.05, 0], '#a9b0b4', matt);
    for (let y = 0.3; y < 1.9; y += 0.4) b.box([length, 0.34, 0.1], [length / 2, y, 0], y % 0.8 < 0.35 ? '#b98149' : '#aa7440', { ...matt, isDry: true });
    posts(length, 2.6, (x) => b.box([0.2, 2.15, 0.2], [x, 0, 0], '#8a5c34', matt));
  },
  'wall-steel': (b, length) => {
    b.box([length, 0.45, 0.28], [length / 2, -0.05, 0], '#b9c0c4', matt);
    for (const y of [0.7, 1.95]) b.box([length, 0.1, 0.09], [length / 2, y, 0], '#2f3943', { ...steel, isDry: true });
    posts(length, 3.2, (x) => b.box([0.16, 2, 0.16], [x, 0.2, 0], '#2f3943', steel));
    posts(length, 0.8, (x) => b.box([0.06, 1.3, 0.05], [x, 0.72, 0], '#3d4853', { ...steel, isDry: true }));
  },
  'wall-hedge': (b, length, nature) => {
    const green = nature.isBare ? '#6f7448' : blend(nature.firs[0]!, nature.grass, 0.25);
    const count = Math.max(1, Math.round(length / 3));
    for (let i = 0; i < count; i++) b.block([length / count + 0.04, 2 + (i % 3) * 0.07, 0.9], [((i + 0.5) * length) / count, -0.05, 0], i % 2 ? green : blend(green, '#ffffff', 0.06), matt, 0.16);
  },
};

function posts(length: number, step: number, post: (x: number) => void): void {
  const count = Math.round(length / step);
  for (let i = 0; i <= count; i++) post((i * length) / count);
}

/** What the player chose instead of the simple posts of the gate. */
export const gates: Partial<Record<DecorId, (b: Builder) => void>> = {
  'gate-arch': (b) => {
    const [z, wide, middle] = [front - 0.3, gate.to - gate.from, (gate.from + gate.to) / 2];
    for (const x of [gate.from, gate.to]) {
      for (const dz of [-0.28, 0.28]) b.box([0.16, 5.3, 0.16], [x, 0, z + dz], '#2f3943', steel);
      for (let y = 0.4; y < 4.8; y += 1.1) b.bar([x, y, z - 0.28], [x, y + 1.1, z + 0.28], 0.08, '#2f3943', steel);
      b.box([0.7, 0.4, 1], [x, 0, z], '#a9b0b4', matt);
    }
    b.box([wide + 0.5, 0.5, 0.7], [middle, 5, z], '#ffb81c', { gloss: 0.4 });
    b.box([wide + 0.6, 0.1, 0.8], [middle, 5.5, z], '#2f3943', steel);
    b.box([0.95, 0.95, 0.2], [middle, 4.78, z + 0.3], '#ffffff', { gloss: 0.4, glow: '#ffffff', glowPower: 0.4 }, { z: 45 });
    b.box([0.6, 0.6, 0.24], [middle, 4.95, z + 0.3], '#ffb81c', { gloss: 0.4, glow: '#ffb81c', glowPower: 0.9 }, { z: 45 });
    for (const x of [gate.from + 1.3, gate.to - 1.3]) {
      b.box([0.5, 0.08, 0.3], [x, 4.93, z], '#fff6df', { gloss: 0.6, glow: '#ffe3ad' });
      b.lamp([x, 4.8, z], 2.4, '#ffd48a');
      b.lightOnGround([x, z], [7, 7], '#ffc879', 0.5);
    }
  },
  'gate-stone': (b) => {
    for (const x of [gate.from - 0.3, gate.to + 0.3]) {
      b.block([1.5, 3.7, 1.5], [x, 0, front - 0.3], '#c9bfae', matt, 0.08);
      b.block([1.6, 0.5, 1.6], [x, 0, front - 0.3], '#9d9384', matt, 0.05);
      for (let i = 0; i < 4; i++) b.box([1.53, 0.05, 1.53], [x, 1 + i * 0.65, front - 0.3], '#b3a896', { ...matt, isDry: true });
      b.rod(1.35, 1.3, [x, 4.35, front - 0.3], 'y', '#8c4a3a', matt, 4, 0.02);
      b.box([0.42, 0.6, 0.06], [x, 2.4, front + 0.46], '#fff4da', { gloss: 0.6, glow: '#ffc879' });
      b.lamp([x, 2.8, front + 0.7], 2.4, '#ffd48a');
      b.lightOnGround([x, front], [7, 7], '#ffc879', 0.5);
    }
  },
};

/** Other lamps in the places of the street lamps. The arm points along Z before it is turned. */
export const lampKinds: Partial<Record<DecorId, (b: Builder) => void>> = {
  'lamps-old': (b) => {
    b.rod(0.22, 0.6, [0, 0.3, 0], 'y', '#23292f', steel, 8, 0.14);
    b.rod(0.08, 4.2, [0, 2.4, 0], 'y', '#23292f', steel, 8, 0.06);
    b.rod(0.2, 0.7, [0, 4.8, 0], 'y', '#fff1cf', { gloss: 0.7, glow: '#ffd890' }, 6, 0.3);
    b.rod(0.42, 0.34, [0, 5.3, 0], 'y', '#23292f', steel, 6, 0.05);
    b.lamp([0, 4.8, 0], 4, '#ffd48a');
    b.lightOnGround([0, 0.4], [14, 14], '#ffc879', 0.55);
  },
  'lamps-ball': (b) => {
    b.rod(0.2, 0.3, [0, 0.15, 0], 'y', '#8d979f', matt, 8);
    b.rod(0.07, 4.9, [0, 2.45, 0], 'y', '#dfe5ea', steel, 8);
    b.bar([-0.7, 4.7, 0], [0.7, 4.7, 0], 0.08, '#dfe5ea', steel);
    for (const x of [-0.7, 0.7]) {
      b.ball([0.7, 0.7, 0.7], [x, 5.05, 0], '#fdfbf4', { gloss: 0.8, glow: '#fff0cf', isDry: true });
      b.lamp([x, 5.05, 0], 2.8, '#ffe0a8');
    }
    b.lightOnGround([0, 0.4], [15, 15], '#ffd9a0', 0.5);
  },
};

/** The new house of the dog, with the same door, so that he finds his way in. */
export function dogVilla(b: Builder): void {
  const { x, z, turn } = beds.kennel;
  const [wide, high, back, inFront] = [1.6, 1.3, -1.3, 0.62];
  const [deep, middle] = [inFront - back, (inFront + back) / 2];
  b.place([x, 0, z], { y: turn }, () => {
    b.block([deep + 0.7, 0.1, wide + 0.8], [middle, 0, 0], '#c9bfae', matt, 0.03);
    b.box([deep, 0.06, wide], [middle, 0.08, 0], '#5b3f27', { ...matt, isDry: true });
    for (const side of [1, -1]) b.box([deep, high, 0.1], [middle, 0.1, (side * wide) / 2], '#f4f1e8', matt);
    b.box([0.1, high, wide], [back, 0.1, 0], '#e2ddd0', matt);
    for (const side of [1, -1]) b.box([0.1, high, 0.22], [inFront, 0.1, side * 0.7], '#3f6c93', matt);
    b.place([middle + 0.05, high + 0.1, 0], { y: 90 }, () => {
      b.profile([[-0.85, -0.04], [0.85, -0.04], [0, 0.75]], deep, '#f4f1e8', matt);
      for (const side of [1, -1]) b.box([1.3, 0.1, deep + 0.5], [side * 0.5, 0.3, 0], '#3f6c93', { gloss: 0.3 }, { z: side * -41 });
    });
    b.box([0.26, 0.6, 0.26], [back + 0.4, high + 0.5, 0.4], '#a2573f', matt);
    b.rod(0.03, 1.5, [back + 0.1, high + 1.2, -0.6], 'y', '#dfe5ea', steel, 5);
    b.box([0.5, 0.3, 0.03], [back + 0.36, high + 1.6, -0.6], '#ffb81c', matt);
    b.box([0.2, 0.2, 0.2], [inFront + 0.12, high + 0.3, 0], '#fff4da', { gloss: 0.6, glow: '#ffe0a3' });
    b.lamp([inFront + 0.3, high + 0.4, 0], 1.7, '#ffd48a');
    b.lightOnGround([inFront + 0.9, 0], [4, 3.6], '#ffc879', 0.6);
    b.rod(0.22, 0.13, [inFront + 0.4, 0.07, 1.2], 'y', '#c9402f', { gloss: 0.5 }, 12, 0.18);
    for (const dz of [-1.1]) b.ball([0.6, 0.5, 0.6], [middle, 0.25, dz - 0.15], '#5fa04f', matt);
  });
}

const flowerColours = ['#e5484d', '#ffc23d', '#ffffff', '#c65bcf', '#ff8a3d'];
/** Small round tops along X. In winter there are twigs of fir instead. */
function flowers(b: Builder, wide: number, y: number, z: number, nature: Nature, seed = 0): void {
  const count = Math.round(wide / 0.42);
  for (let i = 0; i < count; i++) {
    const x = ((i + 0.5) / count - 0.5) * wide;
    const colour = nature.isBare ? '#4d7a4a' : nature.fallen ? ['#d9822b', '#b8432d', '#e0ac35'][(i + seed) % 3]! : flowerColours[(i * 2 + seed) % 5]!;
    b.box([0.24, 0.2, 0.24], [x, y + ((i * 7) % 3) * 0.05, z + ((i % 2) - 0.5) * 0.16], colour, matt, { y: 45 });
  }
}

function parasol(b: Builder, x: number, z: number, colour: string): void {
  b.rod(0.05, 2.5, [x, 1.25, z], 'y', '#dfe5ea', steel, 6);
  b.rod(1.25, 0.5, [x, 2.55, z], 'y', colour, matt, 8, 0.06);
  b.rod(0.5, 0.06, [x, 0.8, z], 'y', '#f4f6f7', { gloss: 0.4 }, 10);
  b.rod(0.05, 0.8, [x, 0.4, z], 'y', '#8d979f', steel, 6);
  for (const [dx, dz] of [[0.85, 0.2], [-0.8, 0.35], [0.05, -0.9]] as const) {
    b.box([0.42, 0.06, 0.42], [x + dx, 0.45, z + dz], wood, matt);
    b.box([0.3, 0.45, 0.3], [x + dx, 0, z + dz], '#59646e', matt);
  }
}

const bronze: Look = { gloss: 0.6, metal: 0.55 };

/** Things for the spots. */
export const things: Partial<Record<DecorId, (b: Builder, nature: Nature, company: Company) => void>> = {
  coffee: (b, _, { colours: [main] }) => {
    b.block([4.2, 0.08, 3.8], [0, 0, 0], '#b9a58a', matt, 0.03);
    b.block([1.9, 1.1, 0.9], [-0.9, 0.08, -1.35], main, { gloss: 0.4 }, 0.06);
    b.box([2, 0.07, 1], [-0.9, 1.18, -1.35], '#f4f6f7', { gloss: 0.4 });
    b.block([0.5, 0.55, 0.45], [-1.3, 1.25, -1.4], '#c7ced4', { gloss: 0.7, metal: 0.4 }, 0.05);
    for (const x of [-1.8, 0]) b.rod(0.04, 2.4, [x, 1.2, -1.75], 'y', '#dfe5ea', steel, 6);
    b.box([2.3, 0.08, 1.4], [-0.9, 2.4, -1.3], '#f4f6f7', matt, { x: 8 });
    for (const x of [-1.7, -0.9, -0.1]) b.box([0.4, 0.1, 1.42], [x, 2.41, -1.3], main, matt, { x: 8 });
    parasol(b, 0.95, 0.5, '#ffb81c');
    parasol(b, -1.05, 0.82, main);
    b.lamp([-0.9, 2.2, -0.8], 2.2, '#ffd48a');
    b.lightOnGround([-0.4, 0], [6, 5.5], '#ffc879', 0.6, 0.1);
  },
  tennis: (b) => {
    b.block([4.2, 0.06, 3.6], [0, 0, 0], '#7d8f6a', matt, 0.02);
    b.block([2.8, 0.09, 1.55], [0, 0.72, 0], '#2f6db4', { gloss: 0.4 }, 0.02);
    b.box([2.8, 0.012, 0.05], [0, 0.81, 0], '#ffffff', matt);
    for (const z of [-0.74, 0.74]) b.box([2.8, 0.012, 0.05], [0, 0.81, z], '#ffffff', matt);
    b.box([0.04, 0.18, 1.75], [0, 0.81, 0], '#f4f6f7', matt);
    for (const x of [-1.05, 1.05]) b.box([0.12, 0.72, 1.2], [x, 0.03, 0], '#59646e', matt);
    for (const [x, z] of [[-1, 0.35], [1.1, -0.3]] as const) b.rod(0.13, 0.03, [x, 0.83, z], 'y', '#c9402f', matt, 8);
    b.block([1.7, 0.42, 0.4], [0.6, 0.03, 1.5], wood, matt, 0.04);
  },
  barbecue: (b) => {
    b.block([4.2, 0.06, 3.8], [0, 0, 0], '#a99a80', matt, 0.02);
    b.rod(0.62, 0.5, [-1.2, 0.95, -0.9], 'y', '#23292f', { gloss: 0.4 }, 12, 0.7);
    b.rod(0.6, 0.05, [-1.2, 1.2, -0.9], 'y', '#ff8a3d', { gloss: 0.3, glow: '#ff6a1f', isDry: true }, 12);
    for (const [dx, dz] of [[-0.4, 0.3], [0.4, 0.3], [0, -0.45]] as const) b.bar([-1.2 + dx, 0, -0.9 + dz], [-1.2 + dx * 0.7, 0.8, -0.9 + dz * 0.7], 0.07, dark, plastic);
    for (let i = 0; i < 3; i++) b.box([0.34, 0.07, 0.1], [-1.4 + i * 0.2, 1.24, -0.95 + (i % 2) * 0.16], '#a8512d', { gloss: 0.4, isDry: true });
    b.box([2, 0.1, 0.95], [0.75, 0.76, 0.5], wood, matt);
    for (const x of [0.05, 1.45]) b.box([0.12, 0.76, 0.8], [x, 0, 0.5], '#8a5c34', matt);
    for (const z of [-0.45, 1.45]) b.box([2, 0.09, 0.36], [0.75, 0.42, z], '#b98149', matt);
    for (const z of [-0.45, 1.45]) for (const x of [0.1, 1.4]) b.box([0.1, 0.42, 0.3], [x, 0, z], '#8a5c34', matt);
    barrel(b, [-1.7, 0, 1.2], '#3d78b8');
    b.lamp([-1.2, 1.4, -0.9], 1.8, '#ff8a3d');
    b.lightOnGround([-0.4, 0], [5.5, 5], '#ff9f4a', 0.45, 0.09);
  },
  fountain: (b, nature) => {
    b.rod(2, 0.5, [0, 0.25, 0], 'y', '#cfc6b8', matt, 14);
    b.rod(1.75, 0.04, [0, 0.5, 0], 'y', nature.isBare ? '#c4d6e2' : '#4f9cc4', { gloss: 0.95, isDry: true }, 14);
    b.rod(0.26, 1.2, [0, 1, 0], 'y', '#cfc6b8', matt, 10, 0.18);
    b.rod(0.4, 0.24, [0, 1.65, 0], 'y', '#dad2c4', matt, 12, 0.95);
    b.rod(0.85, 0.03, [0, 1.76, 0], 'y', nature.isBare ? '#c4d6e2' : '#6fb7d8', { gloss: 0.95, isDry: true }, 12);
    b.rod(0.14, 0.7, [0, 2.1, 0], 'y', '#cfc6b8', matt, 8, 0.05);
    // In winter the water is off, because it would freeze.
    if (!nature.isBare) for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      b.bar([Math.cos(a) * 0.9, 1.72, Math.sin(a) * 0.9], [Math.cos(a) * 1.25, 0.5, Math.sin(a) * 1.25], 0.08, '#bfe3f2', { gloss: 0.9, glow: '#9fd8f2', glowPower: 0.3, isDry: true });
    }
    b.lamp([0, 1.2, 0], 3, '#bfe8ff');
    b.lightOnGround([0, 0], [6.5, 6.5], '#bfe8ff', 0.5, 0.05);
  },
  statue: (b) => {
    b.block([3.8, 0.24, 2.4], [0, 0, 0], '#9d9384', matt, 0.05);
    b.block([3.2, 1.1, 1.8], [0, 0.24, 0], '#cfc6b8', matt, 0.06);
    b.box([1.6, 0.44, 0.06], [0, 0.6, 0.91], '#b08d57', bronze);
    // Božena, a third of her size: a round old cab, and her long nose
    const paint = '#b08d57';
    b.place([0, 1.34, 0], {}, () => {
      b.box([2.7, 0.16, 0.5], [-0.05, 0.26, 0], blend(paint, '#3a2a14', 0.4), bronze);
      b.block([0.85, 0.85, 0.86], [0.55, 0.4, 0], paint, bronze, 0.12);
      b.block([0.7, 0.45, 0.62], [1.15, 0.38, 0], paint, bronze, 0.12);
      b.box([0.06, 0.32, 0.66], [0.99, 0.84, 0], blend(paint, '#3a2a14', 0.6), bronze);
      b.block([1.5, 0.78, 0.86], [-0.72, 0.42, 0], blend(paint, '#ffffff', 0.12), bronze, 0.04);
      for (const x of [1.1, -0.4, -1]) for (const z of [0.36, -0.36]) b.rod(0.2, 0.16, [x, 0.2, z], 'z', blend(paint, '#3a2a14', 0.5), bronze, 10);
    });
    b.lamp([0, 2.2, 1.6], 1.6, '#ffe0a8');
    b.lightOnGround([0, 0.4], [6, 5], '#ffd9a0', 0.5, 0.05);
  },
  bench: (b, nature) => {
    b.place([0, 0, 0], { y: -90 }, () => {
      for (const z of [-0.12, 0.14]) b.box([2.2, 0.07, 0.2], [0, 0.46, z], '#b98149', matt);
      for (const y of [0.66, 0.9]) b.box([2.2, 0.16, 0.06], [0, y, -0.32], '#b98149', matt, { x: -10 });
      for (const x of [-0.85, 0.85]) b.box([0.1, 0.46, 0.5], [x, 0, 0], '#2f3943', steel);
      b.rod(0.24, 0.75, [1.7, 0.375, 0], 'y', '#3f5a52', plastic, 10, 0.28);
      b.ball([0.9, 0.8, 0.9], [-1.75, 0.4, 0], nature.isBare ? '#6f7448' : '#5fa04f', matt, 30);
    });
  },
  bed: (b, nature) => {
    b.block([1.9, 0.34, 4.4], [0, 0, 0], '#8a633f', matt, 0.05);
    b.box([1.66, 0.04, 4.16], [0, 0.33, 0], '#5b4030', matt);
    for (const x of [-0.5, 0, 0.5]) b.place([x, 0.36, 0], { y: 90 }, () => flowers(b, 4, 0, 0, nature, x > 0 ? 1 : x < 0 ? 3 : 0));
  },
  bikes: (b) => {
    b.block([2, 0.05, 4.4], [0, 0, 0], '#a9b0b4', matt, 0.02);
    for (let i = 0; i < 4; i++) b.box([1, 0.7, 0.07], [-0.2, 0, -1.6 + i * 1.05], '#8d979f', steel);
    for (const [z, colour] of [[-1.4, '#c9402f'], [0.72, '#2f9f86']] as const) {
      for (const x of [-0.55, 0.55]) b.rod(0.34, 0.05, [x, 0.36, z], 'z', '#23292f', matt, 12);
      b.bar([-0.55, 0.36, z], [0.1, 0.78, z], 0.06, colour, { gloss: 0.5 });
      b.bar([0.1, 0.78, z], [0.55, 0.36, z], 0.06, colour, { gloss: 0.5 });
      b.bar([-0.3, 0.8, z], [0.42, 0.86, z], 0.06, colour, { gloss: 0.5 });
      b.box([0.26, 0.06, 0.12], [-0.32, 0.9, z], dark, plastic);
      b.box([0.05, 0.05, 0.5], [0.45, 1, z], dark, plastic);
    }
  },
  'tree-lime': (b, nature) => pitTree(b, 0, nature),
  'tree-cherry': (b, nature) => pitTree(b, 1, nature),
  'tree-fir': (b, nature) => pitTree(b, 2, nature),
  'front-hedge': (b, nature) => {
    const green = nature.isBare ? '#6f7448' : blend(nature.firs[0]!, nature.grass, 0.3);
    for (let i = 0; i < 3; i++) b.block([2, 0.75, 0.7], [(i - 1) * 2, 0.06, 0], i % 2 ? green : blend(green, '#ffffff', 0.07), matt, 0.14);
  },
  'front-flowers': (b, nature) => {
    for (const x of [-1.6, 1.6]) {
      b.block([2.7, 0.46, 0.7], [x, 0.06, 0], '#8a633f', matt, 0.04);
      b.place([x, 0.5, 0], {}, () => flowers(b, 2.5, 0, 0, nature, x > 0 ? 2 : 0));
    }
  },
  'front-tubs': (b, nature) => {
    for (const x of [-2.2, 0, 2.2]) {
      b.rod(0.32, 0.6, [x, 0.36, 0], 'y', '#59646e', matt, 8, 0.42);
      b.rod(0.05, 0.9, [x, 1, 0], 'y', '#7a5a3f', matt, 5);
      b.ball([0.95, 0.95, 0.95], [x, 1.7, 0], nature.isBare ? '#4d7a4a' : nature.leaves[0]!, matt, x * 40);
    }
  },
};

function pitTree(b: Builder, shade: number, nature: Nature): void {
  b.box([1.5, 0.05, 1.5], [0, 0, 0], '#8b8f7a', matt);
  b.box([1.2, 0.06, 1.2], [0, 0, 0], '#6b523a', matt);
  tree(b, [0, 0, 0], 0.76, shade, nature);
}

/** Everything of a look that stands in or before the yard, without the wall, the gate, the lamps and the kennel. */
export function addDecor(b: Builder, plan: YardPlan, look: YardLook, nature: Nature, company: Company): void {
  addThings(b, spots[plan.size], look, nature, company);
  addFlags(b, flagsAt, look, company);
  if (look.sign) signFrame(b, look.sign);
}

/** What stands on the spots of a yard, or of the land of a line. */
export function addThings(b: Builder, at: Partial<Record<keyof YardLook, Place>>, look: YardLook, nature: Nature, company: Company): void {
  for (const [slot, id] of Object.entries(look) as [keyof YardLook, DecorId][]) {
    const place = at[slot];
    const build = things[id];
    if (place && build) b.place([place.x, 0, place.z], { y: place.turn }, () => build(b, nature, company));
  }
}
export function addFlags(b: Builder, at: readonly { x: number; z: number }[], look: YardLook, company: Company): void {
  const count = look.flags === 'flags-four' ? 4 : look.flags === 'flags-two' ? 2 : 0;
  at.slice(0, count).forEach(({ x, z }, i) => flag(b, x, z, company.colours[i % 2]!, company.colours[(i + 1) % 2]!));
}

function flag(b: Builder, x: number, z: number, main: string, second: string): void {
  b.rod(0.16, 0.3, [x, 0.2, z], 'y', '#8d979f', matt, 8);
  b.rod(0.055, 7, [x, 3.6, z], 'y', '#e6eaed', { gloss: 0.6 }, 6);
  // Three pieces that go to and fro look like wind.
  for (const [i, turn] of [16, -14, 12].entries()) {
    const at = 0.36 + i * 0.62;
    b.box([0.66, 1.25, 0.03], [x + at, 5.7 - i * 0.05, z + (i % 2 ? 0.05 : -0.04)], main, matt, { y: turn });
    b.box([0.67, 0.4, 0.04], [x + at, 6.12 - i * 0.05, z + (i % 2 ? 0.05 : -0.04)], second, matt, { y: turn });
  }
}

const letters = { y: 2.75, high: 1.15 };

export function signFrame(b: Builder, id: DecorId): void {
  const { x, z, wide } = signAt;
  for (const side of [-1, 1]) b.box([0.14, id === 'sign-light' ? 3.6 : 4, 0.14], [x + side * (wide / 2 - 0.4), 0, z - 0.1], '#2f3943', steel);
  if (id === 'sign-board') return void b.block([wide, letters.high + 0.35, 0.12], [x, letters.y - 0.17, z], '#1660bf', { gloss: 0.4 }, 0.04);
  for (const y of [letters.y + 0.1, letters.y + letters.high - 0.1]) b.box([wide - 0.6, 0.08, 0.06], [x, y, z - 0.08], '#2f3943', steel);
  b.lamp([x, letters.y + 0.6, z + 0.6], 4.5, '#ffd48a');
  b.lightOnGround([x, z + 1.4], [8, 4.5], '#ffc879', 0.6, 0.1);
}

/** The name of the company on its sign. It has a picture of its own, because no two companies have the same. Null when there is no sign, or nothing to draw it with. */
export function createSignText(look: YardLook, { name }: Company): Mesh | null {
  const text = look.sign ? createName(name, signAt.wide - 0.4, letters.high, look.sign === 'sign-light') : null;
  text?.position.set(signAt.x, letters.y + letters.high / 2, signAt.z + 0.09);
  return text;
}

/** A name in large letters, `wide` by `high` metres. Its middle is the origin, and it looks along Z. */
export function createName(name: string, wide: number, high: number, isLit = false): Mesh | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [512, 96];
  const pen = canvas.getContext('2d');
  if (!pen) return null;
  let size = 84;
  const font = () => { pen.font = `800 ${size}px "Sofia Sans Semi Condensed Variable", "Arial Narrow", system-ui, sans-serif`; };
  for (font(); size > 24 && pen.measureText(name).width > 496; size -= 2) font();
  [pen.textAlign, pen.textBaseline, pen.fillStyle] = ['center', 'middle', isLit ? '#ffd35c' : '#ffffff'];
  pen.fillText(name, 256, 52, 504);
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 4;
  const material = new MeshStandardMaterial({ map, transparent: true, depthWrite: false, roughness: 0.6, ...(isLit && { emissive: '#ffffff', emissiveMap: map }) });
  const text = new Mesh(new PlaneGeometry(wide, high), material);
  text.renderOrder = 1;
  text.onBeforeRender = () => { if (isLit) material.emissiveIntensity = 0.25 + 1.1 * lampsAre(); };
  return text;
}
