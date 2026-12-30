import { BufferGeometry, Float32BufferAttribute, Mesh } from 'three';
import type { BuildingLevel } from '../plots';
import { arc, type Builder, type Look, type Point, turned, type Vec } from './kit';
import { dark, shiny } from './looks';
import { museumGlass } from './materials';
import { door, matt, pane, wallLamp, warm } from './props';

// The museum: a small arched hall for one vehicle, then a hall of glass for three, and in the end a house with a great vault for six,
// for which people come from far away. Its front looks along Z.

const [plum, cream, brass] = ['#8c3a5e', '#f3ece0', '#d6a33c'];
const coat: Look = { gloss: 0.4 };
const plain: Look = { gloss: 0.2 };
const metal: Look = { gloss: 0.7, metal: 0.6 };
const white = '#eef1f3';
/** Walls and floors inside. At night, the whole hall shines. */
const inside: Look = { ...plain, isDry: true, glow: '#ffcf8f', glowPower: 0.16 };

/** Where a glass roof ends on both sides, how high its walls are, and how high its arch rises above them. */
interface Vault { x: Point; z: Point; foot: number; wall: number; rise: number; steps: number; ribs: number }
const vaults: Record<BuildingLevel, Vault | null> = {
  1: { x: [-5.6, 2.9], z: [-4.9, 2.9], foot: 0, wall: 2.5, rise: 2.0, steps: 8, ribs: 4 },
  2: null,
  3: { x: [-6.1, 6.1], z: [-4.9, 2.7], foot: 4.7, wall: 3.0, rise: 2.4, steps: 10, ribs: 6 },
};
/** The line of a rib, from the right foot over the top to the left one. */
function line({ x: [from, to], foot, wall, rise, steps }: Vault): Point[] {
  const [middle, half] = [(from + to) / 2, (to - from) / 2];
  return [[to, foot], ...arc([0, 0], 1, 0, 180, steps).map(([c, s]): Point => [middle + c * half, foot + wall + s * rise]), [from, foot]];
}

/** A steering wheel of brass, the sign of the museum. */
function wheelSign(b: Builder, [x, y, z]: Vec, r: number): void {
  const look: Look = { ...metal, glow: '#ffb81c', glowPower: 0.35 };
  b.place([x, y, z], {}, () => {
    b.add(turned([[r * 0.84, -0.07], [r, -0.07], [r, 0.07], [r * 0.84, 0.07], [r * 0.84, -0.07]], 24), brass, look);
    for (const turn of [0, 120, 240]) b.place([0, 0, 0], { z: turn }, () => b.box([r * 0.17, r * 0.9, 0.1], [0, 0, 0], brass, look));
    b.rod(r * 0.24, 0.18, [0, 0, 0], 'z', plum, coat, 14);
  });
}

/** A cup on its foot. */
function cup(b: Builder, [x, y, z]: Vec, size: number): void {
  b.block([0.3 * size, 0.12 * size, 0.3 * size], [x, y, z], dark, plain, 0.02);
  b.rod(0.04 * size, 0.2 * size, [x, y + 0.22 * size, z], 'y', brass, shiny, 6);
  b.rod(0.08 * size, 0.34 * size, [x, y + 0.48 * size, z], 'y', brass, shiny, 10, 0.2 * size);
  for (const side of [-1, 1]) b.box([0.14 * size, 0.05 * size, 0.05 * size], [x + side * 0.22 * size, y + 0.52 * size, z], brass, shiny);
}

/** A stand with a cup under glass. */
function showcase(b: Builder, [x, y, z]: Vec): void {
  b.block([0.75, 0.95, 0.75], [x, y, z], cream, plain, 0.04);
  b.box([0.82, 0.07, 0.82], [x, y + 0.95, z], plum, coat);
  cup(b, [x, y + 1.02, z], 1.25);
}

/** What hangs on a wall: postcards from all countries, and number plates of trucks that do not drive any more. */
function pictures(b: Builder, [x, y, z]: Vec, count: number, step: number, turn = 0): void {
  const colours = ['#5b9bd0', '#e0a93e', '#6fa85c', '#c96a4b', '#8f77b5', '#4fa3a0'];
  b.place([x, y, z], { y: turn }, () => {
    for (let i = 0; i < count; i++) {
      const at = (i - (count - 1) / 2) * step;
      if (i % 3 === 1) {
        b.box([1.0, 0.24, 0.05], [at, 0.3, 0], '#f6f7f7', plain).box([0.12, 0.24, 0.055], [at - 0.45, 0.3, 0], '#1b4fae', plain);
        b.box([0.66, 0.1, 0.056], [at + 0.08, 0.37, 0], '#22272c', plain);
      } else {
        b.box([0.92, 0.72, 0.05], [at, 0.04, 0], '#ffffff', plain).box([0.78, 0.56, 0.058], [at, 0.12, 0], colours[(i * 2 + count) % 6]!, plain);
        b.box([0.78, 0.18, 0.06], [at, 0.12, 0], '#4d6b45', plain);
      }
    }
  });
}

/** The floor under one vehicle: a low stand with an edge of brass, and warm light on it. */
function stand(b: Builder, { x, y, z, turn }: Stand, isRound: boolean): void {
  b.place([x, y - standHigh, z], { y: turn }, () => {
    if (isRound) b.rod(3.7, 0.12, [0, 0.06, 0], 'y', '#c9ced2', { ...plain, isDry: true }, 28).rod(3.45, standHigh, [0, standHigh / 2, 0], 'y', '#5b4a52', { ...inside, gloss: 0.35, glowPower: 0.12 }, 28);
    else b.block([7.1, standHigh - 0.04, 3.1], [0, 0, 0], brass, { ...metal, isDry: true }, 0.03).box([6.96, 0.05, 2.96], [0, standHigh - 0.05, 0], '#5b4a52', { ...inside, gloss: 0.35, glowPower: 0.12 });
  });
  b.lightOnGround([x, z], isRound ? [8, 8] : [4.4, 8], '#ffd9a0', 0.55, y + 0.02);
}

/** Posts of brass with a red rope between them. */
function rope(b: Builder, points: readonly Point[], y = 0): void {
  if (b.isRaw) return;
  for (const [x, z] of points) b.rod(0.045, 0.85, [x, y + 0.425, z], 'y', brass, metal, 6).rod(0.14, 0.04, [x, y + 0.02, z], 'y', brass, metal, 8);
  points.slice(1).forEach(([x, z], i) => {
    const [px, pz] = points[i]!;
    b.bar([px, y + 0.8, pz], [(px + x) / 2, y + 0.62, (pz + z) / 2], 0.06, '#b02f3a', plain).bar([(px + x) / 2, y + 0.62, (pz + z) / 2], [x, y + 0.8, z], 0.06, '#b02f3a', plain);
  });
}

/** Ribs and bars that carry the glass. */
function skeleton(b: Builder, vault: Vault, colour: string): void {
  const [points, { z: [back, front], ribs }] = [line(vault), vault];
  for (let i = 0; i <= ribs; i++) {
    const z = back + ((front - back) * i) / ribs;
    points.slice(1).forEach(([x, y], k) => { const [px, py] = points[k]!; b.bar([px, py, z], [x, y, z], i === ribs ? 0.24 : 0.15, colour, coat); });
  }
  for (const [x, y] of points.slice(1, -1).filter((_, k) => k % 2 === 0)) b.box([0.1, 0.1, front - back], [x, y - 0.05, (front + back) / 2], colour, coat);
}

/** A straight glass house: where it is, and how many windows it has along X and Z. */
const house = { x: [-6.15, 6.15] as Point, z: [-4.95, 2.85] as Point, high: 5, across: 6, deep: 4 };

function archedHall(b: Builder): void {
  const vault = vaults[1]!;
  const { x: [left, right], z: [back, front] } = vault;
  b.box([right - left + 0.2, 0.06, front - back + 0.3], [(left + right) / 2, 0, (front + back) / 2], '#b9b2a6', inside);
  stand(b, standsOf(1)[0]!, true);
  // Only the back wall is of stone, and below the glass runs a low wall.
  const outline = line(vault);
  b.profile(outline.toReversed(), 0.24, cream, inside, 0, back - 0.02);
  for (const x of [left, right]) b.block([0.34, 0.75, front - back], [x, 0, (front + back) / 2], cream, plain, 0.04);
  skeleton(b, vault, white);
  pictures(b, [(left + right) / 2, 1.45, back + 0.14], 5, 1.35);
  wheelSign(b, [(left + right) / 2, 5.1, front + 0.02], 0.72);
  b.block([0.3, 0.5, 0.2], [(left + right) / 2, 4.4, front], plum, coat, 0.03);
  // The house where one buys a ticket
  b.block([2.7, 2.7, 3.4], [4.75, 0, -2.4], plum, plain, 0.06).block([3.0, 0.22, 3.7], [4.75, 2.7, -2.4], cream, coat, 0.05);
  pane(b, [4.3, 1.05, -0.68], [1.2, 1.05], 0.8);
  door(b, [5.55, 0, -0.7], '#5b2540');
  b.block([2.9, 0.12, 1.1], [4.75, 2.45, -0.3], brass, coat, 0.03);
  pane(b, [4.75, 1.2, -4.12], [1.3, 0.9], 0.4, 180);
  cup(b, [4.75, 2.92, -1.6], 2.2);
  wallLamp(b, [3.65, 2.2, -0.75], 4.5);
  showcase(b, [3.95, 0, 1.3]);
  showcase(b, [5.45, 0, 1.3]);
  rope(b, [[-4.9, 3.5], [-3.1, 4.0], [-1.3, 4.1], [0.5, 4.0], [2.2, 3.5]]);
}

function glassHall(b: Builder): void {
  const { x: [left, right], z: [back, front], high, across, deep } = house;
  const [w, d, middle] = [right - left, front - back, (front + back) / 2];
  b.box([w, 0.06, d], [0, 0, middle], '#b9b2a6', inside);
  for (const at of standsOf(2)) stand(b, at, false);
  b.block([w, high - 0.4, 0.26], [0, 0, back], cream, inside, 0.03);
  for (const x of [left, right]) b.block([0.3, 0.85, d], [x, 0, middle], cream, plain, 0.04);
  // Posts, and around the roof a band in the colour of the museum
  for (let i = 0; i <= across; i++) {
    const x = left + (w * i) / across;
    if (i !== across / 2) b.box([0.14, high - 0.5, 0.14], [x, 0, front], white, coat);
    b.box([0.12, 0.16, d], [x, high - 0.02, middle], white, coat);
  }
  for (let i = 1; i < deep; i++) {
    const z = back + (d * i) / deep;
    for (const x of [left, right]) b.box([0.14, high - 0.5, 0.14], [x, 0, z], white, coat);
    b.box([w, 0.12, 0.12], [0, high, z], white, coat);
  }
  for (const z of [back, front]) b.block([w + 0.5, 0.8, 0.42], [0, high - 0.45, z], plum, coat, 0.05).box([w + 0.52, 0.09, 0.45], [0, high - 0.3, z], brass, metal);
  for (const x of [left, right]) b.block([0.42, 0.8, d], [x, high - 0.45, middle], plum, coat, 0.05).box([0.45, 0.09, d], [x, high - 0.3, middle], brass, metal);
  pictures(b, [0, 2.7, back + 0.17], 8, 1.42);
  for (const x of [-2, 2]) showcase(b, [x, 0.06, back + 0.75]);
  // The way in
  b.block([2.4, 0.7, 1.4], [0, high - 0.1, front + 0.35], cream, coat, 0.06);
  wheelSign(b, [0, high + 1.05, front + 0.4], 0.82);
  b.box([1.9, 0.03, 2.7], [0, 0, front + 1.35], '#a8303c', matt);
  rope(b, [[-1.15, 5.4], [-1.15, 3.6]]);
  rope(b, [[1.15, 5.4], [1.15, 3.6]]);
  for (const x of [-4, 4]) wallLamp(b, [x, high - 0.75, front + 0.15], 5.5);
  for (const x of [-4, 4]) b.block([2.6, 0.5, 0.7], [x, 0, 4.4], cream, plain, 0.05).block([2.4, 0.4, 0.5], [x, 0.42, 4.4], '#5fa04f', matt, 0.14);
}

function greatHouse(b: Builder): void {
  const vault = vaults[3]!;
  const { x: [left, right], z: [back, front], foot } = vault;
  const [w, d, middle] = [right - left, front - back, (front + back) / 2];
  // Below: three vehicles behind columns of brass
  b.box([w, 0.3, d + 0.6], [0, 0, middle + 0.3], '#b9b2a6', inside);
  for (const at of standsOf(3)) stand(b, at, false);
  b.block([w, foot, 0.3], [0, 0, back], cream, inside, 0.03);
  for (const x of [left, right]) b.block([0.36, foot, d], [x, 0, middle], cream, plain, 0.04);
  for (const x of [left + 0.1, -2, 2, right - 0.1]) b.rod(0.2, foot - 0.3, [x, foot / 2 + 0.1, front + 0.15], 'y', brass, metal, 10).block([0.6, 0.2, 0.6], [x, 0.3, front + 0.15], cream, plain, 0.04);
  pictures(b, [0, 2.6, back + 0.2], 8, 1.42);
  for (const [x, turn] of [[left, 90], [right, -90]] as const) pictures(b, [x + (turn > 0 ? 0.22 : -0.22), 2.2, middle], 4, 1.6, turn);
  b.box([w - 0.6, 0.05, 0.3], [0, foot - 0.42, front - 0.6], '#fff6df', { isInside: true, glow: warm, glowPower: 1 });
  // The floor of the upper hall, with a band around it
  b.box([w, 0.16, d], [0, foot - 0.16, middle], '#cfc8bb', inside);
  b.block([w + 0.6, 0.95, 0.5], [0, foot - 0.85, front + 0.2], plum, coat, 0.06).box([w + 0.62, 0.1, 0.54], [0, foot - 0.7, front + 0.2], brass, metal).box([w + 0.62, 0.06, 0.54], [0, foot - 0.1, front + 0.2], brass, metal);
  for (const x of [left, right]) b.block([0.5, 0.95, d], [x, foot - 0.85, middle], plum, coat, 0.06);
  b.block([w + 0.4, 0.95, 0.5], [0, foot - 0.85, back], plum, coat, 0.06);
  // The great vault, whose back wall shines through the glass
  const outline = line(vault);
  b.profile(outline.toReversed(), 0.24, cream, inside, 0, back);
  skeleton(b, vault, white);
  pictures(b, [0, foot + 1.7, back + 0.2], 6, 1.5);
  const top = vault.foot + vault.wall + vault.rise;
  // The golden wheel of the truck that has driven a million kilometres, and nobody knows which one it was
  b.block([1.5, 0.55, 0.8], [0, top - 0.2, front - 0.1], plum, coat, 0.06);
  b.place([0, top + 1.25, front - 0.1], {}, () => {
    b.add(turned([[0.55, -0.3], [0.95, -0.3], [1.02, -0.2], [1.02, 0.2], [0.95, 0.3], [0.55, 0.3], [0.55, -0.3]], 20), brass, { ...metal, glow: '#ffb81c', glowPower: 0.25 });
    b.rod(0.56, 0.3, [0, 0, 0], 'z', '#e8bf63', metal, 16).rod(0.2, 0.5, [0, 0, 0], 'z', brass, metal, 10);
    if (!b.isRaw) for (let i = 0; i < 8; i++) b.rod(0.055, 0.36, [Math.cos((i / 4) * Math.PI) * 0.38, Math.sin((i / 4) * Math.PI) * 0.38, 0], 'z', '#7a5c22', plain, 6);
  });
  b.lamp([0, top + 1.25, front + 0.5], 3.4, '#ffb347');
  // Steps with a red carpet
  for (const [i, z] of [3.9, 3.55].entries()) b.box([4.6 - i * 0.5, 0.15, 0.75], [0, i * 0.15, z], '#c3bdb0', matt);
  b.box([1.9, 0.33, 0.6], [0, 0, 3.32], '#a8303c', matt).box([1.9, 0.18, 0.42], [0, 0, 3.73], '#a8303c', matt).box([1.9, 0.03, 1.8], [0, 0, 4.85], '#a8303c', matt);
  rope(b, [[-1.2, 5.6], [-1.2, 4.4]]);
  rope(b, [[1.2, 5.6], [1.2, 4.4]]);
  wheelSign(b, [0, foot - 0.36, front + 0.52], 0.62);
  // Banners between the columns, and flags on both sides
  for (const x of [left + 0.55, right - 0.55]) b.box([0.8, 2.7, 0.05], [x, 0.75, front + 0.45], plum, matt).box([0.8, 0.12, 0.06], [x, 1.0, front + 0.45], brass, metal).rod(0.24, 0.06, [x, 2.5, front + 0.46], 'z', brass, metal, 14);
  for (const [x, colour] of [[-6.2, brass], [6.2, '#3b7fcb']] as const) b.rod(0.06, 6.4, [x, 3.2, 5.3], 'y', '#dfe5ea', shiny, 6).box([0.04, 0.75, 1.05], [x, 5.4, 4.75], colour, matt, { x: 5 });
  for (const x of [-3.4, 3.4]) wallLamp(b, [x, foot - 1.2, front + 0.4], 6);
  for (const x of [-3.1, 3.1]) showcase(b, [x, 0, 4.3]);
  pane(b, [-3, 1.3, back - 0.17], [1.6, 1.1], 0.4, 180);
  door(b, [3, 0, back - 0.17], '#5b2540', 180);
}

export const museums: Record<BuildingLevel, (b: Builder) => void> = { 1: archedHall, 2: glassHall, 3: greatHouse };

/** Where a vehicle stands on the plot. It looks along X before it is turned, and `y` is the ground under its wheels. */
export interface Stand { x: number; y: number; z: number; turn: number }
const standHigh = 0.2;
/** The concrete under every building is this high. */
const base = 0.1;
const row = (y: number, z: number): Stand[] => [-3.85, 0, 3.85].map((x) => ({ x, y, z, turn: -90 }));
export const standsOf = (level: BuildingLevel): readonly Stand[] => (level === 1 ? [{ x: -1.35, y: standHigh + 0.02, z: -1.0, turn: -58 }] : level === 2 ? row(standHigh + 0.05, -1.0) : [...row(standHigh + 0.29, -1.0), ...row(vaults[3]!.foot + standHigh, -1.1)]);
/** The same with the concrete below. */
export const placesIn = (level: BuildingLevel): readonly Stand[] => standsOf(level).map((s) => ({ ...s, y: s.y + base }));

/** All windows of a level as one shape, because glass has a material of its own. */
export function createGlass(level: BuildingLevel): Mesh {
  const quads: [Vec, Vec, Vec, Vec][] = [];
  const vault = vaults[level];
  if (vault) {
    const [points, [back, front]] = [line(vault), vault.z];
    points.slice(1).forEach(([x, y], k) => { const [px, py] = points[k]!; quads.push([[px, py, front], [px, py, back], [x, y, back], [x, y, front]]); });
    // The hall for one vehicle is open in front.
    if (level > 1) for (let k = 0; k < Math.floor(points.length / 2); k++) quads.push([[...points[points.length - 1 - k]!, front], [...points[k]!, front], [...points[k + 1]!, front], [...points[points.length - 2 - k]!, front]] as [Vec, Vec, Vec, Vec]);
  }
  if (level === 2) {
    const { x: [left, right], z: [back, front], high } = house;
    quads.push([[left, high + 0.1, front], [right, high + 0.1, front], [right, high + 0.1, back], [left, high + 0.1, back]]);
    for (const [a, c] of [[left, -1.1], [1.1, right]] as const) quads.push([[a, 0.1, front], [c, 0.1, front], [c, high - 0.4, front], [a, high - 0.4, front]]);
    for (const x of [left, right]) quads.push([[x, 0.8, front], [x, 0.8, back], [x, high - 0.4, back], [x, high - 0.4, front]]);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(quads.flat(2), 3));
  geometry.setIndex(quads.flatMap((_, i) => [0, 1, 2, 0, 2, 3].map((k) => i * 4 + k)));
  geometry.translate(0, base, 0);
  geometry.computeVertexNormals();
  const mesh = new Mesh(geometry, museumGlass);
  mesh.renderOrder = 3;
  return mesh;
}

