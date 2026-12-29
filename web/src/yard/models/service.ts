import type { Builder, Look } from './kit';
import { dark, glass, plastic, shiny, steel } from './looks';
import { bollard, door, matt, pane, roofUnit, solarRoof, wallLamp, warm } from './props';

/** Fuel station and truck wash. Trucks drive through both along X. */

const red = '#d6403a';
const cyan = '#2bb3cf';
const white = '#f4f6f7';
const coat: Look = { gloss: 0.4 };
const ceiling = '#ffe2ae';

function pump(b: Builder, x: number, z: number, y = 0.16): void {
  b.block([0.7, 1.75, 0.5], [x, y, z], white, coat, 0.05);
  b.box([0.72, 0.4, 0.52], [x, y + 1.3, z], red, coat);
  b.box([0.46, 0.3, 0.54], [x, y + 0.92, z], '#22303d', { ...glass, glow: '#bfe4ff', glowPower: 0.6 });
  for (const side of [-1, 1]) b.bar([x + side * 0.37, y + 1.2, z], [x + side * 0.45, y + 0.35, z + 0.16], 0.06, dark, plastic);
}

/** A raised strip for pumps, with a post at each end. */
function island(b: Builder, z: number, length: number, pumps: number[]): void {
  b.block([length, 0.16, 1], [0, 0, z], '#dfe4e8', matt, 0.05);
  for (const x of pumps) pump(b, x, z);
  for (const x of [-length / 2 - 0.4, length / 2 + 0.4]) bollard(b, [x, 0, z]);
}

function canopy(b: Builder, z: number, [w, d]: [number, number], height: number, posts: number[]): void {
  for (const x of posts) b.block([0.36, height, 0.36], [x, 0, z], white, coat, 0.05);
  b.block([w, 0.75, d], [0, height, z], red, coat, 0.08);
  b.block([w + 0.06, 0.2, d + 0.06], [0, height + 0.27, z], white, coat, 0.03);
  for (let x = -w / 2 + 1.4; x < w / 2; x += 2.3) {
    for (const dz of [-d / 4, d / 4]) b.box([1.1, 0.05, 0.6], [x, height - 0.03, z + dz], '#fff6df', { gloss: 0.6, glow: ceiling });
  }
  b.lightOnGround([0, z], [w * 1.35, d * 1.7], ceiling, 0.75, 0.12);
  b.lamp([0, height - 0.2, z + d / 2], 3.4, ceiling);
}

/** Tall sign with prices. */
function priceSign(b: Builder, x: number, z: number, height: number): void {
  b.block([1.9, height, 0.4], [x, 0, z], '#2f3943', coat, 0.05);
  b.block([1.94, 1, 0.44], [x, height - 1.1, z], red, coat, 0.05);
  // A drop of fuel
  b.box([0.34, 0.34, 0.06], [x, height - 0.88, z + 0.23], white, { glow: '#ffffff', glowPower: 0.6 }, { z: 45 });
  for (let row = 0; row < 4; row++) {
    const y = height - 1.7 - row * 0.55;
    for (const [dx, w] of [[-0.45, 0.5], [0.35, 0.8]] as const) b.box([w, 0.24, 0.05], [x + dx, y, z + 0.2], '#ffd35c', { glow: '#ffc22e', glowPower: 0.8 });
  }
}

function tank(b: Builder, x: number, z: number, length: number, radius: number): void {
  for (const dx of [-length / 3, length / 3]) b.box([0.3, radius + 0.2, radius * 1.5], [x + dx, 0, z], '#8d979f', matt);
  b.rod(radius, length, [x, radius + 0.45, z], 'x', white, { gloss: 0.6 }, 16);
  for (const dx of [-length / 3, length / 3]) b.rod(radius + 0.015, 0.3, [x + dx, radius + 0.45, z], 'x', red, coat, 16);
}

export function fuelPoint(b: Builder): void {
  tank(b, -1.2, -3.4, 5.4, 1.15);
  b.block([7, 0.5, 0.2], [-1.2, 0, -1.7], '#dfe4e8', matt, 0.04);
  island(b, 0.2, 2.2, [0]);
  b.box([0.14, 3.2, 0.14], [-0.95, 0.16, 0.2], '#8d979f', steel);
  b.block([3, 0.24, 2], [0, 3.36, 0.4], red, coat, 0.05);
  b.box([0.9, 0.05, 0.5], [0, 3.33, 0.5], '#fff6df', { gloss: 0.6, glow: ceiling });
  b.lamp([0, 3.2, 0.8], 2.4, ceiling);
  b.lightOnGround([0, 1.2], [8, 7], ceiling, 0.7, 0.12);
  b.block([1.2, 1.7, 0.9], [4.4, 0, -3.4], '#c9d0d5', coat, 0.05);
}

export function fuelStation(b: Builder): void {
  b.block([6.4, 3.3, 3], [-2.4, 0, -3.9], white, coat, 0.05);
  b.block([6.6, 0.5, 3.2], [-2.4, 3, -3.9], red, coat, 0.05);
  pane(b, [-3.4, 0.9, -2.38], [3, 1.5], 0.75);
  door(b, [-0.3, 0, -2.38], red);
  tank(b, 3.6, -4, 4, 0.95);
  canopy(b, 1.4, [11.4, 4.6], 4.7, [-3.9, 3.9]);
  island(b, 1.4, 8.8, [-1.8, 1.8]);
  priceSign(b, 5.4, -1.4, 4.4);
}

export function fuelPark(b: Builder): void {
  b.block([7.6, 3.7, 2.7], [-2.1, 0, -4.1], white, coat, 0.05);
  b.block([7.8, 0.6, 2.9], [-2.1, 3.3, -4.1], red, coat, 0.05);
  for (const x of [-4.6, -2.6]) pane(b, [x, 0.8, -2.73], [1.6, 1.9], 0.8);
  door(b, [-0.4, 0, -2.73], red);
  canopy(b, 1.6, [12.4, 7], 5.3, [-4.6, 0, 4.6]);
  solarRoof(b, [0, 6, 1.7], 8, 4);
  island(b, -0.2, 10.6, [-2.4, 2.4]);
  island(b, 3.4, 10.6, [-2.4, 2.4]);
  // Upright tank for gas and a charging post
  b.rod(1.05, 5.6, [3.9, 3.2, -4.2], 'y', white, { gloss: 0.6 }, 16);
  b.rod(1.07, 0.7, [3.9, 4.8, -4.2], 'y', red, coat, 16);
  for (const [dx, dz] of [[-0.7, 0.7], [0.7, 0.7], [0, -0.9]] as const) b.box([0.14, 0.5, 0.14], [3.9 + dx, 0, -4.2 + dz], '#8d979f', matt);
  b.block([0.7, 2.1, 0.5], [2.1, 0, -4.4], '#2f3943', coat, 0.06);
  b.box([0.3, 0.9, 0.05], [2.1, 0.9, -4.13], '#58d68a', { gloss: 0.4, glow: '#4dff98', glowPower: 0.8 });
  priceSign(b, 5.5, 5.1, 7.6);
}

function brush(b: Builder, x: number, z: number, height: number): void {
  b.rod(0.08, height + 0.5, [x, height / 2 + 0.25, z], 'y', '#8d979f', steel, 6);
  for (let i = 0; i < 5; i++) b.rod(0.62, height / 5 - 0.04, [x, 0.3 + (i + 0.5) * (height / 5), z], 'y', i % 2 ? '#f4f6f7' : cyan, { ...matt, isInside: true }, 9);
}

function washFloor(b: Builder, z: number, d: number): void {
  b.box([12, 0.02, d], [0, 0, z], '#8fa9b8', { gloss: 0.7 });
  b.box([11, 0.03, 0.4], [0, 0, z], '#39424c', { gloss: 0.4 });
}

function waterTank(b: Builder, x: number, z: number, height: number): void {
  b.rod(0.95, height, [x, height / 2, z], 'y', '#d5dce1', { gloss: 0.5 }, 14);
  b.rod(0.97, 0.4, [x, height * 0.72, z], 'y', cyan, coat, 14);
  b.rod(0.98, 0.3, [x, height + 0.15, z], 'y', '#8d979f', matt, 14, 0.3);
}

/** A drop on a round sign. */
function dropSign(b: Builder, x: number, y: number, z: number): void {
  b.rod(0.8, 0.14, [x, y, z], 'z', white, { gloss: 0.4, glow: '#ffffff', glowPower: 0.3 }, 20);
  b.rod(0.38, 0.06, [x, y - 0.12, z + 0.08], 'z', cyan, { gloss: 0.4, glow: '#59d8f2', glowPower: 0.5 }, 14);
  b.box([0.48, 0.48, 0.06], [x, y - 0.06, z + 0.08], cyan, { gloss: 0.4, glow: '#59d8f2', glowPower: 0.5 }, { z: 45 });
}

export function washPad(b: Builder): void {
  washFloor(b, 0.6, 4.6);
  b.block([11, 2.6, 0.22], [0, 0, -2.2], '#d9ecf2', coat, 0.03);
  b.block([11.1, 0.3, 0.26], [0, 2.4, -2.2], cyan, coat, 0.03);
  waterTank(b, -4.2, -4, 2.8);
  b.block([1.5, 1.3, 1], [-1.8, 0, -3.8], cyan, coat, 0.06);
  for (const x of [-2.6, 2.6]) {
    b.box([0.14, 4.4, 0.14], [x, 0, -1.9], '#8d979f', steel);
    b.bar([x, 4.35, -1.9], [x, 4.5, 0.6], 0.1, '#8d979f', steel);
    b.bar([x, 4.45, 0.6], [x + 0.3, 1.2, -1.7], 0.06, dark, plastic);
  }
  dropSign(b, 4.4, 3.4, -2.05);
  b.box([0.14, 2.7, 0.14], [4.4, 0, -2.2], '#8d979f', steel);
  wallLamp(b, [0, 2.75, -2.1], 6.5);
}

export function washGantry(b: Builder): void {
  washFloor(b, 0.8, 5);
  for (const z of [-1.9, 3.5]) b.box([11.4, 0.1, 0.16], [0, 0, z], '#ffc22e', coat);
  // Gate with brushes that rolls along the truck
  for (const z of [-1.9, 3.5]) b.block([1.7, 4.9, 0.5], [-0.8, 0.1, z], cyan, coat, 0.08);
  b.block([1.9, 0.9, 6], [-0.8, 4.9, 0.8], cyan, coat, 0.1);
  b.block([1.95, 0.24, 6.05], [-0.8, 5.2, 0.8], white, coat, 0.03);
  for (const z of [-1.1, 2.7]) brush(b, 0.6, z, 4);
  b.rod(0.55, 3.6, [0.6, 4.6, 0.8], 'z', '#f4f6f7', matt, 9);
  dropSign(b, -0.8, 5.35, 3.92);
  b.block([4.2, 3, 2.2], [-3.6, 0, -4.4], white, coat, 0.05);
  b.block([4.4, 0.35, 2.4], [-3.6, 2.9, -4.4], cyan, coat, 0.05);
  door(b, [-2.6, 0, -3.28], '#1f7f95');
  pane(b, [-4.5, 1.2, -3.28], [1.2, 1], 0.7);
  waterTank(b, 1.2, -4.2, 3.4);
  waterTank(b, 3.5, -4.2, 3.4);
  wallLamp(b, [-3.6, 3.05, -3.3], 5);
  b.lightOnGround([0, 0.8], [10, 7], '#d9f4ff', 0.5, 0.12);
}

export function washHall(b: Builder): void {
  const [w, h, d] = [12.2, 5.7, 6.2];
  washFloor(b, 0.2, 5);
  // Open at both ends, with wide windows that show the brushes
  for (const z of [-2.9, 3.3]) {
    b.block([w, 1, 0.36], [0, 0, z], white, coat, 0.04);
    b.block([w, 0.9, 0.36], [0, h - 0.9, z], cyan, coat, 0.04);
    for (let x = -w / 2 + 0.25; x <= w / 2; x += (w - 0.5) / 4) b.box([0.36, h, 0.38], [x, 0, z], white, coat);
  }
  b.block([w + 0.3, 0.45, d + 0.8], [0, h, 0.2], '#dfe5ea', coat, 0.08);
  b.block([w + 0.36, 0.2, d + 0.86], [0, h + 0.1, 0.2], cyan, coat, 0.04);
  for (const x of [-3.2, 0, 3.2]) {
    for (const z of [-1.8, 2.2]) brush(b, x, z, 4.2);
    b.box([0.3, 0.06, 4.6], [x + 1.6, h - 0.1, 0.2], '#fff6df', { glow: '#d9f4ff' });
  }
  solarRoof(b, [-1.4, h + 0.45, 0.2], 5, 3);
  roofUnit(b, [4.4, h + 0.45, -1.2]);
  dropSign(b, 0, h + 1.25, 3.4);
  b.box([0.2, 0.6, 0.2], [0, h + 0.4, 3.3], '#8d979f', steel);
  waterTank(b, -4.6, -4.5, 6.6);
  waterTank(b, -2.4, -4.5, 5.4);
  b.block([4, 2.9, 1.9], [2.4, 0, -4.4], white, coat, 0.05);
  b.block([4.2, 0.3, 2.1], [2.4, 2.8, -4.4], cyan, coat, 0.05);
  pane(b, [2.4, 1.2, -5.37], [2.2, 1], 0.7, 180);
  for (const x of [-6, 6]) for (const z of [-2.2, 2.6]) b.rod(0.1, 1.1, [x, 0.55, z], 'y', '#c7ced4', shiny, 8);
  b.lamp([5.9, 4.6, 0.2], 3, '#d9f4ff');
  b.lightOnGround([0, 0.2], [17, 7.5], '#d9f4ff', 0.6, 0.12);
  b.lightOnGround([0, 4.8], [9, 4], warm, 0.3, 0.12);
}
