import { BoxGeometry, type BufferGeometry, ConeGeometry, CylinderGeometry, IcosahedronGeometry, SphereGeometry } from 'three';
import type { Driving, Standing } from '../finds';
import { createProp } from './props';
import { cow, join, tapered } from './shapes';

// The shapes of everything that one can find for the album. They have their real size, stand on the ground and look along X.

type Part = [shape: BufferGeometry, colour: string];
type Vec = [number, number, number];

const box = (x: number, y: number, z: number, [ax, ay, az]: Vec) => new BoxGeometry(x, y, z).translate(ax, ay + y / 2, az);
const tube = (low: number, top: number, high: number, sides: number, [x, y, z]: Vec) => new CylinderGeometry(top, low, high, sides, 1).translate(x, y + high / 2, z);
const cone = (r: number, high: number, sides: number, [x, y, z]: Vec) => new ConeGeometry(r, high, sides).translate(x, y + high / 2, z);
const ball = (x: number, y: number, z: number, at: Vec, detail = 1) => new IcosahedronGeometry(0.5, detail).scale(x, y, z).translate(...at);
const wheel = (r: number, wide: number, [x, y, z]: Vec, sides = 12) => new CylinderGeometry(r, r, wide, sides).rotateX(Math.PI / 2).translate(x, y, z);
const wheels = (xs: readonly number[], r: number, z: number): Part[] => xs.flatMap((x): Part[] => [[wheel(r, z * 2 + 0.24, [x, r, 0]), '#1d2125'], [wheel(r * 0.52, z * 2 + 0.28, [x, r, 0], 8), '#b4bbc0']]);
const [glass, dark, white, cream] = ['#2c3a47', '#23292f', '#f4f1e8', '#efe6cf'];

const merge = (parts: readonly Part[], turn: number, [x, y, z]: Vec): Part[] => parts.map(([shape, colour]) => [shape.rotateY(turn).translate(x, y, z), colour]);

function castle(): Part[] {
  const [stone, light, roof] = ['#b9ad98', '#cbbfa9', '#7c4a3f'];
  const tower = (x: number, z: number, r: number, high: number, hasRoof = true): Part[] => [[tube(r * 1.06, r, high, 9, [x, 0, z]), light], [tube(r * 1.2, r * 1.2, 0.9, 9, [x, high, z]), stone], ...(hasRoof ? [[cone(r * 1.32, r * 2.3, 9, [x, high + 0.9, z]), roof] as Part] : [])];
  return [
    ...tower(-8.5, -6.5, 2.1, 9), ...tower(8.5, -6.5, 2.1, 9), ...tower(-8.5, 6.5, 2.1, 9), ...tower(8.5, 6.5, 2.1, 9), ...tower(1.5, -2.5, 2.7, 17),
    [box(17, 6.4, 1.2, [0, 0, 6.5]), stone], [box(17, 6.4, 1.2, [0, 0, -6.5]), stone], [box(1.2, 6.4, 13, [8.5, 0, 0]), stone], [box(1.2, 6.4, 13, [-8.5, 0, 0]), stone],
    [box(9, 8.5, 5.4, [-2.6, 0, -2]), light], [cone(1, 1, 4, [0, 0, 0]).rotateY(Math.PI / 4).scale(6.6, 3.8, 4).translate(-2.6, 8.5, -2), roof],
    [box(2.6, 3.4, 0.3, [0, 0, 7.05]), '#4b3a2e'], ...[-6, -3.6, 3.6, 6].map((x): Part => [box(1.1, 0.9, 1.3, [x, 6.4, 6.5]), stone]), ...[-5, -2.6, -0.2].map((x): Part => [box(0.8, 1.3, 0.1, [x, 4.6, 0.75]), glass]),
    [box(0.12, 4, 0.12, [1.5, 24, -2.5]), dark], [box(2.2, 1.1, 0.06, [2.6, 26.8, -2.5]), '#c9402f'],
  ];
}

function windmill(): Part[] {
  const sails = [0, 1, 2, 3].flatMap((k): Part[] => {
    const spin = (shape: BufferGeometry) => shape.rotateZ(0.42 + (k * Math.PI) / 2).translate(0, 12.6, 3.7);
    return [[spin(box(0.24, 8.4, 0.16, [0, 0.2, 0])), '#6b4a30'], [spin(box(1.5, 6.6, 0.07, [0.8, 1.7, 0])), white], ...[2.6, 4.4, 6.2].map((y): Part => [spin(box(1.5, 0.1, 0.12, [0.8, y, 0.03])), '#8a6a4d'])];
  });
  return [
    [tube(3.7, 2.4, 11, 8, [0, 0, 0]), cream], [tube(2.75, 2.75, 0.5, 8, [0, 11, 0]), '#7a5c44'], [cone(2.8, 2.9, 8, [0, 11.5, 0]), '#7c4a3f'],
    [box(1.3, 2.3, 0.4, [0, 0, 3.45]), '#5d4a3c'], ...[4.6, 7.8].map((y, i): Part => [box(0.9, 1.2, 0.3, [0, y, 3.05 - i * 0.38]), glass]), [wheel(0.5, 1.6, [0, 12.6, 3], 8), '#5d4a3c'], ...sails,
  ].map(([shape, colour]): Part => [(shape as BufferGeometry).rotateY(0.5), colour as string]);
}

/** One stands in the meadow, and one is on its nest on a pole of so many metres. */
function stork(up = 6.4): Part[] {
  const bird = (at: Vec, turn: number): Part[] => merge([
    [ball(0.95, 0.52, 0.46, [0, 1.12, 0]), white], [box(0.62, 0.3, 0.5, [-0.38, 0.92, 0]), dark], [tapered(0.2, 0.12, 0.6, 0.2, 0.12, [0.42, 1.2, 0]), white], [ball(0.28, 0.24, 0.22, [0.47, 1.86, 0]), white],
    [cone(0.055, 0.52, 5, [0, 0, 0]).rotateZ(-1.75).translate(0.56, 1.84, 0), '#d4502a'], ...[0.1, -0.1].map((z): Part => [box(0.05, 0.92, 0.05, [0.02, 0, z]), '#d4502a']),
  ], turn, at);
  return [...bird([0, 0, 1.6], 2.6), [tube(0.14, 0.11, up, 6, [1.6, 0, -1.4]), '#8a7a6a'], [tube(0.62, 0.95, 0.55, 9, [1.6, up - 0.1, -1.4]), '#8a6a4d'], ...bird([1.6, up + 0.35, -1.4], 0.6)];
}

function deer(): Part[] {
  const one = (at: Vec, turn: number, size: number, hasAntlers: boolean): Part[] => merge([
    [ball(1.3, 0.62, 0.5, [0, 1.12, 0]), '#a3714a'], [ball(0.3, 0.34, 0.3, [-0.62, 1.18, 0], 0), '#efe2cd'], [tapered(0.36, 0.22, 0.72, 0.3, 0.2, [0, 0, 0]).rotateZ(-0.62).translate(0.44, 1.18, 0), '#a3714a'], [ball(0.52, 0.27, 0.24, [0.98, 1.76, 0]), '#a3714a'],
    ...[0.42, -0.42].flatMap((x) => [0.15, -0.15].map((z): Part => [box(0.1, 0.92, 0.1, [x, 0, z]), '#7d5638'])),
    ...(hasAntlers ? [0.12, -0.12].flatMap((z): Part[] => [[box(0.05, 0.7, 0.05, [0, 0, 0]).rotateX(z * 3).translate(0.84, 1.84, z), '#d8c7a4'], [box(0.05, 0.4, 0.05, [0, 0, 0]).rotateZ(-0.8).translate(0.86, 2.09, z * 1.7), '#d8c7a4']]) : [[box(0.05, 0.22, 0.12, [0.82, 1.84, 0.15]), '#a3714a'], [box(0.05, 0.22, 0.12, [0.82, 1.84, -0.15]), '#a3714a']] as Part[]),
  ].map(([shape, colour]): Part => [(shape as BufferGeometry).scale(size, size, size), colour as string]), turn, at);
  return [...one([0, 0, 0], 2.4, 1.1, true), ...one([2.3, 0, 1.5], 3.3, 0.92, false), ...one([-1.6, 0, 2.2], 1.7, 0.72, false)];
}

const hare = (): Part[] => merge([
  [ball(0.62, 0.46, 0.38, [0, 0.3, 0]), '#f7f6f2'], [ball(0.36, 0.32, 0.28, [0.27, 0.52, 0]), '#f7f6f2'], ...[0.07, -0.07].flatMap((z): Part[] => [[box(0.07, 0.42, 0.08, [0, 0, 0]).rotateZ(0.2).translate(0.22, 0.6, z), '#f7f6f2'], [box(0.08, 0.1, 0.09, [0, 0, 0]).rotateZ(0.2).translate(0.14, 0.94, z), dark]]),
  [ball(0.16, 0.16, 0.16, [-0.34, 0.3, 0], 0), white], ...[0.12, -0.12].map((z): Part => [box(0.34, 0.1, 0.1, [0.16, 0, z]), '#e9e6de']),
].map(([shape, colour]): Part => [(shape as BufferGeometry).scale(1.7, 1.7, 1.7), colour as string]), 2.2, [0, 0, 0]);

const tractor = (): Part[] => [
  [tapered(2, 1.8, 0.85, 0.9, 0.8, [0.95, 0.85, 0]), '#3f8a3f'], [box(1.5, 0.35, 1.2, [-0.75, 0.95, 0]), '#3f8a3f'], [tapered(1.5, 1.25, 1.35, 1.3, 1.15, [-0.65, 1.3, 0]), glass], [box(1.45, 0.12, 1.35, [-0.65, 2.65, 0]), '#e8e2cf'], [tube(0.06, 0.06, 0.95, 6, [1.2, 1.65, 0.3]), dark],
  ...[0.95, -0.95].flatMap((z): Part[] => [[wheel(0.88, 0.45, [-0.85, 0.88, z]), '#1d2125'], [wheel(0.42, 0.48, [-0.85, 0.88, z], 8), '#e0b32c'], [wheel(0.5, 0.32, [1.45, 0.5, z * 0.82]), '#1d2125'], [wheel(0.24, 0.35, [1.45, 0.5, z * 0.82], 8), '#e0b32c']]),
];

const bus = (): Part[] => [
  [box(11.4, 1.05, 2.45, [0, 0.42, 0]), '#d9a531'], [box(11.4, 1.15, 2.4, [0, 1.47, 0]), glass], [box(11.4, 0.36, 2.45, [0, 2.62, 0]), '#f2ead6'], ...[-4.3, -2.3, -0.3, 1.7, 3.7, 5.4].flatMap((x) => [1.21, -1.21].map((z): Part => [box(0.16, 1.15, 0.05, [x, 1.47, z]), '#f2ead6'])),
  [box(4, 0.22, 1.7, [-1.5, 2.98, 0]), '#dcd4c0'], [box(0.05, 0.16, 1.9, [5.72, 0.75, 0]), '#f3f1e4'], [box(0.05, 0.16, 1.9, [-5.72, 0.8, 0]), '#a3261d'], ...wheels([3.6, -3.1], 0.5, 1.1),
];

const vanOf = (main: string, low: string): Part[] => [
  [box(4.9, 0.5, 1.95, [0, 0.38, 0]), low], [box(3.4, 1.45, 1.95, [-0.75, 0.88, 0]), main], [tapered(1.55, 0.7, 1.3, 1.92, 1.75, [1.65, 0.88, 0]), glass], [box(0.8, 0.12, 1.75, [1.35, 2.18, 0]), main], [box(1.1, 0.55, 1.93, [1.95, 0.7, 0]), main],
  [box(0.05, 0.16, 1.6, [2.48, 0.72, 0]), '#f3f1e4'], [box(0.05, 0.18, 1.6, [-2.48, 0.85, 0]), '#a3261d'], ...wheels([1.5, -1.5], 0.36, 0.9),
];
const iceCream = (): Part[] => [
  ...vanOf('#fbf3ea', '#e58fa8'), [box(1.7, 0.75, 0.05, [-0.8, 1.35, 1]), '#bfe0dc'], [box(1.9, 0.08, 0.6, [-0.8, 2.12, 1.25]), '#e58fa8'],
  [cone(0.42, 1.05, 8, [0, 0, 0]).rotateX(Math.PI).translate(-0.9, 2.95, 0), '#d7a45c'], [ball(0.95, 0.85, 0.95, [-0.9, 3.65, 0]), '#f7e3c0'], [ball(0.7, 0.62, 0.7, [-0.72, 4.12, 0.1]), '#e58fa8'],
];

const car = (main: string): Part[] => [[box(4.2, 0.36, 1.74, [0, 0.3, 0]), main], [tapered(4.16, 3.7, 0.3, 1.74, 1.6, [0, 0.66, 0]), main], [tapered(2.7, 1.6, 0.46, 1.56, 1.3, [-0.3, 0.96, 0]), glass], [tapered(1.66, 1.5, 0.06, 1.34, 1.24, [-0.3, 1.42, 0]), main], ...wheels([-1.28, 1.3], 0.34, 0.8), [box(0.04, 0.14, 1.5, [2.09, 0.7, 0]), '#f3f1e4'], [box(0.04, 0.13, 1.5, [-2.09, 0.72, 0]), '#a3261d']];
/** White, with flowers on it and cans behind it. */
const weddingCar = (): Part[] => [
  ...car('#fbfaf6'), ...[-0.5, -0.17, 0.17, 0.5].map((z, i): Part => [ball(0.32, 0.26, 0.32, [1.3, 1.02, z], 0), ['#e58fa8', white, '#d9647f', white][i]!]), [box(1.2, 0.03, 0.1, [0, 0, 0]).rotateY(0.5).translate(1.5, 0.98, 0.45), '#e58fa8'], [box(1.2, 0.03, 0.1, [0, 0, 0]).rotateY(-0.5).translate(1.5, 0.98, -0.45), '#e58fa8'],
  ...[0, 1, 2, 3].map((i): Part => [tube(0.09, 0.09, 0.2, 6, [-2.7 - i * 0.42, 0.02, (i % 2 ? 0.3 : -0.3)]), ['#b8c2c8', '#c9402f', '#b8c2c8', '#3f7f9f'][i]!]),
];
const circus = (): Part[] => [
  [box(1.9, 2.3, 2.35, [3.9, 0.5, 0]), '#c9402f'], [box(0.08, 0.95, 2, [4.86, 1.55, 0]), glass], [box(7.4, 0.3, 2.3, [-0.9, 0.75, 0]), dark],
  ...Array.from({ length: 8 }, (_, i): Part => [box(0.92, 2.7, 2.42, [-4.1 + i * 0.92, 1.05, 0]), i % 2 ? white : '#c9402f']), [cone(1, 1, 4, [0, 0, 0]).rotateY(Math.PI / 4).scale(5.2, 1.5, 1.72).translate(-0.9, 3.75, 0), '#e0b32c'],
  [box(0.06, 0.9, 0.06, [-0.9, 5.1, 0]), dark], [box(0.7, 0.4, 0.04, [-0.55, 5.6, 0]), '#3f7f9f'], ...wheels([3.6, -2.6, -3.7], 0.48, 1.05),
];

const balloon = (): Part[] => {
  const parts: Part[] = [];
  const colours = ['#c9402f', '#e8b23a', '#f4f1e8', '#3f7f9f'];
  for (let i = 0; i < 12; i++) parts.push([new SphereGeometry(7.5, 1, 7, (i * Math.PI) / 6, Math.PI / 6, 0, Math.PI * 0.72).scale(1, 1.12, 1).translate(0, 14.5, 0), colours[i % 4]!], [new CylinderGeometry(5.75, 1.5, 5.4, 1, 1, true, (i * Math.PI) / 6 + Math.PI / 2, Math.PI / 6).translate(0, 6.6, 0), colours[i % 4]!]);
  return [...parts, [box(2, 1.4, 2, [0, 0, 0]), '#8a6a4d'], [box(2.2, 0.2, 2.2, [0, 1.35, 0]), '#5d4a3c'], ...[-0.9, 0.9].flatMap((x) => [-0.9, 0.9].map((z): Part => [box(0.08, 2.6, 0.08, [x, 1.5, z]), dark])), [ball(0.4, 0.5, 0.4, [0.4, 1.9, 0.3], 0), '#e0a57c'], [ball(0.4, 0.5, 0.4, [-0.4, 1.9, -0.3], 0), '#e0a57c']];
};

const wagon = (isEngine: boolean): Part[] => [
  [box(12.6, 0.5, 2.5, [0, 0.75, 0]), dark], [box(12.4, 2.4, 2.75, [0, 1.25, 0]), '#ffffff'], [tapered(12.4, 12, 0.5, 2.75, 1.9, [0, 3.65, 0]), '#c3cbd0'],
  ...(isEngine ? [[box(0.1, 0.9, 2.3, [6.2, 2.5, 0]), glass], [box(0.1, 0.18, 2, [6.22, 1.5, 0]), '#f3f1e4']] as Part[] : []), ...[1.4, -1.4].flatMap((z) => Array.from({ length: isEngine ? 2 : 5 }, (_, i): Part => [box(1.5, 0.85, 0.06, [-4.6 + i * 2.3, 2.3, z]), glass])),
  ...[-4.4, 4.4].map((x): Part => [box(2.6, 0.7, 2.1, [x, 0.1, 0]), '#3a4148']),
];

const parts = (thing: Standing | Driving | 'balloon'): Part[] => {
  switch (thing) {
    case 'cow': return [...merge(cow(), 2.2, [0, 0, 0]), ...merge(cow(), 3.6, [2.7, 0, 1.7]), ...merge(cow(), 0.5, [-1.9, 0, 2.3])];
    case 'hay': return [...[[0, 0, 0], [1.8, 0, 0.5], [0.8, 1.32, 0.2], [-1.5, 0, 1.9]].map(([x, y, z], i): Part => [new CylinderGeometry(0.72, 0.72, 1.25, 11).rotateX(Math.PI / 2).rotateY(0.3 * i).translate(x!, y! + 0.72, z!), i % 2 ? '#c9b164' : '#bda255'])];
    case 'church': return [
      [box(11, 6, 7, [-2.5, 0, 0]), cream], [cone(1, 1, 4, [0, 0, 0]).rotateY(Math.PI / 4).scale(8.4, 4.6, 5.6).translate(-2.5, 6, 0), '#a9604c'], [box(4, 12, 4, [4.8, 0, 0]), '#f3ecd9'], [box(4.4, 0.5, 4.4, [4.8, 12, 0]), '#cbbfa9'],
      [cone(3, 7.2, 4, [0, 0, 0]).rotateY(Math.PI / 4).translate(4.8, 12.5, 0), '#56707a'], [box(0.12, 1.5, 0.12, [4.8, 19.5, 0]), '#d9b45a'], [box(0.12, 0.12, 0.8, [4.8, 20.3, 0]), '#d9b45a'], ...[3.55, -3.55].flatMap((z) => [-6, -3, 0].map((x): Part => [box(0.9, 2.4, 0.1, [x, 2.2, z]), glass])), ...[2.05, -2.05].map((z): Part => [new CylinderGeometry(0.75, 0.75, 0.1, 12).rotateX(Math.PI / 2).translate(4.8, 10, z), white]),
    ];
    case 'castle': return castle();
    case 'windmill': return windmill();
    case 'stork': return stork();
    case 'deer': return deer();
    case 'northern-hare': return hare();
    case 'tractor': return tractor();
    case 'bus': return bus();
    case 'ice-cream-van': return iceCream();
    case 'wedding-car': return weddingCar();
    case 'circus-truck': return circus();
    case 'balloon': return balloon();
    case 'police-car': return [];
  }
};

/** The shape of something for the album, with its colours in its corners. */
export const createFind = (thing: Standing | Driving | 'balloon' | 'engine' | 'wagon'): BufferGeometry =>
  (thing === 'police-car' ? createProp('police') : thing === 'engine' || thing === 'wagon' ? join(wagon(thing === 'engine')) : join(parts(thing)));

/** The storks for their sticker, where a high pole would leave no room for them. */
export const createStorks = (): BufferGeometry => join(stork(1.1));

/** Metres around its middle in which a tap counts, and how high that is. */
export const sizeOf: Record<Standing | Driving | 'balloon', readonly [wide: number, up: number]> = {
  cow: [3, 1], hay: [2.4, 1], church: [9, 7], castle: [12, 8], windmill: [7, 8], stork: [2.6, 3.4], deer: [3, 1.2], 'northern-hare': [1.3, 0.6], tractor: [2.4, 1.4], bus: [6, 1.6], 'ice-cream-van': [2.8, 1.8], 'police-car': [2.4, 1], 'wedding-car': [2.4, 1], 'circus-truck': [5, 2.4], balloon: [9, 13],
};
