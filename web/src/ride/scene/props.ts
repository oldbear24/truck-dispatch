import { BoxGeometry, BufferGeometry, ConeGeometry, CylinderGeometry, Float32BufferAttribute, IcosahedronGeometry, SphereGeometry } from 'three';
import { Kit } from '../../garage/models/kit';
import { addDigger } from '../../garage/models/cargo';
import { chance } from '../path';
import type { PropName } from '../stand';
import { createShape, join, tapered } from './shapes';

// Everything that stands at the road where a truck stops. All shapes have their real size, stand on the ground and look along X.

type Part = [shape: BufferGeometry, colour: string];
type Vec = [number, number, number];

const box = (x: number, y: number, z: number, [ax, ay, az]: Vec) => new BoxGeometry(x, y, z).translate(ax, ay + y / 2, az);
const rod = (radius: number, high: number, [x, y, z]: Vec, sides = 6, top = radius) => new CylinderGeometry(top, radius, high, sides, 1).translate(x, y + high / 2, z);
const ball = (x: number, y: number, z: number, at: Vec, detail = 0) => new IcosahedronGeometry(0.5, detail).scale(x, y, z).translate(...at);

const wheels = (xs: readonly number[], radius: number, half: number, rims = '#aab2b8'): Part[] => xs.flatMap((x): Part[] => [
  [new CylinderGeometry(radius, radius, half * 2, 9).rotateX(Math.PI / 2).translate(x, radius, 0), '#1b1f23'], [new CylinderGeometry(radius * 0.55, radius * 0.55, half * 2 + 0.03, 6).rotateX(Math.PI / 2).translate(x, radius, 0), rims],
]);

const [dark, glass, grey, steel, white, orange, yellow, red] = ['#23292f', '#2a3947', '#8d979f', '#aab4bb', '#eef1f3', '#e8711c', '#f0b323', '#b8322a'];

/** An estate car of the police. There is no real emblem on it, only a stripe. */
const police = (): Part[] => [
  [box(4.7, 0.4, 1.82, [0, 0.3, 0]), white], [tapered(4.66, 4.3, 0.34, 1.82, 1.7, [0, 0.7, 0]), white], [tapered(3.3, 2.5, 0.5, 1.64, 1.38, [-0.55, 1.04, 0]), glass], [tapered(2.56, 2.4, 0.07, 1.42, 1.34, [-0.6, 1.53, 0]), white],
  [box(4.5, 0.2, 1.86, [0, 0.56, 0]), '#1f5fae'], [box(1.1, 0.12, 1.88, [0.3, 0.62, 0]), '#f3d94a'], ...wheels([-1.45, 1.45], 0.35, 0.91),
  [box(0.34, 0.13, 1.2, [-0.2, 1.6, 0]), '#2558c7'], [box(0.04, 0.15, 1.5, [2.35, 0.72, 0]), '#f3f1e4'], [box(0.04, 0.16, 1.5, [-2.35, 0.78, 0]), '#a3261d'],
];

const van = (body: string, stripe: string, long = 5.9, high = 2.35): Part[] => [
  [box(long, 0.75, 2, [0, 0.36, 0]), body], [tapered(long, long - 1.1, high - 1.1, 2, 1.86, [-0.1, 1.1, 0]), body], [box(long - 0.3, 0.26, 2.04, [0, 0.78, 0]), stripe],
  [tapered(1.5, 0.9, 0.66, 2.03, 1.9, [long / 2 - 0.95, 1.22, 0]), glass], ...wheels([-long / 2 + 1.1, long / 2 - 1.05], 0.37, 1.01), [box(0.05, 0.18, 1.6, [long / 2 + 0.01, 0.66, 0]), '#f3f1e4'], [box(0.05, 0.3, 1.8, [-long / 2 - 0.01, 0.8, 0]), '#a3261d'],
];
const policeVan = (): Part[] => [...van(white, '#1f5fae'), [box(0.4, 0.15, 1.3, [1, 2.36, 0]), '#2558c7'], [box(1.4, 0.7, 2.02, [-0.9, 1.25, 0]), glass]];

/** The quick service: a modern van with a ladder and tools. */
const serviceNew = (): Part[] => [
  ...van(yellow, '#e0561b', 6.2, 2.5), [box(0.4, 0.17, 1.4, [1.2, 2.5, 0]), orange], [box(3.4, 0.08, 0.5, [-1.2, 2.56, 0.3]), steel], [box(1.9, 0.9, 2.05, [-1.5, 1.15, 0]), '#d9dde0'], [box(0.06, 0.8, 1.5, [-3.13, 1.2, 0]), '#d9dde0'],
];
/** The cheap one: an old round truck with a crane, which has seen better days. */
const serviceOld = (): Part[] => [
  [box(7, 0.3, 0.9, [-0.3, 0.6, 0]), dark], [tapered(1.9, 1.5, 0.95, 2, 1.8, [1.7, 0.8, 0]), '#7f9a86'], [tapered(1.6, 1.15, 0.75, 1.9, 1.6, [1.5, 1.75, 0]), glass], [tapered(1.3, 1.1, 0.14, 1.72, 1.5, [1.5, 2.48, 0]), '#e3d9bf'],
  [tapered(1.2, 0.8, 0.62, 1.5, 1.2, [3, 0.75, 0]), '#7f9a86'], [box(0.08, 0.4, 0.9, [3.6, 0.82, 0]), steel], ...[0.62, -0.62].map((z): Part => [ball(0.16, 0.34, 0.34, [3.45, 1.14, z]), '#f4f1df']),
  [box(3.9, 0.5, 2.1, [-1.75, 0.95, 0]), '#8c6b48'], [box(1.1, 0.7, 1.9, [-0.5, 1.45, 0]), '#b5563c'], [box(0.24, 1.9, 0.24, [-1.6, 1.45, 0]), orange], [box(2.9, 0.2, 0.2, [0, 0, 0]).rotateZ(-0.42).translate(-2.7, 3.7, 0), orange], [box(0.05, 1.3, 0.05, [-4, 2.9, 0]), dark],
  [box(0.3, 0.16, 1.3, [1.45, 2.6, 0]), orange], ...wheels([2.35, -2.5], 0.47, 1, '#b8a06a'),
];
const fireEngine = (): Part[] => [
  [box(7.6, 0.5, 2.3, [0, 0.55, 0]), dark], [box(1.9, 1.9, 2.35, [2.8, 0.9, 0]), red], [box(1.2, 0.75, 2.4, [3.2, 1.85, 0]), glass], [box(5.5, 2.05, 2.35, [-1, 0.95, 0]), red], [box(5.2, 0.8, 2.4, [-1, 1.15, 0]), '#c9d0d4'], [box(5.3, 0.16, 2.42, [-1, 2.1, 0]), white],
  [box(5.6, 0.14, 0.7, [-0.6, 3.1, 0]), steel], [box(0.4, 0.2, 1.7, [2.7, 2.8, 0]), '#2558c7'], ...wheels([2.5, -2.4], 0.5, 1.17),
];

/** A truck from near by but not the one that matters, so it has few corners. */
const lorry = (cab: string, trailer: string): Part[] => [
  [box(2.2, 2.35, 2.45, [3.6, 0.85, 0]), cab], [tapered(2.1, 1.3, 0.55, 2.3, 2, [3.55, 3.2, 0]), cab], [box(0.06, 0.85, 2.2, [4.71, 2.05, 0]), glass], [box(1.1, 0.7, 2.49, [3.9, 2.1, 0]), glass], [box(0.12, 0.5, 2.46, [4.72, 0.55, 0]), dark], [box(0.05, 0.2, 2, [4.78, 0.95, 0]), '#f3f1e4'],
  [box(10, 0.25, 1.1, [-1.8, 0.85, 0]), dark], [box(9.2, 2.7, 2.5, [-2.7, 1.2, 0]), trailer], [box(9.24, 0.14, 2.54, [-2.7, 3.84, 0]), white], [box(0.06, 2.5, 2.3, [-7.32, 1.3, 0]), white], [box(0.08, 0.16, 2.3, [-7.34, 0.85, 0]), '#a3261d'],
  ...wheels([3.36, 0, -3.9, -5, -6.1], 0.5, 1.22),
];

/** What is below every trailer, with its legs down because no truck holds it. */
const frame = (): Part[] => [
  [box(9.6, 0.25, 1.1, [-2.7, 0.9, 0]), dark], ...[0.7, -0.7].map((z): Part => [box(0.16, 1.05, 0.16, [0.6, 0, z]), steel]), [box(0.08, 0.16, 2.3, [-7.34, 0.85, 0]), '#a3261d'], ...wheels([-3.9, -5, -6.1], 0.5, 1.22),
];

/** Something very large on a low trailer, with its own lights. */
const special = (): Part[] => [
  ...lorry('#3f6f8f', '#3f6f8f').slice(0, 6), [box(9, 0.25, 1.1, [1, 0.85, 0]), dark], [box(17, 0.4, 2.9, [-6, 0.75, 0]), yellow], [new CylinderGeometry(1.75, 1.75, 12, 12).rotateZ(Math.PI / 2).translate(-6.4, 2.95, 0), '#dfe5e8'], [new CylinderGeometry(1.8, 1.8, 0.4, 12).rotateZ(Math.PI / 2).translate(-2, 2.95, 0), '#7e8b94'],
  [new CylinderGeometry(1.8, 1.8, 0.4, 12).rotateZ(Math.PI / 2).translate(-10.6, 2.95, 0), '#7e8b94'], [box(0.08, 0.5, 2.8, [-14.6, 1.2, 0]), red], ...wheels([3.36, 0, -1.3, -9, -10.2, -11.4, -12.6], 0.46, 1.3),
];

const forklift = (): Part[] => [
  [box(1.7, 0.7, 1.05, [-0.2, 0.25, 0]), orange], [box(0.5, 0.5, 1, [-0.85, 0.9, 0]), dark], ...[0.45, -0.45].flatMap((z): Part[] => [[box(0.07, 1.25, 0.07, [-0.7, 0.95, z]), dark], [box(0.07, 1.25, 0.07, [0.45, 0.95, z]), dark], [box(0.09, 2, 0.09, [0.72, 0.15, z * 0.7]), steel], [box(1.1, 0.06, 0.12, [1.25, 0.16, z * 0.6]), steel]]),
  [box(1.3, 0.06, 1.05, [-0.12, 2.18, 0]), dark], [box(0.95, 0.12, 1.1, [1.35, 0.22, 0]), '#a67d4e'], [box(0.9, 0.85, 1, [1.35, 0.34, 0]), '#c9a877'], ...wheels([0.35, -0.75], 0.24, 0.52), ...person('#e8711c', '#36424f', '#2b2320', 'sit').map(([shape, colour]): Part => [shape.translate(-0.3, 0.35, 0), colour]),
];

/** Somebody who stands, works or sits. */
function person(jacket: string, trousers: string, hair: string, pose: 'stand' | 'work' | 'sit' | 'halt' = 'stand', hat?: string, skin = '#e0a57c'): Part[] {
  const [hip, lean] = [pose === 'sit' ? 0.5 : 0.86, pose === 'work' ? 0.55 : 0];
  const upper: Part[] = [
    [tapered(0.24, 0.27, 0.58, 0.36, 0.46, [0, 0, 0]), jacket], [ball(0.21, 0.26, 0.2, [0.02, 0.76, 0]), skin], [ball(0.23, 0.17, 0.225, [-0.02, 0.84, 0]), hat ?? hair],
    ...[1, -1].map((side): Part => {
      const up = pose === 'halt' && side < 0;
      return [box(0.1, 0.56, 0.1, [0, 0, 0]).translate(0, -0.56, 0).rotateZ(up ? 2.5 : pose === 'work' ? 1.1 : pose === 'sit' ? 1.0 : 0.12).translate(0, 0.54, side * 0.28), jacket];
    }),
  ];
  const legs: Part[] = pose === 'sit' ? [[box(0.42, 0.15, 0.34, [0.18, hip - 0.08, 0]), trousers]] : [0.1, -0.1].map((z): Part => [box(0.15, hip, 0.14, [pose === 'work' ? -0.04 + z : z * 0.4, 0, z]), trousers]);
  return [...legs, ...upper.map(([shape, colour]): Part => [shape.rotateZ(-lean).translate(0, hip, 0), colour])];
}
/** A vest that one sees from far away. */
const vest = (parts: Part[]): Part[] => [...parts, [box(0.3, 0.09, 0.47, [0, 1.12, 0]), '#eef2d0']];

const sheep = (): Part[] => [[ball(1.05, 0.66, 0.56, [0, 0.66, 0], 1), '#ece7da'], [ball(0.3, 0.26, 0.2, [0.62, 0.86, 0]), '#3a3230'], ...[0.3, -0.3].flatMap((x) => [0.14, -0.14].map((z): Part => [box(0.09, 0.42, 0.09, [x, 0, z]), '#3a3230']))];
const cow = (): Part[] => [[box(1.7, 0.75, 0.62, [0, 0.72, 0]), '#f0ebe2'], [box(0.6, 0.5, 0.64, [-0.2, 0.96, 0]), '#5a4032'], [box(0.42, 0.34, 0.3, [1.12, 1.2, 0]), '#5a4032'], [box(0.14, 0.2, 0.26, [1.38, 1.18, 0]), '#e3b7a0'], ...[0.62, -0.62].flatMap((x) => [0.2, -0.2].map((z): Part => [box(0.14, 0.74, 0.14, [x, 0, z]), '#f0ebe2']))];

const stripes = (long: number, y: number, parts = 6): Part[] => Array.from({ length: parts }, (_, i): Part => [box(long / parts, 0.24, 0.06, [((i + 0.5) / parts - 0.5) * long, y, 0]), i % 2 ? white : red]);

function sign(ground: string, mark: Part[], width = 1.5, high = 1.5): Part[] {
  return [[box(0.1, 2 + high, 0.1, [0, 0, 0]), grey], [box(0.05, high, width, [-0.08, 2, 0]), white], [box(0.04, high - 0.12, width - 0.12, [-0.1, 2.06, 0]), ground], ...mark];
}

/** A white P, or a truck on a plate. */
const parkMark = (): Part[] => [[box(0.04, 1, 0.2, [-0.13, 2.25, -0.25]), white], [box(0.04, 0.18, 0.55, [-0.13, 3.07, 0.02]), white], [box(0.04, 0.18, 0.55, [-0.13, 2.66, 0.02]), white], [box(0.04, 0.55, 0.18, [-0.13, 2.68, 0.24]), white]];
const scaleMark = (): Part[] => [[box(0.04, 0.12, 1, [-0.13, 2.2, 0]), white], [box(0.04, 0.4, 0.62, [-0.13, 2.5, 0.1]), white], [box(0.04, 0.28, 0.22, [-0.13, 2.5, -0.35]), white], [box(0.04, 0.22, 0.08, [-0.13, 2.32, 0]), white], [box(0.04, 0.12, 0.7, [-0.13, 3.05, 0]), white]];

const pumpMark = (): Part[] => [[box(0.04, 0.95, 0.5, [-0.13, 2.25, -0.12]), white], [box(0.05, 0.28, 0.3, [-0.14, 2.8, -0.12]), '#1c57a5'], [box(0.04, 0.1, 0.72, [-0.13, 2.2, -0.12]), white], [box(0.04, 0.75, 0.08, [-0.13, 2.4, 0.4]), white], [box(0.04, 0.08, 0.28, [-0.13, 2.4, 0.26]), white]];

/** A pump with its hose. The display looks to the truck and away from it. */
const pump = (high = 1.75): Part[] => [
  [box(0.62, high, 0.5, [0, 0.16, 0]), white], [box(0.64, 0.36, 0.52, [0, high - 0.2, 0]), '#2f7f5f'], [box(0.44, 0.3, 0.54, [0, high - 0.62, 0]), dark], [box(0.06, high * 0.6, 0.06, [0.42, high * 0.36, -0.1]), dark], [box(0.16, 0.22, 0.12, [0.38, high * 0.55, -0.16]), '#2f7f5f'],
];

function digger(): BufferGeometry {
  const kit = new Kit(true);
  kit.coats[0] = { main: yellow, second: yellow, rims: yellow, scheme: 'plain', area: [0, 0, 1, 1] };
  addDigger(kit, [0, 0, 0]);
  const shape = kit.body.build();
  const plain = shape.toNonIndexed();
  for (const name of ['normal', 'surface', 'glow', 'care']) plain.deleteAttribute(name);
  plain.setAttribute('uv', new Float32BufferAttribute(new Float32Array(plain.getAttribute('position').count * 2), 2));
  return plain;
}

function parts(name: PropName): Part[] {
  switch (name) {
    case 'police': return police();
    case 'policeVan': return policeVan();
    case 'serviceNew': return serviceNew();
    case 'serviceOld': return serviceOld();
    case 'fireEngine': return fireEngine();
    case 'lorry': return lorry('#b8453a', '#e4e8eb');
    case 'lorryBlue': return lorry('#e4e8eb', '#3a6ea5');
    case 'lorryGreen': return lorry('#4d8a55', '#e6dcc0');
    case 'special': return special();
    case 'trailerClosed': return [...frame(), [box(9.2, 2.7, 2.5, [-2.7, 1.2, 0]), '#e4e8eb'], [box(9.24, 0.14, 2.54, [-2.7, 3.84, 0]), white], [box(8.8, 0.3, 2.54, [-2.7, 1.3, 0]), '#8d979f']];
    case 'trailerTipper': return [...frame(), [tapered(8.2, 9.2, 1.7, 2.1, 2.5, [-2.7, 1.2, 0]), '#8597a8'], [box(8.8, 0.06, 2.2, [-2.7, 2.86, 0]), '#3b444c']];
    case 'trailerFrame': return [...frame(), ...[1.6, -2.6, -7].map((x): Part => [box(0.3, 0.2, 2.4, [x, 1.1, 0]), '#5d6b75'])];
    case 'forklift': return forklift();
    case 'wreck': return [[box(4.2, 0.36, 1.74, [0, 0.2, 0]), '#2a2523'], [tapered(4.16, 3.7, 0.3, 1.74, 1.6, [0, 0.56, 0]), '#3b322e'], [tapered(2.7, 1.6, 0.46, 1.56, 1.3, [-0.3, 0.86, 0]), '#191614'], ...wheels([-1.28, 1.3], 0.3, 0.88, '#38322f')];
    case 'barrier': return [...stripes(3.4, 0.95), ...stripes(3.4, 0.5), ...[-1.3, 1.3].flatMap((x): Part[] => [[box(0.08, 1.2, 0.08, [x, 0, 0]), grey], [box(0.3, 0.12, 0.9, [x, 0, 0]), dark]]), ...[-1, 1].map((x): Part => [rod(0.11, 0.24, [x, 1.22, 0]), orange])];
    case 'cone': return [[box(0.42, 0.05, 0.42, [0, 0, 0]), dark], [new ConeGeometry(0.17, 0.72, 7).translate(0, 0.4, 0), orange], [new CylinderGeometry(0.085, 0.115, 0.15, 7, 1, true).translate(0, 0.45, 0), white]];
    case 'triangle': return [0, 1, 2].map((i): Part => [box(0.05, 0.1, 0.72, [0, -0.36, 0]).rotateX((i * 2 * Math.PI) / 3).translate(0, 0.5, 0), '#d8301f']).concat([[box(0.4, 0.04, 0.5, [0, 0.02, 0]), dark]]);
    case 'mast': return [[box(1.1, 0.7, 0.9, [0, 0.1, 0]), yellow], [rod(0.07, 6, [0, 0.8, 0]), grey], [box(0.5, 0.5, 1.7, [0.1, 6.2, 0]), '#fff3d0'], [box(0.3, 0.56, 1.76, [-0.12, 6.17, 0]), dark]];
    case 'lampPost': return [[rod(0.12, 8, [0, 0, 0], 5, 0.07), grey], [box(0.12, 0.1, 2.6, [0, 7.9, 0]), grey], ...[1.2, -1.2].map((z): Part => [box(0.32, 0.12, 0.8, [0, 7.86, z]), '#fff3d0'])];
    case 'parkSign': return sign('#1c57a5', parkMark());
    case 'checkSign': return sign('#1c57a5', scaleMark());
    case 'fuelSign': return sign('#1c57a5', pumpMark());
    case 'worksSign': return sign(yellow, [[box(0.04, 0.7, 0.2, [-0.13, 2.45, 0]), dark], [box(0.04, 0.2, 0.2, [-0.13, 2.18, 0]), dark]], 1.3, 1.3);
    case 'worker': return vest(person(orange, '#3c4854', '#2b2320', 'work', yellow));
    case 'mechanic': return person('#2f5d94', '#2f5d94', '#4a3125', 'work', '#2a3c55');
    case 'officer': return person('#25395c', '#25395c', '#2b2320', 'stand', '#1b2a47', '#eebb95');
    case 'flagman': return [...vest(person(orange, '#3c4854', '#6f4526', 'halt', yellow)), [rod(0.03, 0.9, [-0.36, 1.55, 0.28]), grey], [new CylinderGeometry(0.3, 0.3, 0.04, 8).rotateZ(Math.PI / 2).translate(-0.38, 2.6, 0.28), red]];
    case 'crew': return person('#2e3338', '#4b5a6a', '#9c6433', 'stand');
    case 'marcher': return person('#8a5a8f', '#4b5a6a', '#6f4526', 'stand');
    case 'marcherSign': return [...person('#3f7f74', '#3c4854', '#2b2320', 'halt'), [rod(0.03, 1.3, [-0.34, 1.4, 0.28]), '#a67d4e'], [box(0.05, 0.7, 1, [-0.34, 2.5, 0.28]), '#f4efe0'], [box(0.06, 0.1, 0.7, [-0.34, 2.95, 0.28]), red], [box(0.06, 0.1, 0.5, [-0.34, 2.72, 0.28]), red]];
    case 'camera': return [...[0, 2.1, 4.2].map((turn): Part => [box(0.05, 1.45, 0.05, [0, 0, 0]).rotateZ(0.3).rotateY(turn).translate(Math.cos(turn) * 0.42, 0, -Math.sin(turn) * 0.42), dark]), [box(0.55, 0.32, 0.26, [0.05, 1.42, 0]), dark], [new CylinderGeometry(0.12, 0.09, 0.3, 8).rotateZ(-Math.PI / 2).translate(0.45, 1.6, 0), '#4a535b'], [new CylinderGeometry(0.17, 0.17, 0.08, 9).rotateX(Math.PI / 2).translate(-0.1, 1.9, 0), dark]];
    case 'spotlight': return [...[0, 2.1, 4.2].map((turn): Part => [box(0.05, 2.6, 0.05, [0, 0, 0]).rotateZ(0.2).rotateY(turn).translate(Math.cos(turn) * 0.5, 0, -Math.sin(turn) * 0.5), dark]), [box(0.4, 0.9, 1.1, [0, 2.5, 0]), dark], [box(0.05, 0.76, 0.96, [0.21, 2.57, 0]), '#fff3d0']];
    case 'kiosk': return [[box(6.5, 2.7, 3.6, [0, 0, 0]), '#e6dcc0'], [box(7.3, 0.22, 4.6, [0, 2.7, 0]), '#a5523c'], [box(2.6, 1.1, 0.06, [-1.2, 1.1, -1.82]), glass], [box(2.8, 0.1, 0.7, [-1.2, 1, -2.1]), '#8c6b48'], [box(1, 2.1, 0.06, [1.9, 0, -1.82]), '#5d6b75'], [box(2.6, 0.5, 0.08, [-1.2, 2.2, -1.86]), '#c9402f'], [box(0.7, 0.9, 0.7, [4.2, 0, -1.4]), '#4d8a55']];
    case 'pump': return [[box(2.6, 0.16, 0.9, [0, 0, 0]), '#c9c5ba'], ...pump(1.95), ...[1.12, -1.12].map((x): Part => [rod(0.08, 0.95, [x, 0.16, 0]), yellow])];
    // The roof over the pumps for cars. Nobody pays for a name on it.
    case 'canopy': return [
      [box(13, 0.55, 8, [0, 4.6, 0]), white], [box(13.06, 0.22, 8.06, [0, 4.76, 0]), '#2f7f5f'], ...[-3.6, 3.6].map((x): Part => [box(0.34, 4.6, 0.34, [x, 0, 0]), grey]), [box(10.4, 0.16, 0.9, [0, 0, 0]), '#c9c5ba'],
      ...[-1.6, 1.6].flatMap((x) => pump().map(([shape, colour]): Part => [shape.translate(x, 0, 0), colour])), ...[-4, 0, 4].flatMap((x) => [-2.2, 2.2].map((z): Part => [box(0.9, 0.06, 0.5, [x, 4.56, z]), '#fff3d0'])),
    ];
    case 'bench': return [[box(1.9, 0.08, 0.7, [0, 0.74, 0]), '#a67d4e'], ...[0.75, -0.75].map((z): Part => [box(1.9, 0.07, 0.3, [0, 0.44, z]), '#a67d4e']), ...[0.7, -0.7].map((x): Part => [box(0.1, 0.74, 1.5, [x, 0, 0]), grey])];
    case 'scaleHouse': return [[box(4.4, 2.8, 2.8, [0, 0, 0]), '#dfe4e7'], [box(5, 0.24, 3.4, [0, 2.8, 0]), '#5d6b75'], [box(2.6, 1.2, 0.06, [-0.5, 1.15, -1.42]), glass], [box(0.06, 1.2, 1.6, [2.22, 1.15, -0.4]), glass], [box(0.9, 2.1, 0.06, [1.5, 0, -1.42]), '#1c57a5'], [box(4.42, 0.2, 2.82, [0, 0.3, 0]), '#1c57a5']];
    // A plate of steel in the ground, in a frame of concrete
    case 'scale': return [[box(15.6, 0.05, 3.7, [0, 0, 0]), '#b5b3ab'], ...[-5, 0, 5].map((x): Part => [box(4.8, 0.05, 3.1, [x, 0.03, 0]), '#6d7780']), ...[1.7, -1.7].map((z): Part => [box(15.6, 0.09, 0.14, [0, 0.02, z]), yellow])];
    case 'ramp': return [
      [box(30, 6.4, 6.6, [0, 0, 0.7]), '#cfd6da'], [box(30.4, 0.5, 7, [0, 6.4, 0.7]), '#5d6b75'], [box(30, 1.1, 1.4, [0, 0, -3.2]), '#a3a29b'], [box(30, 0.2, 0.12, [0, 0.9, -3.92]), yellow], [box(28, 0.18, 2.6, [0, 4.4, -3.7]), '#7d8b97'],
      ...[-11, -5.5, 0, 5.5, 11].flatMap((x): Part[] => [[box(3.2, 3, 0.1, [x, 1.1, -2.62]), x === 0 ? '#3b444c' : '#e9ecee'], [box(3.5, 0.2, 0.2, [x, 4.1, -2.66]), dark]]),
    ];
    case 'pallets': return [0, 1, 2].flatMap((i): Part[] => [[box(1.2, 0.14, 1, [i * 1.5 - 1.5, 0, 0]), '#a67d4e'], [box(1.1, 0.8 + 0.3 * (i % 2), 0.92, [i * 1.5 - 1.5, 0.14, 0]), ['#c9a877', '#5f8fb0', '#d9d2c4'][i]!]]);
    // It lets coal or sand fall into a trailer from above.
    case 'hopper': return [...[-3.4, 3.4].flatMap((x) => [2.6, -2.6].map((z): Part => [box(0.4, 7, 0.4, [x, 0, z]), '#5d6b75'])), [box(7.6, 0.4, 5.8, [0, 6.6, 0]), '#5d6b75'], [tapered(2.4, 6.4, 1.9, 1.6, 4.8, [0, 4.75, 0]), steel], [box(6.6, 2.4, 5, [0, 6.8, 0]), steel], [box(1.4, 0.6, 1.2, [0, 4.2, 0]), dark], [box(1, 0.9, 13, [0, 0, 0]).rotateX(0.62).translate(0, 5.2, 7.6), '#7d8b97']];
    case 'heap': return [[new ConeGeometry(3.4, 2.4, 9).translate(0, 1.2, 0), '#8b8780'], [new ConeGeometry(2, 1.5, 7).translate(2.2, 0.75, 1), '#7b7770']];
    // A crane over the lanes. What moves on it are the next three.
    case 'gantry': return [...[-5, 5].flatMap((x) => [-6.4, 7.6].map((z): Part => [box(0.6, 9.4, 0.6, [x, 0, z]), '#c9402f'])), ...[-5, 5].map((x): Part => [box(0.7, 0.9, 15, [x, 9.2, 0.6]), '#c9402f']), ...[-6.4, 7.6].map((z): Part => [box(10.6, 0.6, 0.5, [0, 9.2, z]), '#c9402f']), [box(12.2, 2.5, 2.44, [0, 0, 5.4]), '#d98a1f']];
    case 'trolley': return [[box(9.6, 0.7, 2.4, [0, 9.9, 0]), dark]];
    case 'rope': return [-4, 4].map((x): Part => [box(0.07, 1, 0.07, [x, 0, 0]), dark]);
    case 'container': return [[box(12.2, 2.5, 2.44, [0, 0, 0]), '#2f6fb8']];
    case 'grain': return [[new CylinderGeometry(0.16, 0.34, 2.7, 6).translate(0, 2.95, 0), '#d3b36a']];
    case 'boxes': return Array.from({ length: 6 }, (_, i): Part => [box(0.7 + 0.3 * chance(i, 3), 0.55 + 0.2 * chance(i, 4), 0.7, [0, 0, 0]).rotateY(i * 1.3).translate((chance(i, 1) - 0.5) * 3.6, i === 5 ? 0.5 : 0, (chance(i, 2) - 0.5) * 2), ['#c9a877', '#b8935f', '#d8bc8c'][i % 3]!]);
    case 'tree': return [[new CylinderGeometry(0.16, 0.34, 8, 7).rotateZ(-Math.PI / 2).translate(0, 0.42, 0), '#6b4a30'], ...([[4.4, 0.9, 0, 3], [5.6, 1, 1.1, 2.4], [5.7, 0.8, -1.2, 2.5], [6.9, 0.8, 0.1, 2.1]] as const).map(([x, y, z, size], i): Part => [ball(size, size * 0.72, size, [x, y, z]), ['#4c8a52', '#5f9a4c', '#74a84f'][i % 3]!]), [new CylinderGeometry(0.9, 0.5, 0.5, 7).rotateZ(-Math.PI / 2).translate(-4.1, 0.55, 0), '#5a4032']];
    case 'fountain': return [[new ConeGeometry(0.9, 4.2, 8, 1, true).rotateX(Math.PI).translate(0, 2.1, 0), '#9cc7e4'], [new SphereGeometry(0.95, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.6, 1).translate(0, 4.1, 0), '#d5e9f5']];
    case 'puddle': return [[new CylinderGeometry(4.6, 4.6, 0.04, 14).scale(1, 1, 0.55).translate(0, 0.02, 0), '#5d8fb3']];
    case 'pit': return [[box(3.6, 0.05, 1.8, [0, 0, 0]), '#3a332c'], [new ConeGeometry(0.9, 0.7, 7).translate(-0.4, 0.35, 1.5), '#7d6550'], [box(3.9, 0.07, 0.12, [0, 0, 0.95]), '#c9c5ba'], [box(3.9, 0.07, 0.12, [0, 0, -0.95]), '#c9c5ba']];
    case 'sheep': return sheep();
    case 'cow': return cow();
    default: return [];
  }
}

/** The shape of a prop. Its colours are in its corners. */
export function createProp(name: PropName): BufferGeometry {
  if (name === 'digger') return digger();
  if (name === 'car') return createShape('car', true, false);
  return join(parts(name));
}

