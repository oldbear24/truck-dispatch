import type { Group } from 'three';
import { placeCount, placeLength, placeWidth, yard } from '../plan';
import { Builder, type Point } from './kit';
import { bollard, lampPost, matt } from './props';

const paint = '#f4f6f7';
const { half, gate } = yard;

/** The yard inside its wall, as it is rented: without any building. */
export function createYard(): Group {
  const b = new Builder();
  addGround(b);
  addParking(b);
  addWall(b);
  addGate(b);
  for (const { x, z, turn } of yard.lamps) lampPost(b, [x, 0, z], turn);
  return b.build();
}

function addGround(b: Builder): void {
  b.block([half.x * 2, 0.4, half.z * 2], [0, -0.4, 0], '#5d666f', matt, 0.05);
  // A seam with drains across the yard
  b.box([half.x * 2 - 0.6, 0.03, 0.4], [0, -0.02, -1.6], '#6b747d', matt);
  for (const x of [-21, 0, 21]) b.box([1.2, 0.02, 0.5], [x, 0, -1.6], '#3f474f', matt);
  // Trucks drive on the right.
  const quarter = (gate.to - gate.from) / 4;
  arrow(b, [gate.to - quarter, half.z - 8], 0);
  arrow(b, [gate.from + quarter, half.z - 5], 180);
}

function arrow(b: Builder, [x, z]: Point, turn: number): void {
  b.place([x, 0.004, z], { y: turn }, () => {
    b.box([0.3, 0.016, 2.6], [0, 0, 0.6], paint, matt);
    b.place([0, 0, -0.7], { x: 90 }, () => b.profile([[-0.7, 0], [0.7, 0], [0, -1.3]], 0.016, paint, matt, 0, -0.008));
  });
}

/** The truck places. Their closed end is at the front of the trucks, towards the street. */
function addParking(b: Builder): void {
  b.place([yard.parking.x, 0, yard.parking.z], {}, () => {
    const [width, end] = [placeWidth * placeCount, placeLength / 2];
    b.box([width, 0.012, placeLength], [0, 0, 0], '#555e67', matt);
    for (let i = 0; i <= placeCount; i++) b.box([0.18, 0.014, placeLength], [(i - placeCount / 2) * placeWidth, 0.006, 0], paint, matt);
    b.box([width + 0.18, 0.014, 0.18], [0, 0.006, end], paint, matt);
    for (let i = 0; i < placeCount; i++) b.block([2.6, 0.18, 0.3], [(i - (placeCount - 1) / 2) * placeWidth, 0, end - 0.4], i % 2 ? '#ffc22e' : '#e6eaed', matt, 0.04);
  });
}

function addWall(b: Builder): void {
  const [x, z] = [half.x - 0.3, half.z - 0.3];
  const runs: [Point, Point][] = [[[-x, z], [-x, -z]], [[-x, -z], [x, -z]], [[x, -z], [x, z]], [[x, z], [gate.to, z]], [[gate.from, z], [-x, z]]];
  for (const [from, to] of runs) {
    const [dx, dz] = [to[0] - from[0], to[1] - from[1]];
    b.place([from[0], 0, from[1]], { y: (-Math.atan2(dz, dx) * 180) / Math.PI }, () => brickWall(b, Math.hypot(dx, dz)));
  }
}

function brickWall(b: Builder, length: number): void {
  b.box([length, 2.1, 0.3], [length / 2, -0.05, 0], '#b0644a', matt);
  b.box([length, 0.5, 0.36], [length / 2, -0.05, 0], '#8b4a38', matt);
  for (const y of [0.85, 1.35]) b.box([length, 0.05, 0.32], [length / 2, y, 0], '#c98a70', matt);
  b.box([length, 0.14, 0.5], [length / 2, 2.05, 0], '#cfc6b8', matt);
  const posts = Math.round(length / 4.6);
  for (let i = 0; i <= posts; i++) {
    b.box([0.56, 2.3, 0.56], [(i * length) / posts, -0.05, 0], '#a2573f', matt);
    b.block([0.7, 0.16, 0.7], [(i * length) / posts, 2.25, 0], '#cfc6b8', matt, 0.03);
  }
}

function addGate(b: Builder): void {
  const z = half.z - 0.3;
  for (const x of [gate.from, gate.to]) {
    b.block([0.8, 2.9, 0.8], [x, 0, z], '#a2573f', matt, 0.06);
    b.block([0.9, 0.24, 0.9], [x, 2.9, z], '#cfc6b8', { gloss: 0.4 }, 0.05);
    b.box([0.3, 0.3, 0.3], [x, 3.14, z], '#fff4da', { gloss: 0.6, glow: '#ffe0a3' });
    b.lamp([x, 3.4, z], 2, '#ffd48a');
    b.lightOnGround([x, z], [6, 6], '#ffc879', 0.4);
  }
  // Sliding gate, open behind the wall
  const [wide, metal] = [7.6, '#2f3943'];
  b.place([gate.from - wide / 2 - 0.4, 0, z - 0.55], {}, () => {
    for (const y of [0.25, 1.1, 1.95]) b.box([wide, 0.12, 0.1], [0, y, 0], metal, { gloss: 0.4 });
    for (let x = -wide / 2; x <= wide / 2 + 0.01; x += wide / 8) b.box([0.1, 1.8, 0.08], [x, 0.25, 0], metal, { gloss: 0.4 });
  });
  barrier(b, [gate.to - 0.8, z - 2.6]);
  bollard(b, [gate.from + 0.9, 0, z - 1.6]);
}

/** A raised barrier, with its bar towards the other side of the gate. */
function barrier(b: Builder, [x, z]: Point): void {
  b.place([x, 0, z], { y: 180 }, () => {
    b.block([0.5, 1.15, 0.5], [0, 0, 0], '#ffb81c', { gloss: 0.4 }, 0.05);
    b.place([0, 1, 0], { z: 58 }, () => {
      for (let i = 0; i < 6; i++) b.box([0.9, 0.16, 0.1], [0.6 + i * 0.9, 0, 0.3], i % 2 ? '#d8402f' : paint, { gloss: 0.4 });
    });
  });
}
