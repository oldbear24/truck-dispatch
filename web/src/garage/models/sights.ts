import { blend, type Kit, type Vec } from './kit';
import { forest, patches, type Place, tree, weeds } from './places';

// The special places for vans, as simple as a souvenir. The vehicle stands in the middle, and the camera is on the side of +Z.

const dull = { gloss: 0 } as const;
type Random = () => number;

/** A mountain with clear edges. Above `snow`, a part of its height, it is white. */
function mountain(b: Kit, random: Random, [x, z]: readonly [number, number], wide: number, high: number, rock: string, { snow = 2, sharp = 1, y = 0 } = {}): void {
  const sides = 10;
  const steps = [0, 0.28, 0.52, 0.74, 0.9, 1];
  const rings = steps.map((t, i) => Array.from({ length: sides }, (_, k): Vec => {
    const turn = ((k + (i % 2) / 2) / sides) * Math.PI * 2;
    const r = wide * (1 - t) ** sharp * (i ? 0.78 + random() * 0.44 : 1);
    return [x + Math.cos(turn) * r, y + high * (t + (i && t < 1 ? (random() - 0.5) * 0.1 : 0)), z + Math.sin(turn) * r * 0.7];
  }));
  for (let i = 1; i < rings.length; i++) for (let k = 0; k < sides; k++) {
    const [low, up, next] = [rings[i - 1]!, rings[i]!, (k + 1) % sides];
    const isWhite = steps[i]! + (random() - 0.5) * 0.2 > snow;
    b.faces([[low[next]!, low[k]!, up[k]!, up[next]!]], isWhite ? blend('#f2f6fa', '#a9c0d6', random() * 0.6) : blend(rock, random() < 0.5 ? '#ffffff' : '#20303a', random() * 0.16), dull);
  }
}

/** A tower of rock with layers, and a flat or a round top. */
function tower(b: Kit, random: Random, [x, y, z]: Vec, wide: number, high: number, colour: string, isRound = false): void {
  const [sides, layers] = [7, Math.max(4, Math.round(high / (wide * 0.42)))];
  const edge = Array.from({ length: sides }, () => 0.82 + random() * 0.36);
  const rings = Array.from({ length: layers + 1 }, (_, i) => {
    const t = i / layers;
    const r = wide * 0.5 * (1.12 - t * 0.3) * (i % 2 ? 0.88 : 1.04) * (0.94 + random() * 0.12) * (isRound && i === layers ? 0.62 : 1);
    return edge.map((e, k): Vec => { const turn = (k / sides) * Math.PI * 2; return [x + Math.cos(turn) * r * e, y + high * t + (i && i < layers ? (random() - 0.5) * wide * 0.12 : 0), z + Math.sin(turn) * r * e]; });
  });
  for (let i = 1; i <= layers; i++) for (let k = 0; k < sides; k++) {
    const next = (k + 1) % sides;
    b.faces([[rings[i - 1]![next]!, rings[i - 1]![k]!, rings[i]![k]!, rings[i]![next]!]], blend(colour, i % 3 ? '#ffffff' : '#3a3028', random() * 0.18), dull);
  }
  const top: Vec = [x, y + high + (isRound ? wide * 0.16 : 0.1), z];
  for (let k = 0; k < sides; k++) b.faces([[rings[layers]![(k + 1) % sides]!, rings[layers]![k]!, top, top]], blend(colour, '#ffffff', 0.16), dull);
}

function fir(b: Kit, [x, y, z]: Vec, high: number, colour = '#2f5a3a'): void {
  b.rod(high * 0.03, high * 0.2, [x, y + high * 0.1, z], 'y', '#5a4232', dull, 5);
  for (const [t, r] of [[0.15, 0.24], [0.42, 0.18], [0.66, 0.12]] as const) b.rod(high * r, high * 0.36, [x, y + high * (t + 0.18), z], 'y', blend(colour, '#ffffff', t * 0.14), dull, 7, 0.01);
}
const firs = (b: Kit, random: Random, count: number, [left, right]: readonly [number, number], [near, far]: readonly [number, number], high: number, isFree: (x: number, z: number) => boolean = () => true, y: (x: number, z: number) => number = () => 0) => {
  for (let i = 0; i < count; i++) {
    const [x, z] = [left + random() * (right - left), near + random() * (far - near)];
    if (isFree(x, z)) fir(b, [x, y(x, z), z], high * (0.75 + random() * 0.5), blend('#2f5a3a', '#4c7a48', random()));
  }
};

/** A house with a pointed roof, which looks at the camera with its short side. */
function house(b: Kit, [x, y, z]: Vec, [w, h, d]: Vec, wall: string, roof: string, { top = w * 0.75, turn = 0, rows = 2, columns = 3 } = {}): void {
  b.place([x, y, z], { y: turn }, () => {
    b.box([w, h, d], [0, 0, 0], wall, dull);
    const [a, e, f] = [w / 2 + 0.25, d / 2 + 0.25, h + top];
    b.faces([[[-a, h - 0.15, e], [a, h - 0.15, e], [0, f, e], [0, f, e]]], blend(wall, roof, 0.25), dull);
    b.faces([[[a, h - 0.15, e], [a, h - 0.15, -e], [0, f, -e], [0, f, e]], [[-a, h - 0.15, -e], [-a, h - 0.15, e], [0, f, e], [0, f, -e]]], roof, dull);
    for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) b.box([w / columns / 2.4, h / rows / 2.2, 0.08], [(c - (columns - 1) / 2) * (w / columns), (r + 0.32) * (h / rows), d / 2], '#3c4a55', dull);
  });
}

/** A tower of a church or a castle with a pointed hat. */
function spire(b: Kit, [x, y, z]: Vec, wide: number, high: number, hat: number, wall: string, roof: string, sides = 4): void {
  b.place([x, y, z], { y: sides === 4 ? 45 : 0 }, () => {
    b.rod(wide * 0.7, high, [0, high / 2, 0], 'y', wall, dull, sides);
    b.rod(wide * 0.84, hat, [0, high + hat / 2, 0], 'y', roof, dull, sides, 0.02);
  });
}

function boat(b: Kit, at: Vec, turn: number, colour: string): void {
  b.place(at, { y: turn }, () => {
    b.faces([[[-1.3, 0.45, 0.5], [-1.1, 0, 0.3], [1, 0, 0.3], [1.7, 0.55, 0]], [[1.7, 0.55, 0], [1, 0, -0.3], [-1.1, 0, -0.3], [-1.3, 0.45, -0.5]], [[-1.3, 0.45, -0.5], [-1.1, 0, -0.3], [-1.1, 0, 0.3], [-1.3, 0.45, 0.5]]], colour, dull);
    for (const x of [-0.6, 0.4]) b.box([0.25, 0.06, 0.8], [x, 0.3, 0], '#d8b98a', dull);
  });
}

/** Water with some light on it. */
function water(b: Kit, random: Random, [left, right]: readonly [number, number], [near, far]: readonly [number, number], colour: string): void {
  b.box([right - left, 0.03, near - far], [(left + right) / 2, 0, (near + far) / 2], colour, dull);
  for (let i = 0; i < 26; i++) {
    const [x, z] = [left + 4 + random() * (right - left - 8), near - 1.5 - random() * (near - far - 3)];
    b.box([3 + random() * 7, 0.035, 0.12 + (near - z) * 0.012], [x, 0, z], blend(colour, '#ffffff', 0.25 + random() * 0.3), dull);
  }
}

function grossglockner(b: Kit, random: Random): void {
  mountain(b, random, [9, -66], 27, 30, '#66717d', { snow: 0.55, sharp: 1.15 });
  mountain(b, random, [-19, -72], 30, 21, '#788390', { snow: 0.62 });
  mountain(b, random, [38, -70], 28, 20, '#737f8c', { snow: 0.62 });
  mountain(b, random, [-46, -60], 22, 15, '#7f8a80', { snow: 0.8 });
  // The road goes past the van and turns up the hill.
  b.box([190, 0.03, 6], [0, 0.004, 0], '#5f656b', dull);
  for (const z of [2.75, -2.75]) b.box([190, 0.034, 0.12], [0, 0.004, z], '#eceeea', dull);
  mountain(b, random, [-27, -24], 17, 6, '#7d8c5a', { sharp: 0.7 });
  const rise = (z: number) => Math.max(0, (-z - 13) * 0.3);
  b.faces([[[-6, 0, -13], [70, 0, -13], [60, rise(-42), -42], [6, rise(-42), -42]]], '#84925f', dull);
  const turns = [[3, -14.5], [25, -20], [9, -27], [31, -33], [15, -41]] as const;
  for (let i = 1; i < turns.length; i++) {
    const [[x, z], [tx, tz]] = [turns[i - 1]!, turns[i]!];
    const half = 1.15;
    b.faces([[[x, rise(z + half) + 0.1, z + half], [tx, rise(tz + half) + 0.1, tz + half], [tx, rise(tz - half) + 0.1, tz - half], [x, rise(z - half) + 0.1, z - half]]], '#646b72', dull);
    b.place([tx, rise(tz) + 0.1, tz], { x: 16.7 }, () => b.rod(1.7, 0.02, [0, 0, 0], 'y', '#646b72', dull, 10));
  }
  for (let i = -7; i < 8; i++) if (i) {
    b.box([1.1, 0.62, 0.45], [i * 3, 0, -3.9], blend('#a3a49c', '#6d6f69', random() * 0.6), dull, { y: random() * 6 });
    if (i % 3 === 0) { b.rod(0.05, 2.6, [i * 3 + 1.4, 1.3, -4.1], 'y', '#e8a030', dull, 6); b.rod(0.055, 0.5, [i * 3 + 1.4, 2.1, -4.1], 'y', '#c8302a', dull, 6); }
  }
  // Snow that has not gone yet
  for (const [x, z, w] of [[-9, -7.5, 5], [8.5, -8, 6.5], [-17, -11, 7], [2, -13, 5]] as const) b.ball([w, 1.1, 2.6], [x, 0, z], '#f4f8fb', dull, {}, 7);
  // The marmot
  b.place([4.4, 0, 4.4], { y: -50 }, () => {
    b.ball([0.42, 0.72, 0.4], [0, 0.34, 0], '#8a6540', dull, {}, 7);
    b.ball([0.3, 0.28, 0.27], [0.05, 0.76, 0], '#9b7550', dull, {}, 7);
    b.ball([0.1, 0.08, 0.08], [0.2, 0.74, 0], '#3a2a1e', dull, {}, 5);
  });
  weeds(b, random, 90, [5, 14], [0.12, 0.3], ['#8a9a55', '#9aa660'], (_, z) => Math.abs(z) > 3.4, '#6a7fd8');
}

function hallstatt(b: Kit, random: Random): void {
  water(b, random, [-95, 95], [-5.6, -60], '#4d8296');
  mountain(b, random, [27, -74], 38, 36, '#4f7358', { snow: 0.9, sharp: 0.7 });
  mountain(b, random, [-24, -84], 40, 27, '#6f8f92', { snow: 0.86, sharp: 0.8 });
  mountain(b, random, [-62, -80], 30, 19, '#7f9ba0');
  // The village on its narrow shore
  const walls = ['#f1e3c6', '#e9c79a', '#f4efe4', '#d9a48a', '#c9d3c0', '#eed9b0'];
  b.box([56, 0.5, 14], [27, 0, -47], '#8d8a7c', dull);
  for (let row = 0; row < 2; row++) for (let i = 0; i < 9; i++) {
    house(b, [3.5 + i * 4.3 + row * 1.6, 0.4 + row * 3, -41 - row * 5], [3.2 + random() * 0.6, 3.6 + random() * 1.6, 4], walls[Math.floor(random() * walls.length)]!, blend('#5b4338', '#7a5140', random()), { columns: 2 });
  }
  spire(b, [11.5, 0.4, -38], 2.3, 8.5, 9.5, '#f3efe6', '#4d5a5c');
  house(b, [15.2, 0.4, -39.5], [4.4, 4.6, 6], '#f3efe6', '#5a5550', { rows: 1, columns: 2 });
  // The shore with a wall, and the boat of somebody
  b.box([190, 0.4, 0.5], [0, 0, -5.3], '#a5a295', dull);
  boat(b, [-7, 0.05, -9.5], 14, '#7d4a32');
  for (const [x, z] of [[8, -22], [8.9, -22.8]] as const) { b.ball([0.9, 0.5, 0.5], [x, 0.2, z], '#ffffff', dull, {}, 6); b.pipe([[x - 0.35, 0.3, z], [x - 0.55, 0.75, z], [x - 0.75, 0.75, z]], 0.07, '#ffffff', dull, 5); }
  patches(b, random, 14, ['#8f8c80', '#a29f92'], [4, 10]);
}

function bastei(b: Kit, random: Random): void {
  const stone = '#b9a888';
  forest(b, random, -62, 7, ['#4f7a48', '#5f8a50', '#466e44']);
  mountain(b, random, [-34, -78], 24, 9, '#7d946a', { sharp: 0.4 }); // A table mountain
  for (let i = 0; i < 26; i++) {
    const [x, z] = [-24 + random() * 60, -26 - random() * 18];
    if (x > 2 && x < 22 && z > -34) continue;
    tower(b, random, [x, 0, z], 2.4 + random() * 1.8, 9 + random() * 10 + Math.max(0, x) * 0.1, stone);
  }
  // The bridge stands between them.
  const [z, deck] = [-29, 12.4];
  b.box([24, 0.7, 2.2], [11, deck, z], '#d8bf93', dull);
  for (const side of [1.05, -1.05]) b.box([24, 0.9, 0.25], [11, deck + 0.7, z + side], '#c4a877', dull);
  const arches: [number, number][] = [[-1, deck], [-1, 0], [0.6, 0]];
  for (let i = 0; i < 5; i++) {
    const [from, to] = [0.6 + i * 4.4, 4.2 + i * 4.4];
    for (let k = 0; k <= 8; k++) { const turn = (k / 8) * Math.PI; arches.push([(from + to) / 2 - Math.cos(turn) * 1.8, deck - 2.4 + Math.sin(turn) * 1.8]); }
    arches.push([to, 0], [Math.min(to + 0.8, 23), 0]);
  }
  arches.push([23, deck]);
  b.profile(arches, 2, '#d0b485', dull, 0, z);
  for (const [x, wide, high] of [[-3, 6, 17], [24.6, 6.4, 16], [-9.5, 4.6, 13], [31, 5, 12]] as const) tower(b, random, [x, 0, z + 1], wide, high, stone);
  firs(b, random, 46, [-40, 42], [-14, -23], 4.2, (x) => x < 0 || x > 22);
  // The edge with its railing
  for (let i = -16; i < 17; i++) b.rod(0.045, 1.05, [i * 1.7, 0.52, -6.4], 'y', '#5a4a3a', dull, 5);
  for (const y of [0.55, 1.05]) b.box([56, 0.08, 0.08], [0, y, -6.4], '#6a5644', dull);
  patches(b, random, 18, ['#b7a582', '#a08e6c', '#8f8a5c'], [3, 9]);
}

function koenigsstuhl(b: Kit, random: Random): void {
  water(b, random, [-95, 40], [-9, -69], '#4f9a98');
  b.box([190, 0.05, 5], [0, 0, -7.5], '#e4decb', dull);
  // White rocks along the sea, and the forest above them
  for (let i = 0; i < 17; i++) {
    const [x, z, high] = [30 - i * 1.55 - (i % 2), -13 - i * 2.6, 17 - i * 0.32 + (random() - 0.5) * 5];
    b.place([x, 0, z], { y: 20 + random() * 25 }, () => {
      const [w, c] = [6 + random() * 2.5, blend('#f1efe4', '#a9b3ac', random() * 0.6)];
      b.rod(w, high, [0, high / 2, 0], 'y', c, dull, 5, w * (0.5 + random() * 0.12));
      b.rod(w * 0.75, high * 0.5, [-w * 0.55, high * 0.25, 1.5], 'y', blend(c, '#ffffff', 0.4), dull, 5, 0.3);
    });
    tree(b, random, [x + 1.4, high - 1, z], 5 + random() * 2, '#5f9a48');
    tree(b, random, [x + 5.4, high - 1.2, z - 0.6], 5 + random() * 2, '#6da552');
  }
  for (let i = 0; i < 46; i++) {
    const [x, z, s] = [(random() - 0.5) * 60, -6 - random() * 4.5, 0.2 + random() * 0.55];
    b.ball([s * 1.4, s, s], [x, s * 0.2, z], blend('#ffffff', '#8d9490', random()), dull, { y: random() * 180 }, 5);
  }
  // Somebody's sail, and a gull
  b.box([2.2, 0.4, 0.8], [-17, 0.1, -46], '#a34a38', dull);
  b.faces([[[-18, 0.7, -46], [-16.4, 0.7, -46], [-17, 5, -46], [-17, 5, -46]]], '#ffffff', dull);
  for (const [x, y] of [[-8, 8.5], [-11, 10], [-4.5, 11]] as const) b.faces([[[x, y, -30], [x - 0.9, y + 0.35, -30], [x - 0.9, y + 0.45, -30], [x, y + 0.16, -30]], [[x, y, -30], [x + 0.9, y + 0.35, -30], [x + 0.9, y + 0.45, -30], [x, y + 0.16, -30]]], '#ffffff', dull);
  patches(b, random, 16, ['#d8cfb4', '#c9c0a4', '#ebe5d2'], [3, 6]);
}

function adrspach(b: Kit, random: Random): void {
  const stone = '#b3a78f';
  forest(b, random, -58, 9, ['#446b40', '#53804a']);
  // The towers stand close, like people in a queue.
  for (let i = 0; i < 30; i++) {
    const x = -33 + i * 2.3 + random();
    tower(b, random, [x, 0, -34 - random() * 14], 3.4 + random() * 2, 10 + random() * 11, blend(stone, '#7f8478', random() * 0.35), true);
  }
  for (const [x, z, wide, high] of [[-12.5, -20, 4.4, 15], [-7.4, -23, 3.4, 8.6], [12.4, -21, 4.2, 19], [18.6, -20, 5, 13]] as const) tower(b, random, [x, 0, z], wide, high, stone, true);
  // The Lovers: two that lean together. The Mayor has a hat.
  for (const [x, lean] of [[4.1, -4], [6.7, 4]] as const) b.place([x, 0, -23], { z: lean }, () => { tower(b, random, [0, 0, 0], 2.4, 12, stone); b.ball([2.3, 2.6, 2.3], [0, 13, 0], blend(stone, '#ffffff', 0.12), dull, {}, 7); });
  b.rod(2.2, 0.45, [-7.4, 8.9, -23], 'y', '#8b8069', dull, 8);
  b.rod(1.3, 1.6, [-7.4, 9.9, -23], 'y', '#8b8069', dull, 8);
  // The small lake with the new boat
  b.place([1, 0, -11.5], {}, () => b.scaled([2.9, 1, 1], () => b.rod(4.6, 0.05, [0, 0.02, 0], 'y', '#3f8f7c', dull, 14)));
  for (const [x, z, w] of [[-4, -10, 3], [6, -12.5, 4], [1, -13.5, 3]] as const) b.box([w, 0.05, 0.1], [x, 0.01, z], '#8fc9b6', dull);
  boat(b, [7.6, 0.06, -10.6], 20, '#c8472f');
  firs(b, random, 26, [-34, 34], [-17, -30], 6, (x) => Math.abs(x - 3) > 9);
  patches(b, random, 16, ['#c9b78c', '#b8a67c', '#8f9a5e'], [3, 7]);
  weeds(b, random, 110, [5, 12], [0.15, 0.4], ['#6f9448', '#84a656'], (_, z) => z > -6 && Math.abs(z) > 2);
}

function snezka(b: Kit, random: Random): void {
  const [x, z, high] = [8, -76, 27];
  mountain(b, random, [x, z], 46, high, '#8f9a78', { sharp: 0.95, snow: 0.88 });
  mountain(b, random, [-38, -80], 34, 15, '#7f9a72', { sharp: 0.7 });
  mountain(b, random, [54, -78], 30, 13, '#86a078', { sharp: 0.7 });
  // The round house on the top: three plates
  for (const [dx, y, r] of [[-1.7, 0, 1.7], [0.4, 0.9, 2.1], [2.5, 0.1, 1.5]] as const) { b.rod(r, 0.9, [x + dx, high - 1.9 + y, z + 3], 'y', '#e9ecee', dull, 12, r * 1.25); b.rod(r * 1.27, 0.3, [x + dx, high - 1.4 + y, z + 3], 'y', '#3c4a58', dull, 12); }
  firs(b, random, 120, [-44, 52], [-30, -44], 7.5);
  // The cable car
  const stops: Vec[] = [[19, 4.6, -15], [15.5, 11, -33], [12, 18, -50], [x + 2, high - 1.6, z + 4]];
  b.pipe(stops, 0.07, '#2e3439', dull, 4);
  b.pipe(stops.map(([a, h, d]): Vec => [a + 1.6, h, d]), 0.07, '#2e3439', dull, 4);
  for (const [a, h, d] of stops.slice(1, 3)) { b.rod(0.5, h, [a + 0.8, h / 2, d], 'y', '#8d979f', dull, 6, 0.25); b.box([2.6, 0.35, 0.5], [a + 0.8, h - 0.1, d], '#6d7880', dull); }
  for (const [t, side, colour] of [[0.35, 0, '#d23c32'], [0.8, 1.6, '#2f6fb0'], [1.45, 0, '#e8b030'], [2.3, 1.6, '#d23c32']] as const) {
    const [from, to, s] = [stops[Math.floor(t)]!, stops[Math.floor(t) + 1]!, t % 1];
    const at = from.map((v, i) => v + (to[i]! - v) * s) as Vec;
    b.box([0.08, 1.1, 0.08], [at[0] + side, at[1] - 1.1, at[2]], '#2e3439', dull);
    b.block([1.7, 1.7, 1.5], [at[0] + side, at[1] - 2.8, at[2]], colour, dull, 0.2);
    b.box([1.4, 0.7, 1.55], [at[0] + side, at[1] - 2, at[2]], '#dfeaf2', dull);
  }
  b.box([8, 3.4, 6], [20.5, 0, -17], '#e6e2d6', dull);
  b.box([9, 0.5, 7], [20.5, 3.4, -17], '#7c4a38', dull);
  b.box([4.5, 1.7, 0.1], [19.5, 0.8, -13.97], '#46586a', dull);
  weeds(b, random, 150, [5, 17], [0.12, 0.35], ['#7fa050', '#94b05c'], (_, wz) => Math.abs(wz) > 2.5, '#f2d03c');
  patches(b, random, 12, ['#8c8f8c', '#9b9e9a'], [2, 5]);
}

function strbskePleso(b: Kit, random: Random): void {
  for (const [x, wide, high] of [[-36, 17, 20], [-20, 15, 26], [-5, 14, 23], [9, 15, 29], [25, 16, 24], [42, 18, 21]] as const) mountain(b, random, [x, -78], wide, high, '#77828e', { snow: 0.68, sharp: 1.15 });
  water(b, random, [-60, 60], [-6, -44], '#3f6f8c');
  b.box([190, 0.3, 14], [0, 0, -51], '#5f8250', dull);
  firs(b, random, 130, [-52, 54], [-45, -56], 7, (x, z) => x < 6 || x > 27 || z < -53);
  // The large hotel with its towers
  const [wall, roof] = ['#f3ead6', '#a34434'];
  b.box([15, 6.5, 6], [16.5, 0.3, -48], wall, dull);
  b.faces([[[8.6, 6.8, -44.6], [24.4, 6.8, -44.6], [22.8, 9.4, -48], [10.2, 9.4, -48]], [[24.4, 6.8, -44.6], [24.4, 6.8, -51.4], [22.8, 9.4, -48], [22.8, 9.4, -48]], [[8.6, 6.8, -51.4], [8.6, 6.8, -44.6], [10.2, 9.4, -48], [10.2, 9.4, -48]]], roof, dull);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 9; c++) b.box([0.8, 1.2, 0.1], [10.2 + c * 1.57, 1.1 + r * 2, -45], '#42566a', dull);
  spire(b, [9.3, 0.3, -45.4], 2.2, 8.6, 4.4, wall, roof, 8);
  spire(b, [23.7, 0.3, -45.4], 2.2, 8.6, 4.4, wall, roof, 8);
  house(b, [16.5, 0.3, -45.6], [4, 7.6, 2.4], wall, roof, { rows: 3, columns: 2 });
  boat(b, [-6.5, 0.05, -12], -16, '#e8e2d2');
  for (let i = 0; i < 22; i++) { const s = 0.3 + random() * 0.7; b.ball([s * 1.5, s, s], [(i - 11) * 3 + random() * 2, 0.1, -6 - random()], blend('#9aa0a0', '#6b7272', random()), dull, { y: random() * 90 }, 5); }
  fir(b, [-13.5, 0, -7.5], 9);
  fir(b, [-16.8, 0, -9], 11);
  patches(b, random, 14, ['#8f9468', '#a39f7e'], [3, 7]);
}

function ksiaz(b: Kit, random: Random): void {
  const [wall, rose, roof] = ['#efe2c8', '#d99a86', '#4c6a62'];
  const [cx, cz, y] = [9, -52, 8.5];
  mountain(b, random, [cx, cz - 2], 36, y + 7, '#4f7344', { sharp: 0.38 });
  forest(b, random, -86, 12, ['#7d9a72', '#8aa67c']);
  // The rose front in the middle, older houses beside it, and the great round tower behind
  spire(b, [cx + 2, y, cz - 4], 5, 12.5, 2.4, wall, roof, 10);
  b.rod(1.7, 3, [cx + 2, y + 15.6, cz - 4], 'y', wall, dull, 8);
  b.rod(2, 4, [cx + 2, y + 18.8, cz - 4], 'y', roof, dull, 8, 0.05);
  house(b, [cx - 1, y, cz + 3], [11, 9.5, 8], rose, '#8c4a3a', { top: 4, rows: 3, columns: 5 });
  house(b, [cx - 11, y - 0.6, cz + 1], [8, 7.5, 8], wall, '#8c4a3a', { top: 4, rows: 3, columns: 4 });
  house(b, [cx + 10.5, y - 0.6, cz + 1], [10, 7.5, 8], wall, '#8c4a3a', { top: 4, rows: 3, columns: 4 });
  spire(b, [cx - 16, y - 1, cz + 3], 3, 9, 5, wall, roof, 8);
  spire(b, [cx + 5.4, y, cz + 6.6], 2.2, 10.5, 4.5, rose, roof, 8);
  spire(b, [cx - 7.4, y, cz + 6.6], 2.2, 10.5, 4.5, rose, roof, 8);
  spire(b, [cx + 16.5, y - 1, cz + 3], 3, 8, 5, wall, roof, 8);
  b.box([40, 3, 2], [cx, y - 3.4, cz + 9], '#a89c84', dull);
  for (let i = 0; i < 62; i++) tree(b, random, [-34 + random() * 84, Math.max(0, 3 - random() * 5), -33 - random() * 7], 6 + random() * 2, ['#5f8a42', '#7f9a46', '#4f7a40', '#b08a40'][Math.floor(random() * 4)]!);
  // The road to the gate
  b.box([190, 0.03, 5.4], [0, 0.004, 0], '#8d857a', dull);
  for (const x of [-9.5, -14.5, 11, 16.5]) { b.box([0.9, 1.5, 0.9], [x, 0, -4.6], '#b9ac92', dull); b.ball([0.8, 0.8, 0.8], [x, 1.8, -4.6], '#cabd9f', dull, {}, 7); }
  weeds(b, random, 130, [5, 18], [0.12, 0.34], ['#6f9a48', '#86aa56'], (_, z) => Math.abs(z) > 3, '#ffffff');
}

/** A round red roof that gets narrow at the top, as on many churches in Bavaria. */
function dome(b: Kit, [x, y, z]: Vec, wide: number, colour: string): void {
  b.ball([wide * 1.15, wide * 0.95, wide * 1.15], [x, y + wide * 0.3, z], colour, dull, {}, 9);
  b.rod(wide * 0.2, wide * 0.8, [x, y + wide * 0.95, z], 'y', colour, dull, 7, 0.02);
}

function koenigssee(b: Kit, random: Random): void {
  water(b, random, [-95, 95], [-5.6, -62], '#2f7a72');
  // The mountains stand in the water on both sides, and the highest one looks over the end of the lake.
  mountain(b, random, [6, -92], 30, 34, '#7c8791', { snow: 0.5, sharp: 1.1 });
  mountain(b, random, [-32, -62], 28, 36, '#5f7a62', { snow: 0.86, sharp: 0.62 });
  mountain(b, random, [44, -62], 28, 38, '#587459', { snow: 0.86, sharp: 0.62 });
  b.scaled([1.7, 1, 0.7], () => b.rod(8.5, 0.6, [7.6, 0.2, -63], 'y', '#7fa05a', dull, 14));
  firs(b, random, 30, [1, 27], [-47, -51], 6, (x) => x < 5 || x > 21);
  // The church with its red domes
  const [white, red] = ['#f6f2e8', '#b8362c'];
  b.box([7, 4.6, 4.4], [13, 0.4, -43], white, dull);
  b.faces([[[9.2, 4.9, -40.4], [16.8, 4.9, -40.4], [15.8, 7, -43], [10.2, 7, -43]]], red, dull);
  for (const x of [10.6, 13, 15.4]) b.box([0.7, 1.7, 0.1], [x, 1.8, -40.75], '#4a5a66', dull);
  for (const [x, z, r, h] of [[8.8, -42, 2, 5.2], [17.2, -42, 2, 5.2], [13, -41, 2.3, 4.4]] as const) { b.rod(r, h, [x, 0.4 + h / 2, z], 'y', white, dull, 10); dome(b, [x, h + 0.4, z], r * 1.75, red); }
  for (const x of [10.4, 15.6]) { b.rod(0.75, 9.4, [x, 5, -44.4], 'y', white, dull, 8); dome(b, [x, 9.6, -44.4], 1.7, red); }
  // The boat of the captain with the trumpet
  b.place([12.6, 0, -15.5], { y: 6 }, () => {
    b.scaled([1, 1, 1], () => b.block([9, 0.75, 1.9], [0, 0, 0], '#7a4a2c', dull, 0.3));
    b.box([6.6, 0.12, 1.9], [-0.4, 1.95, 0], '#e9e2d0', dull);
    for (const x of [-3.4, -1.2, 1, 2.6]) for (const side of [0.8, -0.8]) b.box([0.1, 1.25, 0.1], [x, 0.7, side], '#5a3620', dull);
    for (const [i, x] of [-2.6, -1.6, -0.2, 1.6].entries()) { b.box([0.4, 0.6, 0.35], [x, 0.7, 0.3], ['#c8472f', '#2f6fb0', '#e8b030', '#4c7a48'][i]!, dull); b.ball([0.32, 0.34, 0.32], [x, 1.45, 0.3], '#e2b08c', dull, {}, 6); }
    b.box([0.4, 0.75, 0.35], [3.7, 0.7, 0], '#22303c', dull);
    b.ball([0.34, 0.36, 0.34], [3.7, 1.6, 0], '#e2b08c', dull, {}, 6);
    b.rod(0.05, 0.6, [4.15, 1.62, 0], 'x', '#e8b030', dull, 6, 0.16);
  });
  b.box([190, 0.35, 0.5], [0, 0, -5.3], '#9a8f7c', dull);
  patches(b, random, 14, ['#8f9668', '#a39f7e'], [3, 8]);
}

function ceskyKrumlov(b: Kit, random: Random): void {
  const [cream, tile] = ['#f1e0bb', '#a8492f'];
  forest(b, random, -72, 12, ['#557f48', '#648f52', '#4a7242']);
  // The river comes from the left, goes around the old town, and leaves on the right.
  b.place([9, 0, -31], {}, () => { b.scaled([1.75, 1, 1], () => b.rod(23, 0.04, [0, 0.02, 0], 'y', '#4a8794', dull, 26)); b.scaled([1.75, 1, 1], () => b.rod(14.2, 0.5, [0, 0.2, -2.6], 'y', '#a39a84', dull, 26)); });
  for (const [x, z, w] of [[-6, -13.8, 5], [5, -10.6, 6], [17, -12.6, 5], [28, -16, 4]] as const) b.box([w, 0.05, 0.12], [x, 0.02, z], '#a9cdd2', dull);
  const walls = ['#f3e3c0', '#e8b98f', '#f4f0e4', '#d98f78', '#c9d3b8', '#ecd08a', '#b9cbd6'];
  for (const [n, z] of [-24, -29.5, -35].entries()) for (let i = 0; i < 9 - n; i++) {
    const x = -7 + n * 2 + i * 4.1 + random() * 0.6;
    house(b, [x, 0.4 + n * 0.8, z], [3.3 + random() * 0.6, 3 + random() * 1.8, 4], walls[Math.floor(random() * walls.length)]!, blend(tile, '#c8694a', random() * 0.7), { columns: 2, top: 2.4 + random() });
  }
  // The castle on its rock, and the round tower with its gallery
  for (let i = 0; i < 9; i++) tower(b, random, [-3 + i * 4.4, 0, -47 + (i % 2)], 6.5, 8 + random() * 1.5, '#8f8a78');
  b.box([25, 6, 5], [22, 8.4, -48], cream, dull);
  b.faces([[[9.2, 14.2, -45.3], [34.8, 14.2, -45.3], [34.8, 17, -48], [9.2, 17, -48]]], tile, dull);
  for (let i = 0; i < 9; i++) for (const y of [9.8, 12.2]) b.box([1, 1.3, 0.1], [11.4 + i * 2.65, y, -45.48], '#4b5862', dull);
  const [x, z] = [4.6, -45.5];
  b.rod(2.9, 9.5, [x, 12.6, z], 'y', '#e9b59a', dull, 14);
  for (let i = 0; i < 9; i++) { const turn = (i / 8) * Math.PI; b.box([0.55, 5.5, 0.12], [x + Math.cos(turn) * 2.9, 10, z + Math.sin(turn) * 2.9], '#f6e6c8', dull, { y: 90 - (turn * 180) / Math.PI }); }
  b.rod(3.5, 0.5, [x, 17.4, z], 'y', '#f6e6c8', dull, 14);
  b.rod(3, 2.6, [x, 18.8, z], 'y', '#5a4238', dull, 14);
  for (let i = 0; i < 9; i++) { const turn = (i / 8) * Math.PI; b.box([0.4, 2.6, 0.4], [x + Math.cos(turn) * 3.3, 17.5, z + Math.sin(turn) * 3.3], '#f6e6c8', dull); }
  b.rod(3.8, 1.5, [x, 20.8, z], 'y', '#6fa08c', dull, 14, 1.7);
  b.rod(1.2, 1.7, [x, 22.3, z], 'y', '#f6e6c8', dull, 10);
  b.rod(1.7, 2.6, [x, 24.4, z], 'y', '#6fa08c', dull, 10, 0.03);
  // A bear that waits for honey
  b.place([5.2, 0, 3.6], { y: -38 }, () => {
    const [fur, dark] = ['#6e4a30', '#3a261a'];
    b.ball([1.15, 1.35, 1.05], [0, 0.62, 0], fur, dull, {}, 8);
    b.ball([0.78, 0.7, 0.74], [0.1, 1.5, 0], fur, dull, {}, 8);
    b.ball([0.4, 0.3, 0.34], [0.46, 1.42, 0], '#a98058', dull, {}, 7);
    b.ball([0.12, 0.1, 0.14], [0.66, 1.48, 0], dark, dull, {}, 5);
    for (const side of [0.27, -0.27]) { b.ball([0.24, 0.26, 0.22], [0, 1.84, side], fur, dull, {}, 6); b.ball([0.07, 0.09, 0.07], [0.42, 1.62, side * 0.65], dark, dull, {}, 5); b.ball([0.5, 0.36, 0.4], [0.5, 0.18, side * 1.35], dark, dull, {}, 6); b.ball([0.34, 0.75, 0.32], [0.42, 0.9, side * 1.5], fur, dull, { z: 30 }, 6); }
  });
  patches(b, random, 18, ['#a89f88', '#958c76', '#b5ac96'], [2.5, 9]);
}

function neuschwanstein(b: Kit, random: Random): void {
  const [white, roof] = ['#f4f3ee', '#5c7084'];
  mountain(b, random, [-30, -88], 34, 29, '#75828e', { snow: 0.62 });
  mountain(b, random, [46, -90], 32, 25, '#7d8a94', { snow: 0.66 });
  mountain(b, random, [10, -58], 25, 13, '#7f8474', { sharp: 0.36 });
  const y = 7.5;
  // The long high house, with a tower at each end, and the lower gate on the left
  b.box([15, 9, 6], [13, y, -54], white, dull);
  b.faces([[[5.2, y + 8.9, -50.8], [20.8, y + 8.9, -50.8], [20.8, y + 13, -54], [5.2, y + 13, -54]]], roof, dull);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 6; c++) b.box([0.75, 1.5, 0.1], [7.4 + c * 2.25, y + 1.2 + r * 2.7, -50.97], '#4a5864', dull);
  house(b, [21.6, y, -53], [5.6, 9.4, 7], white, roof, { top: 4.6, rows: 3, columns: 2 });
  for (const [x, z, wide, high, hat] of [[5.4, -51, 2, 12.5, 5.5], [10.4, -57, 2.5, 14.6, 5.6], [18.4, -50.6, 1.4, 11.5, 4.4], [24.8, -51, 1.4, 11, 4.4], [-7.6, -51, 1.8, 6, 3.4], [-2.6, -51, 1.8, 6, 3.4]] as const) {
    spire(b, [x, y - 1, z], wide, high, hat, white, roof, 9);
    b.rod(wide * 0.86, 0.45, [x, y - 1.3 + high, z], 'y', '#d9d6cc', dull, 9);
  }
  b.box([5.4, 4.6, 4], [-5.1, y - 1, -52.5], '#c98a70', dull);
  b.box([1.7, 2.5, 0.1], [-5.1, y - 1, -50.45], '#3a3430', dull);
  b.box([9, 3, 2.4], [1.4, y - 1, -53], white, dull);
  firs(b, random, 95, [-40, 60], [-30, -40], 6);
  forest(b, random, -80, 9, ['#4d7550', '#5b8458']);
  // The road that goes round and round
  b.box([190, 0.03, 5.4], [0, 0.004, 0], '#70757a', dull);
  for (let i = -14; i < 15; i++) b.box([2.4, 0.034, 0.12], [i * 5, 0.004, 2.45], '#eceeea', dull);
  // No parking
  b.rod(0.06, 2.6, [6.6, 1.3, -4.4], 'y', '#8d979f', dull, 6);
  b.rod(0.55, 0.06, [6.6, 2.7, -4.33], 'z', '#c8302a', dull, 16);
  b.rod(0.43, 0.07, [6.6, 2.7, -4.31], 'z', '#2f62b0', dull, 16);
  b.box([0.95, 0.13, 0.03], [6.6, 2.64, -4.26], '#c8302a', dull, { z: 0 });
  weeds(b, random, 130, [5, 18], [0.12, 0.34], ['#6f9a48', '#86aa56'], (_, z) => Math.abs(z) > 3.2, '#ffffff');
}

/** How the picture is taken: from which side one sees the van, and how far it is from the middle. */
export interface Sight extends Place { around: number; aside: readonly [number, number] }

const day = (sky: readonly [string, string], sun: readonly [string, number, Vec] = ['#fff3dc', 3.3, [-9, 13, 12]], soft = 1.5, exposure = 1.08) => ({ sky, sun, soft, shine: 0.6, exposure });

export const sights: readonly Sight[] = [
  { id: 'grossglockner', ground: '#8b9a62', build: grossglockner, around: -40, aside: [0.13, -0.17], light: day(['#4f8fd0', '#dcebf5']) },
  { id: 'hallstatt', ground: '#a39f90', build: hallstatt, around: -36, aside: [0.15, -0.17], light: day(['#7fb2d8', '#f3eadb'], ['#ffe9c4', 3.2, [-12, 11, 9]]) },
  { id: 'bastei', ground: '#a4946f', build: bastei, around: 38, aside: [0.13, -0.15], light: day(['#8fb8d8', '#f8ead2'], ['#ffdca8', 3.5, [-12, 9, 10]]) },
  { id: 'koenigsstuhl', ground: '#cfc6ac', build: koenigsstuhl, around: 40, aside: [0.13, -0.15], light: day(['#6fb0dc', '#e9f3f3'], ['#fff6e4', 2.7, [-13, 11, 4]], 1.15, 1) },
  { id: 'adrspach', ground: '#a99c72', build: adrspach, around: -38, aside: [0.14, -0.15], light: day(['#9fc0d0', '#f2ecd8'], ['#fff0d0', 3.1, [-8, 13, 10]]) },
  { id: 'snezka', ground: '#86a058', build: snezka, around: 38, aside: [0.13, -0.17], light: day(['#5f9fd8', '#e2eef4']) },
  { id: 'strbske-pleso', ground: '#8b8f70', build: strbskePleso, around: -40, aside: [0.13, -0.16], light: day(['#6aa4d4', '#f0ece4'], ['#ffeed0', 3.2, [-10, 12, 11]]) },
  { id: 'ksiaz', ground: '#7a9a52', build: ksiaz, around: 40, aside: [0.13, -0.17], light: day(['#88a8cc', '#ffdfb8'], ['#ffd29a', 3.5, [-12, 8, 11]]) },
  { id: 'koenigssee', ground: '#939270', build: koenigssee, around: -38, aside: [0.13, -0.17], light: day(['#69a5d6', '#e6eff2']) },
  { id: 'cesky-krumlov', ground: '#a0967e', build: ceskyKrumlov, around: 38, aside: [0.13, -0.17], light: day(['#7fb0d8', '#f5ead4'], ['#ffe6bd', 3.3, [-11, 11, 11]]) },
  { id: 'neuschwanstein', ground: '#7f9d55', build: neuschwanstein, around: -40, aside: [0.13, -0.17], light: day(['#6fa2d2', '#eaf0f2']) },
];
