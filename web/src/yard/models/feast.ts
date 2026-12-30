import { BufferGeometry, Float32BufferAttribute, type Group } from 'three';
import { Kit } from '../../garage/models/kit';
import { type Feast, kmText, type Party, rankOf, type Spot } from '../feast';
import { string } from './christmas';
import type { Company } from './decor';
import { Builder, type Point, type Vec } from './kit';
import { matt } from './props';
import { steel } from './looks';
import { createPictures } from './vehicle';

// What stands in front of a vehicle on the day of its badge. The nose of the vehicle looks along Z, and X goes along the row.

const gold = '#f5b92e';
const golden = { gloss: 0.8, metal: 0.45 };
const [skins, hairs] = [['#e8b894', '#d9a27c', '#f0c8a8', '#b67d57', '#e3b08c'], ['#3a2a1e', '#8a5a30', '#d8b25a', '#23201e', '#b9b4ac', '#7a2f1c']];
const clothes = ['#3f77b5', '#c8504a', '#5f9a5a', '#e9dfc8', '#7a5aa0', '#d98a3a', '#46525e'];
const cloths = ['#ffffff', '#fdf3dc'];

type Doing = 'cheer' | 'clap' | 'drink' | 'tuba' | 'trumpet' | 'drum' | 'accordion';

/** Somebody of the company, who looks along X. */
function addPerson(b: Builder, i: number, doing: Doing, colours: Company['colours']): void {
  const isBand = doing !== 'cheer' && doing !== 'clap' && doing !== 'drink';
  const [skin, hair] = [skins[(i * 3) % skins.length]!, hairs[(i * 5 + 1) % hairs.length]!];
  const isWorker = !isBand && i % 5 === 1;
  const shirt = isBand ? '#26314a' : isWorker ? '#ff7a1f' : i % 5 === 3 ? colours[0] : clothes[(i * 4) % clothes.length]!;
  const isInDress = !isBand && !isWorker && i % 3 === 2;
  const high = 0.94 + ((i * 7) % 5) * 0.03;
  b.place([0, 0, 0], {}, () => {
    if (isInDress) b.rod(0.31, 0.62, [0, (0.55 + 0.3) * high, 0], 'y', shirt, matt, 7, 0.17);
    for (const z of [0.1, -0.1]) b.box([0.17, 0.82 * high, 0.15], [0, 0, z], isInDress ? skin : isBand ? '#1d2536' : i % 2 ? '#2f4a6b' : '#4a4239', matt);
    b.block([0.26, 0.62, 0.42], [0, 0.8 * high, 0], shirt, matt, 0.05);
    if (isWorker) b.box([0.28, 0.08, 0.44], [0, 1.02 * high, 0], '#f3f0b0', { gloss: 0.6 });
    const neck = 0.8 * high + 0.62;
    b.box([0.22, 0.25, 0.21], [0.01, neck + 0.02, 0], skin, matt);
    if (isWorker) b.rod(0.17, 0.14, [0, neck + 0.31, 0], 'y', '#ffc21f', { gloss: 0.6 }, 7, 0.1);
    else if (isBand) {
      b.rod(0.155, 0.1, [0, neck + 0.31, 0], 'y', '#26314a', matt, 8, 0.17);
      b.box([0.12, 0.02, 0.2], [0.15, neck + 0.26, 0], '#14181f', { gloss: 0.6 });
    } else if (i % 4 === 0) {
      // A paper hat
      b.box([0.24, 0.1, 0.23], [-0.01, neck + 0.2, 0], hair, matt);
      b.rod(0.1, 0.26, [0, neck + 0.43, 0], 'y', i % 8 ? colours[0] : gold, matt, 6, 0.01);
    } else {
      b.box([0.25, 0.11, 0.24], [-0.015, neck + 0.2, 0], hair, matt);
      if (isInDress) b.box([0.08, 0.3, 0.24], [-0.13, neck - 0.06, 0], hair, matt);
    }
    const shoulder = neck - 0.09;
    const arm = (side: number, to: Vec) => {
      b.bar([0, shoulder, side * 0.24], to, 0.115, shirt, matt);
      b.box([0.11, 0.11, 0.11], [to[0], to[1] - 0.05, to[2]], skin, matt);
    };
    const chest = shoulder - 0.2;
    if (doing === 'cheer') for (const side of [1, -1]) arm(side, [0.08, shoulder + 0.52, side * 0.42]);
    if (doing === 'clap') for (const side of [1, -1]) arm(side, [0.42, shoulder - 0.08, side * 0.06]);
    if (doing === 'drink') {
      arm(1, [0.3, shoulder + 0.26, 0.3]);
      arm(-1, [0.05, shoulder - 0.52, -0.3]);
      b.rod(0.035, 0.16, [0.31, shoulder + 0.4, 0.3], 'y', '#f6d77a', { gloss: 0.9 }, 6, 0.045);
    }
    if (doing === 'tuba') {
      for (const side of [1, -1]) arm(side, [0.26, chest - 0.05, side * 0.16]);
      b.rod(0.09, 0.75, [0.26, chest + 0.15, 0.02], 'y', gold, golden, 8, 0.13);
      b.rod(0.13, 0.34, [0.26, chest + 0.68, 0.02], 'y', gold, golden, 10, 0.34);
      b.rod(0.17, 0.1, [0.32, chest - 0.18, 0.02], 'x', gold, golden, 9);
    }
    if (doing === 'trumpet') {
      for (const side of [1, -1]) arm(side, [0.36, neck + 0.06, side * 0.07]);
      b.rod(0.025, 0.5, [0.42, neck + 0.1, 0], 'x', gold, golden, 6);
      b.rod(0.03, 0.18, [0.72, neck + 0.1, 0], 'x', gold, golden, 9, 0.12);
    }
    if (doing === 'drum') {
      for (const side of [1, -1]) arm(side, [0.36, chest + 0.02, side * 0.5]);
      b.rod(0.36, 0.3, [0.4, chest - 0.1, 0], 'z', '#c8353a', { gloss: 0.5 }, 12);
      for (const z of [0.16, -0.16]) b.rod(0.375, 0.05, [0.4, chest - 0.1, z], 'z', '#f4efe2', matt, 12);
    }
    if (doing === 'accordion') {
      for (const side of [1, -1]) arm(side, [0.24, chest - 0.02, side * 0.34]);
      for (const side of [1, -1]) b.box([0.2, 0.4, 0.09], [0.26, chest - 0.22, side * 0.26], '#a3201c', { gloss: 0.6 });
      for (let k = 0; k < 5; k++) b.box([k % 2 ? 0.13 : 0.18, 0.34, 0.084], [0.26, chest - 0.19, (k - 2) * 0.086], k % 2 ? '#14181f' : '#f4efe2', matt);
    }
  });
}

/** A cake with some floors, and candles on the top one. */
function addCake(b: Builder, [x, y, z]: Vec, floors: number, candles: number, isGolden: boolean): void {
  let top = y;
  for (let i = 0; i < floors; i++) {
    const [r, h] = [0.13 + 0.115 * (floors - i), floors > 2 ? 0.24 : 0.21];
    b.rod(r, h, [x, top + h / 2, z], 'y', i % 2 ? '#f7c9d3' : '#fff4e2', matt, 14);
    b.rod(r + 0.018, 0.05, [x, top + 0.03, z], 'y', isGolden ? gold : '#b9583f', isGolden ? golden : matt, 14);
    b.rod(r + 0.012, 0.045, [x, top + h - 0.02, z], 'y', isGolden ? '#ffffff' : '#7a4a2e', matt, 14);
    top += h;
  }
  for (let i = 0; i < candles; i++) {
    const [turn, r] = [(i / candles) * Math.PI * 2, candles > 1 ? 0.13 : 0];
    const at: Vec = [x + Math.cos(turn) * r, top, z + Math.sin(turn) * r];
    b.box([0.035, 0.16, 0.035], at, i % 2 ? '#4a9dff' : '#e5484d', matt);
    b.box([0.04, 0.06, 0.04], [at[0], top + 0.16, at[2]], '#ffd257', { gloss: 0.3, glow: '#ffb84d' }, { y: 45 });
  }
  if (candles) b.lamp([x, top + 0.25, z], 1.2, '#ffb45a');
}

function addTable(b: Builder, [x, y, z]: Vec, wide: number, cloth: string, edge: string): void {
  b.box([wide - 0.16, 0.72, 0.52], [x, y, z], '#6b4a30', { gloss: 0.1 });
  b.box([wide, 0.04, 0.78], [x, y + 0.74, z], cloth, matt);
  for (const side of [1, -1]) b.box([wide, 0.34, 0.03], [x, y + 0.41, z + side * 0.39], cloth, matt);
  for (const side of [1, -1]) b.box([0.03, 0.34, 0.78], [x + side * (wide / 2 - 0.012), y + 0.41, z], cloth, matt);
  b.box([wide + 0.01, 0.07, 0.035], [x, y + 0.41, z + 0.392], edge, matt);
}

/** Small flags on a string that hangs through. */
function addPennants(b: Builder, from: Vec, to: Vec, sag: number, colours: readonly string[]): void {
  const long = Math.hypot(...from.map((v, i) => v - to[i]!));
  const count = Math.max(4, Math.round(long / 0.34));
  const at = (t: number): Vec => [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t - sag * 4 * t * (1 - t), from[2] + (to[2] - from[2]) * t];
  const parts = 6;
  for (let i = 0; i < parts; i++) b.bar(at(i / parts), at((i + 1) / parts), 0.035, '#f2efe6', matt);
  for (let i = 0; i < count; i++) {
    const [a, c] = [at((i + 0.12) / count), at((i + 0.88) / count)];
    const tip: Vec = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2 - 0.34, (a[2] + c[2]) / 2];
    b.add(triangle(...(a[0] < c[0] ? [a, tip, c] as const : [c, tip, a] as const)), colours[i % colours.length]!, matt);
  }
}

/** Seen from the street and from behind. */
function triangle(...corners: readonly [Vec, Vec, Vec]): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([...corners, ...corners.toReversed()].flat(), 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** A small stage of pallets, so that one can see the cake over the wall. */
function addStage(b: Builder, half: number, from: number, to: number, high: number): void {
  const [layers, deep] = [Math.round(high / 0.15), to - from];
  for (let i = 0; i < layers; i++) {
    b.box([half * 2 - 0.05, 0.05, deep - 0.05], [0, i * 0.15, from + deep / 2], '#6e4e30', matt);
    b.box([half * 2, 0.07, deep], [0, i * 0.15 + 0.08, from + deep / 2], i % 2 ? '#b08250' : '#bd8f5b', matt);
  }
}

function addBalloons(b: Builder, [x, y, z]: Vec, colours: readonly string[]): void {
  colours.forEach((colour, i) => {
    const at: Vec = [x + [0, 0.28, -0.24][i]!, y + [0.42, 0.14, 0.1][i]!, z + [0, 0.12, 0.16][i]!];
    b.bar([x, y - 0.5, z], [at[0], at[1] - 0.2, at[2]], 0.02, '#f2efe6', matt);
    b.ball([0.38, 0.46, 0.38], at, colour, { gloss: 0.8 });
  });
}

/** An arch of balloons over the vehicle, for the largest number. */
function addArch(b: Builder, half: number, high: number, z: number, colours: readonly string[]): void {
  // Straight sides and a round top, with the same way from each balloon to the next
  const line = Array.from({ length: 2001 }, (_, i): Point => { const a = (Math.PI * i) / 2000; return [Math.sign(Math.cos(a)) * half * Math.abs(Math.cos(a)) ** 0.42, 0.25 + high * Math.sin(a) ** 0.75]; });
  const lengths = [0];
  for (let i = 1; i < line.length; i++) lengths.push(lengths[i - 1]! + Math.hypot(line[i]![0] - line[i - 1]![0], line[i]![1] - line[i - 1]![1]));
  const steps = Math.round(lengths.at(-1)! / 0.42);
  for (let i = 0; i <= steps; i++) {
    const [x, y] = line[Math.max(0, lengths.findIndex((l) => l >= (lengths.at(-1)! * i) / steps - 1e-6))]!;
    const size = 0.5 + 0.09 * ((i * 3) % 4) / 3;
    b.ball([size, size, size], [x, y, z + (i % 2 ? 0.07 : -0.07)], colours[i % colours.length]!, { gloss: 0.8 }, i * 40);
  }
}

/** How high the stage is, for each rank. */
const stages = [0.15, 0.15, 0.3, 0.45, 0.45, 0.6] as const;

/** Everything for one feast. Its origin is the middle of the place where the vehicle stands. */
export function createFeast({ km, place }: Feast, { nose, high, poles, far, people }: Party, { colours }: Company): Group {
  const b = new Builder();
  const rank = rankOf(km);
  const isLargest = rank === 5;
  const bright = isLargest ? [gold, '#ffffff', colours[0]] : [colours[0], '#ffffff', '#e5484d', '#ffb81c'];
  const [left, right] = poles;
  const line = nose + 0.12;

  if (isLargest) addArch(b, right + 0.02, high + 0.95, line, bright);
  else for (const x of poles) {
    b.rod(0.05, high + 0.7, [x, (high + 0.7) / 2, line], 'y', '#e9edf0', steel, 6);
    b.rod(0.2, 0.1, [x, 0.05, line], 'y', '#46525e', steel, 8);
    b.ball([0.16, 0.16, 0.16], [x, high + 0.76, line], gold, golden);
  }

  // The banner with the number
  const wide = Math.min(3.1, right - left - 0.5);
  const paper = isLargest ? gold : '#fbf6e8';
  b.box([wide, 0.62, 0.05], [0, high, line], paper, isLargest ? { gloss: 0.6, metal: 0.2 } : matt);
  for (const y of [high - 0.03, high + 0.6]) b.box([wide + 0.02, 0.05, 0.07], [0, y, line], isLargest ? '#ffffff' : colours[0], matt);
  if (!isLargest) for (const y of [high + 0.05, high + 0.55]) for (const side of [1, -1]) b.bar([side * wide / 2, y, line], [side * right, y + 0.06, line], 0.025, '#f2efe6', matt);
  addPennants(b, [left, high - 0.08, line + 0.06], [right, high - 0.08, line + 0.06], 0.28, bright);

  // More strings to both sides
  for (const x of far) {
    if (x === null) continue;
    const [side, top] = [Math.sign(x), high * 0.86];
    b.rod(0.05, top + 0.1, [x, (top + 0.1) / 2, nose + 0.3], 'y', '#e9edf0', steel, 6);
    b.rod(0.2, 0.1, [x, 0.05, nose + 0.3], 'y', '#46525e', steel, 8);
    addPennants(b, [side * right, high + 0.3, line], [x, top, nose + 0.3], 0.4, bright);
    if (isLargest) addBalloons(b, [x, top + 0.3, nose + 0.3], bright);
  }
  if (rank >= 3) {
    string(b, [left, high + 0.72, line], [right, high + 0.72, line], isLargest ? -0.12 : 0.05, 0, 0.12);
    b.lightOnGround([0, nose + 1.2], [7, 4], '#ffc879', 0.45);
  }
  if (rank >= 2 && !isLargest) for (const x of poles) addBalloons(b, [x, high + 0.95, line], bright.slice(0, 3));

  // The table with the cake
  const table = nose + 0.62;
  const stage = stages[rank]!;
  addStage(b, right - 0.12, nose + 0.2, nose + 1.75, stage);
  if (isLargest) b.box([2.6, 0.03, 1.56], [0, stage, nose + 0.98], '#a3242b', matt);
  const ground = stage + (isLargest ? 0.03 : 0);
  addTable(b, [0, ground, table], rank > 1 ? 1.9 : 1.6, cloths[rank % 2]!, isLargest ? gold : colours[0]);
  const top = ground + 0.78;
  addCake(b, [0, top, table], [1, 1, 2, 2, 3, 4][rank]!, [1, 5, 1, 5, 5, 7][rank]!, isLargest);
  if (rank >= 1) for (const [x, z] of [[-0.62, 0.12], [-0.72, -0.1], [0.62, 0.14]] as const) b.rod(0.05, 0.3, [x, top + 0.15, table + z], 'y', '#2f6b45', { gloss: 0.8 }, 7, 0.03);
  for (const [x, z] of [[-0.42, 0.24], [0.45, 0.2], [0.68, -0.12], [-0.58, 0.28]].slice(0, rank ? 4 : 2) as [number, number][]) b.rod(0.03, 0.13, [x, top + 0.065, table + z], 'y', '#f6d77a', { gloss: 0.9 }, 6, 0.045);
  if (rank >= 3) for (const [x, size, colour, ribbon] of [[-0.62, 0.42, '#4a9dff', '#ffffff'], [-0.2, 0.3, '#e5484d', gold], [0.55, 0.36, '#5f9a5a', '#fff3dc']] as const) {
    b.box([size, size * 0.8, size], [x, ground, table + 0.68], colour, { gloss: 0.4 }, { y: x * 40 });
    b.box([size + 0.012, size * 0.8 + 0.012, 0.07], [x, ground, table + 0.68], ribbon, { gloss: 0.5 }, { y: x * 40 });
    b.box([0.07, size * 0.8 + 0.02, size + 0.012], [x, ground, table + 0.68], ribbon, { gloss: 0.5 }, { y: x * 40 });
  }

  // Paper on the ground
  const reach = Math.max(2, ...people.map(({ x }) => Math.abs(x)));
  const papers = [0, 0, 26, 40, 60, 110][rank]!;
  for (let i = 0; i < papers; i++) {
    const [u, v] = [(i * 0.7549) % 1, (i * 0.5698) % 1];
    const x = (u * 2 - 1) * reach;
    b.box([0.13, 0.012, 0.09], [x, Math.abs(x) < right - 0.2 && v < 0.74 ? ground : 0, nose + 0.22 + v * 2], ['#ffb81c', '#ffffff', '#e5484d', '#2f9f86', '#4a9dff'][i % 5]!, matt, { y: i * 67 });
  }

  const band: Doing[] = ['tuba', 'drum', 'accordion', 'trumpet'];
  // The band stands together on the right, a little away from the table.
  const players = isLargest ? people.filter(({ x }) => x > 2.2).slice(0, band.length) : rank === 4 ? people.filter(({ x }) => x > 1.8).slice(0, 1) : [];
  people.forEach((spot, i) => {
    const player = players.indexOf(spot);
    const doing: Doing = player >= 0 ? (isLargest ? band[player]! : 'accordion') : (['cheer', 'clap', 'drink', 'clap', 'cheer'] as const)[(i + place) % 5]!;
    b.place([spot.x, Math.abs(spot.x) < right - 0.3 ? stage : 0, spot.z], { y: turnTo(spot, { x: 0, z: nose + (player >= 0 ? 4.5 : 2.6) }) }, () => addPerson(b, i + place * 3, doing, colours));
  });

  const feast = b.build();
  const sign = new Kit();
  sign.picture({ kind: 'text', text: kmText(km), style: 'bare', colours: ['', isLargest ? '#5a2a0c' : '#26313d'] }, [wide - 0.1, 0.56], [0, high + 0.31, line + 0.045], [1, 0, 0], [0, 1, 0]);
  const picture = createPictures(sign, 256);
  if (picture) feast.add(picture);
  return feast;
}

const turnTo = (from: Spot, to: Spot) => (Math.atan2(from.z - to.z, to.x - from.x) * 180) / Math.PI;
