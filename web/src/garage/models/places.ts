import { blend, type Kit, type Vec } from './kit';

// Where sellers take the photos for their ads. The vehicle stands in the middle, the camera is on the side of +Z, and nothing but
// short weeds is nearer to the middle than `clear` metres.

export const clear = 4.4;

export interface Light {
  /** The colour of the sun, its power, and where it comes from. */
  sun: readonly [colour: string, power: number, from: Vec];
  /** Light from all sides. */
  soft: number;
  /** Reflections in glass and paint. */
  shine: number;
  /** The colours of the sky, from above to the horizon. */
  sky: readonly [string, string];
  /** A cheap camera makes everything too bright or too dark. */
  exposure: number;
}
export interface Place { id: string; ground: string; light: Light; build: (b: Kit, random: () => number) => void }
export interface SellersPlace extends Place {
  /** For those who cannot see the picture. */
  text: string;
  /** With the colour that lies over the whole picture, and how much of it. */
  light: Light & { cast: readonly [colour: string, amount: number] };
}

const ground = { gloss: 0 } as const;

/** Flat round spots on the ground, so that it is not all of one colour. */
export function patches(b: Kit, random: () => number, count: number, colours: readonly string[], reach: readonly [number, number], y = 0.004): void {
  for (let i = 0; i < count; i++) {
    const [turn, far, size] = [random() * 360, reach[0] + random() * (reach[1] - reach[0]), 0.6 + random() * 1.7];
    const at: Vec = [Math.cos(turn) * far, y + i * 0.0006, Math.sin(turn) * far];
    b.place(at, { y: turn }, () => b.scaled([1.5, 1, 1], () => b.rod(size, 0.002, [0, 0, 0], 'y', colours[i % colours.length]!, ground, 9)));
  }
}

/** Blades of grass or weeds in a bunch. */
function tuft(b: Kit, random: () => number, [x, y, z]: Vec, high: number, colours: readonly string[], flower?: string): void {
  const blades = 5;
  for (let i = 0; i < blades; i++) {
    const [turn, lean, h] = [random() * Math.PI * 2, 0.12 + random() * 0.3, high * (0.6 + random() * 0.5)];
    const [dx, dz] = [Math.cos(turn), Math.sin(turn)];
    const [w, tip]: [number, Vec] = [0.018 + high * 0.03, [x + dx * lean * high, y + h, z + dz * lean * high]];
    const quad: [Vec, Vec, Vec, Vec] = [[x - w, y, z], [x + w, y, z], [tip[0] + w * 0.2, tip[1], tip[2]], [tip[0] - w * 0.2, tip[1], tip[2]]];
    b.faces([quad], colours[i % colours.length]!, ground);
    if (flower && i < 2) b.ball([0.07, 0.05, 0.07], tip, flower, ground, {}, 5);
  }
}

/** Bunches between two distances, or anywhere around. `isFree` keeps them away from a road or a wall. */
export function weeds(b: Kit, random: () => number, count: number, reach: readonly [number, number], high: readonly [number, number], colours: readonly string[], isFree: (x: number, z: number) => boolean = () => true, flower?: string): void {
  for (let i = 0; i < count; i++) {
    const [turn, far] = [random() * Math.PI * 2, reach[0] + Math.sqrt(random()) * (reach[1] - reach[0])];
    const [x, z] = [Math.cos(turn) * far, Math.sin(turn) * far];
    if (isFree(x, z)) tuft(b, random, [x, 0, z], high[0] + random() * (high[1] - high[0]), colours, i % 4 ? undefined : flower);
  }
}

export function tree(b: Kit, random: () => number, [x, y, z]: Vec, high: number, leaves: string): void {
  b.rod(high * 0.035, high * 0.5, [x, y + high * 0.25, z], 'y', '#6a4d36', ground, 6);
  for (let i = 0; i < 4; i++) {
    const size = high * (0.36 + random() * 0.16);
    b.ball([size, size * 0.85, size], [x + (random() - 0.5) * high * 0.3, y + high * (0.52 + i * 0.12), z + (random() - 0.5) * high * 0.2], blend(leaves, i % 2 ? '#ffffff' : '#16301c', 0.1), ground, {}, 6);
  }
}

/** A line of trees far away, which hides where the ground ends. */
export function forest(b: Kit, random: () => number, z: number, high: number, colours: readonly string[]): void {
  for (let i = 0; i < 34; i++) {
    const size = high * (0.8 + random() * 0.7);
    b.ball([size * 1.3, size * 1.5, 4], [(i - 16.5) * 2.7 + random(), high * 0.3, z - random() * 5], colours[i % colours.length]!, ground, {}, 6);
  }
}

function hen(b: Kit, [x, z]: readonly [number, number], turn: number, colour: string): void {
  b.place([x, 0, z], { y: turn }, () => {
    b.ball([0.3, 0.24, 0.2], [0, 0.26, 0], colour, ground, { z: 12 }, 7);
    b.ball([0.12, 0.22, 0.1], [0.14, 0.4, 0], colour, ground, { z: -14 }, 6);
    b.box([0.05, 0.06, 0.02], [0.17, 0.5, 0], '#c8281f', ground);
    b.box([0.06, 0.025, 0.025], [0.22, 0.44, 0], '#e8a030', ground);
    b.ball([0.1, 0.24, 0.05], [-0.17, 0.38, 0], blend(colour, '#1a1410', 0.4), ground, { z: 28 }, 6);
    for (const side of [0.05, -0.05]) b.box([0.02, 0.16, 0.02], [0, 0, side], '#d8922c', ground);
  });
}

function tyre(b: Kit, at: Vec, turn: number, isFlat: boolean): void {
  b.place(at, { y: turn }, () => {
    const axis = isFlat ? 'y' : 'z';
    b.rod(0.5, 0.26, [0, isFlat ? 0.13 : 0.5, 0], axis, '#1e2124', ground, 14);
    b.rod(0.29, 0.27, [0, isFlat ? 0.135 : 0.5, 0], axis, '#4c4238', ground, 12);
  });
}

function barn(b: Kit, random: () => number): void {
  const [z, wide, high] = [-8.5, 17, 4.3];
  const boards = 40;
  const step = wide / boards;
  for (let i = 0; i < boards; i++) {
    const x = -wide / 2 + (i + 0.5) * step;
    const isDoor = x > -2.6 && x < 2.2;
    const colour = blend(['#7a5a40', '#866347', '#6d5039', '#91704f'][Math.floor(random() * 4)]!, '#8d8d88', random() * 0.35);
    // The door is open, and it is dark behind it. One board has gone.
    if (isDoor) b.box([step - 0.02, high - 3.3, 0.12], [x, 3.3, z], colour, ground);
    else if (i !== 6) b.box([step - 0.02, high, 0.12], [x, random() * 0.08, z], colour, ground);
  }
  b.box([wide - 0.2, high, 0.1], [0, 0, z - 0.6], '#17120e', ground);
  b.box([2.5, 3.2, 0.1], [3.45, 0.08, z + 0.16], '#7c3f30', ground);
  for (const y of [0.5, 2.7]) b.box([2.5, 0.16, 0.05], [3.45, y, z + 0.24], '#8f5b47', ground);
  b.bar([2.3, 0.6, z + 0.25], [4.6, 2.75, z + 0.25], 0.13, '#8f5b47', ground);
  // The roof looks down at the vehicle.
  const rows = 6;
  for (let i = 0; i < rows; i++) {
    const [y, back] = [high - 0.15 + i * 0.52, i * 0.78];
    for (let k = 0; k < 9; k++) b.box([wide / 9 + 0.11, 0.09, 0.98], [(k - 4) * (wide / 9 + 0.09), y, z + 0.35 - back], blend('#9a5238', '#5c3a2e', random() * 0.8), ground, { x: 33 });
  }
  // Hay
  for (const [x, y, turn] of [[-5.6, 0, 6], [-4.3, 0, -4], [-4.95, 0.62, 2]] as const) {
    b.box([1.2, 0.6, 0.7], [x, y, z + 1.3], '#cfae5b', ground, { y: turn });
    for (const side of [-0.3, 0.3]) b.box([0.04, 0.615, 0.715], [x + side, y, z + 1.3], '#a8863c', ground, { y: turn });
  }
  b.bar([6.2, 0, z + 0.6], [6.5, 1.8, z + 0.15], 0.05, '#a07b4e', ground);
  b.box([0.5, 0.06, 0.05], [6.2, 0.02, z + 0.62], '#4a4f55', ground);
  patches(b, random, 16, ['#8a7350', '#a08a62', '#7d8a4e'], [3, 12]);
  weeds(b, random, 190, [5, 16], [0.15, 0.45], ['#7f9a4a', '#92a558', '#6d8a42'], (x, wz) => wz > z + 0.4 && !(Math.abs(x) < 2.5 && wz < -4));
  hen(b, [-4.5, -0.6], 25, '#b5652f');
  hen(b, [-5.3, -1.5], 200, '#ece4d4');
  hen(b, [2.1, 4.9], 150, '#7d4326');
  tree(b, random, [-12.5, 0, -11], 9, '#5f8a42');
  tree(b, random, [12.5, 0, -10], 8, '#6d9448');
  forest(b, random, -34, 7, ['#5d8048', '#6b8c50', '#547544']);
}

function weedyYard(b: Kit, random: () => number): void {
  const z = -6.4;
  // Old plates of concrete with grass in between
  for (let i = -5; i < 6; i++) for (let k = -2; k < 4; k++) {
    if (random() < 0.12) continue;
    b.box([2.93, 0.03, 2.4], [i * 3 + (k % 2), 0.002 + random() * 0.012, k * 2.5], blend('#a3a096', '#7e7b70', random() * 0.7), ground, { y: (random() - 0.5) * 1.6 });
  }
  // A wall of rusty sheets
  for (let i = 0; i < 46; i++) {
    const x = (i - 22.5) * 0.5;
    const colour = blend('#8b9aa0', '#9a5a34', Math.floor(i / 6) % 3 === 1 ? 0.75 : random() * 0.35);
    b.box([0.34, 2.3, 0.05], [x, 0, z], colour, ground);
    b.box([0.17, 2.3, 0.05], [x + 0.25, 0, z - 0.05], blend(colour, '#20262a', 0.35), ground);
  }
  for (let i = -4; i < 5; i++) b.box([0.09, 2.45, 0.09], [i * 2.8, 0, z - 0.1], '#5a4a3c', ground);
  for (const [i, y] of [[0, 0], [1, 0.27], [2, 0.54], [3, 0.81]] as const) tyre(b, [-5.3 + (i % 2) * 0.07, y, z + 1.1], i * 40, true);
  b.place([-4.2, 0, z + 0.75], { x: -12 }, () => tyre(b, [0, 0, 0], 0, false));
  for (const [x, wz, colour] of [[5.1, z + 1, '#3f6f8f'], [5.8, z + 1.3, '#9a4f2c']] as const) {
    b.rod(0.3, 0.9, [x, 0.45, wz], 'y', colour, ground, 12);
    for (const y of [0.3, 0.6]) b.rod(0.315, 0.04, [x, y, wz], 'y', blend(colour, '#2a1a12', 0.4), ground, 12);
  }
  // An old bath that has become a pond
  b.box([1.5, 0.5, 0.7], [7.6, 0.05, z + 1.5], '#e4e6e2', ground, { y: 14 });
  b.box([1.36, 0.02, 0.56], [7.6, 0.55, z + 1.5], '#4f7a52', { gloss: 0.8 }, { y: 14 });
  // A cat on the wall
  b.place([-2.9, 2.3, z], { y: 190 }, () => {
    b.ball([0.42, 0.2, 0.17], [0, 0.12, 0], '#2a2624', ground, {}, 7);
    b.ball([0.17, 0.16, 0.15], [0.22, 0.24, 0], '#2a2624', ground, {}, 7);
    for (const side of [0.045, -0.045]) b.rod(0.03, 0.07, [0.22, 0.34, side], 'y', '#2a2624', ground, 4, 0.003);
    b.pipe([[-0.2, 0.12, 0], [-0.3, -0.06, 0.05], [-0.28, -0.3, 0.06]], 0.025, '#2a2624', ground, 5);
  });
  patches(b, random, 14, ['#6f8248', '#80904f', '#8b8a5e'], [3.5, 12], 0.02);
  const free = (_: number, wz: number) => wz > z + 0.3;
  weeds(b, random, 340, [4.4, 10], [0.25, 0.85], ['#6f9440', '#86a64c', '#5c8038', '#a3a45a'], free, '#f2d03c');
  // Some have grown up in front of the wheels.
  weeds(b, random, 60, [1.9, 4.3], [0.15, 0.4], ['#6f9440', '#86a64c', '#5c8038'], (_, wz) => wz > 1.7);
  for (let i = 0; i < 26; i++) tuft(b, random, [(i - 12.5) * 0.85 + random() * 0.4, 0, z + 0.25 + random() * 0.3], 0.8 + random() * 0.7, ['#5c8038', '#7b9a46', '#8f9a52']);
  tree(b, random, [-8.6, 0, -9.5], 8, '#5a8a3e');
  tree(b, random, [6.4, 0, -11], 6.5, '#6b9646');
  forest(b, random, -26, 6, ['#5d8048', '#6b8c50']);
}

function roadside(b: Kit, random: () => number): void {
  const [near, far] = [-5.6, -11.6];
  const middle = (near + far) / 2;
  b.box([150, 0.03, near - far], [0, 0.004, middle], '#6a6f73', ground);
  for (const z of [near - 0.35, far + 0.35]) b.box([150, 0.034, 0.13], [0, 0.004, z], '#e8e9e4', ground);
  for (let i = -12; i < 13; i++) b.box([3, 0.034, 0.13], [i * 6 + 1, 0.004, middle], '#e8e9e4', ground);
  // A field behind it
  b.box([150, 0.5, 18], [0, 0, far - 12], '#d9c440', ground);
  for (let i = 0; i < 60; i++) b.box([1.6, 0.1 + random() * 0.14, 1.2], [(i - 30) * 1.4, 0.48, far - 3.6 - random() * 2], i % 2 ? '#e3d052' : '#c9b83a', ground);
  for (let i = -3; i < 4; i++) {
    const [x, z] = [i * 7 + 2.4, near + 0.75];
    if (Math.abs(x) < 3) continue;
    b.box([0.13, 0.95, 0.1], [x, 0, z], '#f2f3f0', ground);
    b.box([0.135, 0.2, 0.105], [x, 0.68, z], '#1d2125', ground);
    b.box([0.07, 0.14, 0.11], [x, 0.71, z], '#f08a24', ground);
  }
  for (const [i, x] of [-19, 1.6, 22].entries()) {
    b.rod(0.13, 7.4, [x, 3.7, far - 2.2], 'y', '#6e5a46', ground, 7);
    b.box([1.9, 0.12, 0.12], [x, 6.8, far - 2.2], '#6e5a46', ground);
    if (i) for (const side of [-0.8, 0, 0.8]) b.pipe([[x - 20.6 + side, 7, far - 2.2], [x - 13.7 + side, 6.45, far - 2.2], [x - 6.9 + side, 6.45, far - 2.2], [x + side, 7, far - 2.2]], 0.018, '#2c3136', ground, 4);
  }
  for (const x of [-15, -8.4, 7.4, 13.8]) tree(b, random, [x, 0, far - 1.6], 6 + random() * 1.5, '#6c8f4c');
  patches(b, random, 26, ['#9b9484', '#8b8574', '#a8a08c'], [0.5, 5]);
  patches(b, random, 5, ['#6f7678'], [2.6, 5], 0.03); // puddles
  weeds(b, random, 170, [4.6, 13], [0.12, 0.4], ['#7d9550', '#8da25a', '#6b8446'], (_, z) => z > near + 0.3, '#ffffff');
  forest(b, random, -40, 7, ['#6d8763', '#7a9270', '#647d5c']);
}

function garages(b: Kit, random: () => number): void {
  const z = -6;
  const doors = ['#5c7a5e', '#8a4b38', '#4b6683', '#6b6358', '#7d3f3a', '#55704f'];
  b.box([24, 2.75, 0.3], [0, 0, z - 0.15], '#8a857b', ground);
  b.box([24.4, 0.28, 1.1], [0, 2.7, z - 0.2], '#4b4a48', ground);
  doors.forEach((colour, i) => {
    const x = (i - 2.5) * 3.7;
    b.box([2.9, 2.25, 0.08], [x, 0.03, z + 0.02], blend(colour, '#3a3028', random() * 0.35), ground);
    for (const side of [-1, 1]) for (const y of [0.15, 1.2]) b.box([1.2, 0.9, 0.03], [x + side * 0.7, y, z + 0.07], blend(colour, '#ffffff', 0.09), ground);
    b.box([0.03, 2.2, 0.03], [x, 0.05, z + 0.07], '#1b1a19', ground);
    b.box([0.16, 0.05, 0.06], [x + 0.2, 1.12, z + 0.1], '#c3c9cd', { gloss: 0.7 });
    b.box([0.34, 0.24, 0.02], [x, 2.38, z + 0.02], '#e9e4d4', ground);
  });
  // Somebody has painted a ball and a goal on the wall, and a lamp hangs there that does not work.
  b.box([0.3, 0.12, 0.3], [-3.7, 2.55, z + 0.4], '#33383d', ground);
  for (let i = -3; i < 4; i++) b.box([0.03, 0.012, 14], [i * 3.6 + 0.6, 0.002, z + 7.2], '#3f4246', ground);
  patches(b, random, 12, ['#666a6e', '#7e8286', '#5b5f63'], [1, 6]);
  b.place([4.7, 0, -3.6], { y: 25 }, () => {
    b.rod(0.24, 0.85, [0, 0.42, 0], 'y', '#6b7278', ground, 10, 0.28);
    b.rod(0.3, 0.06, [0, 0.88, 0], 'y', '#4d5358', ground, 10);
  });
  tyre(b, [-5, 0, -4.6], 20, true);
  weeds(b, random, 46, [4.6, 9], [0.1, 0.35], ['#5e7040', '#6e7f4a'], (_, wz) => wz > z + 0.2 && wz < z + 0.9);
  for (const x of [-9, 1.8, 10]) tree(b, random, [x, 1.5, z - 4.5], 7, '#33452f');
}

function flats(b: Kit, random: () => number): void {
  b.box([70, 0.03, 17], [0, 0.002, 1], '#75797c', ground);
  b.box([70, 0.14, 0.2], [0, 0, -7.6], '#b9b7b0', ground);
  for (let i = -8; i < 9; i++) b.box([0.12, 0.034, 4.6], [i * 2.6 + 0.8, 0.002, -5.2], '#e4e4de', ground);
  const colours = ['#e2c08a', '#d99a6c', '#c9d2c2'];
  for (const [n, x, z, floors, width] of [[0, -14, -27, 8, 21], [1, 9.5, -30, 8, 21], [2, 32, -25, 6, 16]] as const) {
    const high = floors * 2.8 + 1.2;
    b.box([width, high, 9], [x, 0, z - 4.5], '#d8d4c8', ground);
    b.box([width, 0.5, 9.2], [x, high, z - 4.5], '#8c8a84', ground);
    const windows = Math.floor(width / 2.9);
    for (let f = 0; f < floors; f++) {
      if (f % 2) b.box([width + 0.05, 1.15, 0.05], [x, 1 + f * 2.8 - 0.05, z], colours[n]!, ground);
      for (let i = 0; i < windows; i++) {
        const wx = x + (i - (windows - 1) / 2) * 2.9;
        b.box([1.7, 1.4, 0.08], [wx, 1.9 + f * 2.8, z + 0.02], random() < 0.16 ? '#e8d8b0' : '#4c6273', { gloss: 0.6 });
        b.box([0.08, 1.4, 0.1], [wx + 0.25, 1.9 + f * 2.8, z + 0.03], '#eceae4', ground);
        if (i % 3 === 1 && f) {
          b.box([2.2, 0.95, 1.1], [wx, 1 + f * 2.8, z + 0.5], blend(colours[n]!, '#ffffff', 0.25), ground);
          if (random() < 0.4) b.box([1.1, 0.7, 0.03], [wx - 0.2, 1.35 + f * 2.8, z + 1.08], ['#ffffff', '#4a7ab0', '#c8504a'][f % 3]!, ground);
        }
      }
    }
  }
  // Two small cars that are parked there, too
  for (const [x, colour, turn] of [[-6.6, '#c23b2e', 90], [6.9, '#dfe3e4', 90], [9.5, '#3d6a8c', 90]] as const) {
    b.place([x, 0, -5.4], { y: turn }, () => {
      b.block([3.9, 0.55, 1.6], [0, 0.3, 0], colour, { gloss: 0.5 }, 0.12);
      b.block([2.1, 0.5, 1.36], [-0.15, 0.82, 0], '#2b3a46', { gloss: 0.8 }, 0.2);
      b.block([1.75, 0.12, 1.4], [-0.15, 1.27, 0], colour, { gloss: 0.5 }, 0.05);
      for (const px of [-0.2, 0.8, -1.08]) for (const side of [0.67, -0.67]) b.box([0.08, 0.47, 0.05], [px, 0.83, side], colour, { gloss: 0.5 });
      for (const wx of [1.2, -1.2]) b.rod(0.3, 1.62, [wx, 0.3, 0], 'z', '#1c1f22', ground, 10);
    });
  }
  // A frame for carpets, as behind every such house
  for (const x of [-3.4, -1]) b.rod(0.05, 1.9, [x, 0.95, -10.5], 'y', '#4e7fa0', ground, 6);
  b.rod(0.05, 2.5, [-2.2, 1.9, -10.5], 'x', '#4e7fa0', ground, 6);
  b.box([1.3, 1.1, 0.04], [-2.2, 0.8, -10.45], '#a33f3a', ground);
  b.box([1.1, 0.9, 0.045], [-2.2, 0.9, -10.45], '#c98a52', ground);
  for (const x of [-10.5, 3.6, 13]) tree(b, random, [x, 0, -12], 5.5 + random() * 2, '#7a9a4e');
  patches(b, random, 8, ['#6c7073', '#808487'], [1, 5], 0.034);
  weeds(b, random, 150, [8, 20], [0.1, 0.22], ['#7f9c4c', '#8fab58'], (_, z) => z < -7.9);
}

export const sellersPlaces: readonly SellersPlace[] = [
  {
    id: 'barn', text: 'in front of an old barn', ground: '#93805a', build: barn,
    light: { sun: ['#ffd9a0', 3.3, [9, 7, 10]], soft: 1.25, shine: 0.5, sky: ['#a9c3d6', '#f3e3c2'], exposure: 1.05, cast: ['#ffb45a', 0.1] },
  },
  {
    id: 'weeds', text: 'in a yard full of weeds', ground: '#7d8450', build: weedyYard,
    light: { sun: ['#fffbe8', 4.4, [-3, 14, 7]], soft: 1.5, shine: 0.8, sky: ['#cfe0ea', '#fbfbf4'], exposure: 1.38, cast: ['#f4ffd8', 0.08] },
  },
  {
    id: 'road', text: 'beside a country road', ground: '#8d8a72', build: roadside,
    light: { sun: ['#e8eef4', 0.9, [4, 14, 6]], soft: 1.9, shine: 0.65, sky: ['#9aa5ad', '#ccd2d4'], exposure: 0.86, cast: ['#8fa6b8', 0.14] },
  },
  {
    id: 'garages', text: 'at night, in front of a row of garages', ground: '#74787c', build: garages,
    // The flash of the phone
    light: { sun: ['#f4f8ff', 3.6, [0.6, 2.2, 12]], soft: 0.16, shine: 0.1, sky: ['#070b14', '#141c2a'], exposure: 1.12, cast: ['#4a5f9a', 0.08] },
  },
  {
    id: 'flats', text: 'on a car park between blocks of flats', ground: '#8a9560', build: flats,
    // Against the sun
    light: { sun: ['#ffcf9a', 3.8, [-10, 7, -9]], soft: 1.15, shine: 0.45, sky: ['#d9d3d6', '#ffe9cc'], exposure: 1.12, cast: ['#ff9a6a', 0.12] },
  },
];
