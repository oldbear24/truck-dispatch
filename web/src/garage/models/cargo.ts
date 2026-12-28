import type { CargoId } from '../catalogue/vehicles';
import { arc, type Kit, type Look, type Point, type Vec } from './kit';
import { bright, chrome, iron, plastic, steel } from './looks';

/** A repeatable value from 0 to 1, so that a heap or a log looks the same every time. */
const chance = (i: number) => {
  const v = Math.sin(i * 127.1 + 11.7) * 43758.5453;
  return v - Math.floor(v);
};

const wood: Look = { gloss: 0.1, dirt: 0.4 };

/** What lies in a tipper: its colours, how rough it is and how much it shines. */
const bulk = {
  gravel: { colours: ['#8b8780', '#7b7770', '#99948b'], rough: 0.09, gloss: 0.05 },
  grain: { colours: ['#d9ae52', '#cfa146', '#e2bb66'], rough: 0.03, gloss: 0.05 },
  coal: { colours: ['#2b2e33', '#1f2226', '#383c42'], rough: 0.13, gloss: 0.4 },
  sand: { colours: ['#cdb48c', '#c3a97f', '#d6bf9a'], rough: 0.02, gloss: 0.05 },
  salt: { colours: ['#eef1f3', '#e2e7eb', '#f7f8f9'], rough: 0.04, gloss: 0.3 },
} as const satisfies Partial<Record<CargoId, { colours: readonly [string, string, string]; rough: number; gloss: number }>>;
type Bulk = keyof typeof bulk;
export const isBulk = (cargo?: CargoId): cargo is Bulk => cargo !== undefined && cargo in bulk;

/** A heap in a tipper. */
export function addHeap(b: Kit, { from, to, half, y, high }: { from: number; to: number; half: number; y: number; high: number }, kind: Bulk): void {
  const [across, along] = b.isSmall ? [2, 4] : [6, 18];
  const { colours, rough: most, gloss } = bulk[kind];
  const at = (i: number, k: number): Vec => {
    const [u, v] = [i / along, k / across];
    const hill = Math.sin(v * Math.PI) ** 0.8 * (0.55 + 0.45 * Math.abs(Math.sin(u * Math.PI * 3 + 0.4))) * Math.sin(Math.min(1, Math.min(u, 1 - u) * 7) * (Math.PI / 2));
    const rough = b.isSmall ? 0 : (chance(i * 31 + k * 7) - 0.5) * most;
    return [from + (to - from) * u, y + high * hill + rough, half - 2 * half * v];
  };
  const quads: [Vec, Vec, Vec, Vec][][] = [[], [], []];
  for (let i = 0; i < along; i++) for (let k = 0; k < across; k++) quads[Math.floor(chance(i * 13 + k * 5) * 3)]!.push([at(i, k), at(i + 1, k), at(i + 1, k + 1), at(i, k + 1)]);
  quads.forEach((some, i) => b.faces(some, colours[i]!, { gloss, dirt: 0 }));
}

/** Three coils of steel on wooden wedges. */
export function addSteel(b: Kit, floor: number): void {
  for (const x of [0.2, -2.7, -5.6]) {
    if (b.isSmall) b.rod(0.68, 1.2, [x, floor + 0.7, 0], 'z', '#aeb9c4', { gloss: 0.75, metal: 0.7 });
    else b.place([x, floor + 0.7, 0], {}, () => {
      b.turned([[0.24, -0.6], [0.66, -0.6], [0.68, -0.57], [0.68, 0.57], [0.66, 0.6], [0.24, 0.6]], [0, 0, 0], '#aeb9c4', { gloss: 0.75, metal: 0.7, dirt: 0.3, rust: 0.2 }, 22);
      b.turned([[0.24, 0.6], [0.24, -0.6]], [0, 0, 0], '#39424b', steel, 14);
      b.fine(() => {
        for (const z of [-0.3, 0.3]) b.turned([[0.685, z - 0.05], [0.69, z - 0.05], [0.69, z + 0.05], [0.685, z + 0.05]], [0, 0, 0], '#e0a92e', { gloss: 0.4 }, 22);
        b.mirrored(() => b.turned([[0.5, 0.602], [0.47, 0.603]], [0, 0, 0], '#6f7a84', steel, 22));
      });
    });
    for (const side of [1, -1]) b.profile([[x + side * 0.24, floor], [x + side * 0.72, floor], [x + side * 0.62, floor + 0.26]].slice(0, 3) as Point[], 1.3, '#a67d4e', wood);
  }
}

const bark = ['#6b4a30', '#7a5638', '#5f4129'];

/** Two stacks of logs. */
export function addTimber(b: Kit, floor: number): void {
  const r = 0.235;
  for (const [middle, long] of [[-0.55, 4.3], [-5.0, 4.3]] as const) {
    let i = middle > -2 ? 1 : 40;
    [4, 5, 4, 3].forEach((count, row) => {
      for (let k = 0; k < count; k++, i++) {
        const z = (k - (count - 1) / 2) * r * 2.02;
        const [size, x] = [r * (0.88 + chance(i) * 0.14), middle + (chance(i + 99) - 0.5) * 0.24];
        if (Math.abs(z) > 0.96) continue;
        const y = floor + r + row * r * 1.72;
        if (b.isSmall) b.box([long, size * 1.7, size * 1.7], [x, y - size * 0.85, z], bark[i % 3]!, wood);
        else b.rod(size, long, [x, y, z], 'x', bark[i % 3]!, wood, 8);
        b.fine(() => {
          for (const turn of [90, -90]) b.place([x + (turn > 0 ? 1 : -1) * (long / 2 + 0.006), y, z], { y: turn }, () => b.turned([[size * 0.86, 0], [0, 0]], [0, 0, 0], '#d9b27c', wood, 8));
        });
      }
    });
    b.fine(() => {
      for (const x of [middle - 1.2, middle + 1.2]) {
        const top = floor + r * 6.35;
        b.pipe([[x, floor, 1.17], [x, floor + 1.1, 1.12], [x, top, 0.5], [x, top, -0.5], [x, floor + 1.1, -1.12], [x, floor, -1.17]], 0.018, '#e0a92e', wood, 4);
      }
    });
  }
}

export function addPipes(b: Kit, floor: number): void {
  const r = 0.27;
  [4, 3, 4].forEach((count, row) => {
    for (let k = 0; k < count; k++) {
      const [y, z] = [floor + r + 0.05 + row * r * 1.76, (k - (count - 1) / 2) * r * 2.04];
      const long = 8.4;
      if (b.isSmall) {
        b.rod(r, long, [-2.85, y, z], 'x', '#4f86b5', { gloss: 0.5 }, 6);
        continue;
      }
      b.place([-2.85 - long / 2, y, z], { y: 90 }, () => {
        b.turned([[r, 0], [r, long]], [0, 0, 0], '#4f86b5', { gloss: 0.5, dirt: 0.5 }, 12);
        b.turned([[r - 0.035, long], [r - 0.035, long - 0.5]], [0, 0, 0], '#1c242c', { gloss: 0.1 }, 12);
        b.turned([[r, long], [r - 0.035, long]], [0, 0, 0], '#a9cbe6', { gloss: 0.5 }, 12);
        b.turned([[r - 0.035, 0.5], [r - 0.035, 0]], [0, 0, 0], '#1c242c', { gloss: 0.1 }, 12);
        b.turned([[r - 0.035, 0], [r, 0]], [0, 0, 0], '#a9cbe6', { gloss: 0.5 }, 12);
        b.turned([[r - 0.04, long - 0.45], [0, long - 0.45]], [0, 0, 0], '#10161c', { gloss: 0 }, 12);
        b.turned([[0, 0.45], [r - 0.04, 0.45]], [0, 0, 0], '#10161c', { gloss: 0 }, 12);
      });
    }
  });
  for (const x of [0.6, -2.8, -6.2]) b.box([0.12, 0.06, 2.2], [x, floor, 0], '#a67d4e', wood);
}

/** A steel container with waves in its walls. */
export function addContainer(b: Kit, { nose, tail, floor, roof, half }: { nose: number; tail: number; floor: number; roof: number; half: number }): void {
  const [paint, look] = b.paint(0, { gloss: 0.45, rust: 1 });
  const [frame, frameLook] = b.paint(0.16, { gloss: 0.45, rust: 1 });
  const long = nose - tail;
  const middle = (nose + tail) / 2;
  const waves = b.isSmall ? 3 : 34;
  const step = (long - 0.2) / waves;
  const z = (i: number) => half - (b.isSmall ? 0 : [0, 0, 0.04, 0.04][i % 4]!);
  const at = (i: number) => tail + 0.1 + (i / 2) * step;
  b.mirrored(() => {
    b.faces(Array.from({ length: waves * 2 }, (_, i) => {
      const [x0, x1] = [at(i), at(i + 1)];
      return [[x0, floor + 0.1, z(i)], [x1, floor + 0.1, z(i + 1)], [x1, roof - 0.1, z(i + 1)], [x0, roof - 0.1, z(i)]] as [Vec, Vec, Vec, Vec];
    }), paint, look);
    b.box([long, 0.13, 0.12], [middle, floor, half - 0.045], frame, frameLook).box([long, 0.12, 0.12], [middle, roof - 0.12, half - 0.045], frame, frameLook);
    for (const x of [nose - 0.07, tail + 0.07]) {
      b.box([0.14, roof - floor, 0.14], [x, floor, half - 0.05], frame, frameLook);
      b.fine(() => { for (const y of [floor - 0.005, roof - 0.115]) b.box([0.17, 0.12, 0.17], [x, y, half - 0.055], '#9aa5ae', steel); });
    }
  });
  b.box([long - 0.1, 0.04, half * 2 - 0.1], [middle, roof - 0.06, 0], frame, frameLook);
  b.box([0.06, roof - floor - 0.1, half * 2 - 0.1], [nose - 0.06, floor + 0.05, 0], paint, look);
  b.mirrored(() => {
    b.box([0.05, roof - floor - 0.22, half - 0.12], [tail + 0.03, floor + 0.11, half / 2 - 0.05], paint, look);
    b.fine(() => {
      for (const at of [0.3, 0.86]) {
        b.rod(0.022, roof - floor - 0.12, [tail - 0.02, (roof + floor) / 2, at], 'y', '#aab4bd', steel, 6);
        b.box([0.03, 0.035, 0.24], [tail - 0.035, floor + 0.85, at - 0.08], '#aab4bd', steel);
      }
    });
  });
}

/** A yellow digger with tracks. It looks backwards and has its arm folded. */
export function addDigger(b: Kit, at: Vec): void {
  const yellow: [string, Look] = ['#f0b323', { gloss: 0.55, rust: 0.6 }];
  b.place(at, { y: 180 }, () => {
    b.mirrored(() => {
      const track: Point[] = [...arc([1.0, 0.27], 0.27, 90, -90, 4), ...arc([-1.0, 0.27], 0.27, 270, 90, 4)];
      b.profile(track, 0.38, '#23282d', { gloss: 0.15 }, 0.02, 0.8);
      b.fine(() => {
        for (const x of [-1.0, -0.5, 0, 0.5, 1.0]) b.rod(0.15, 0.03, [x, 0.27, 1.0], 'z', '#59636c', steel, 10);
        for (let x = -1.0; x <= 1.01; x += 0.25) for (const y of [-0.006, 0.525]) b.box([0.07, 0.035, 0.42], [x, y, 0.8], '#14181c', { gloss: 0.1 });
      });
    });
    b.box([1.3, 0.2, 1.3], [0, 0.3, 0], iron, steel).rod(0.45, 0.16, [0, 0.58, 0], 'y', '#30373e', steel, 14);
    b.place([0, 0.66, 0], {}, () => {
      b.block([1.75, 0.2, 1.75], [-0.15, 0, 0], ...yellow, 0.06);
      b.block([0.95, 0.72, 1.7], [-0.6, 0.18, 0], ...yellow, 0.1);
      b.block([0.16, 0.62, 1.6], [-1.08, 0.16, 0], '#30373e', plastic, 0.05);
      b.fine(() => { for (let i = 0; i < 4; i++) b.box([0.42, 0.035, 0.01], [-0.6, 0.36 + i * 0.09, 0.855], '#30373e', plastic); });
      // Cab
      b.profile([[-0.08, 0.18], [0.82, 0.18], [0.82, 0.75], [0.62, 1.42], [-0.08, 1.42]], 0.78, ...yellow, 0.04, 0.44);
      b.profile([[0.02, 0.72], [0.76, 0.72], [0.6, 1.32], [0.02, 1.32]], 0.8, '#1b2a39', { gloss: 1, metal: 0.1 }, 0, 0.44);
      b.facing([[0.12, 0.55], [0.76, 0.55], [0.76, 1.0], [0.12, 1.0]], 0.02, [0.832, 0.22, 0], '#1b2a39', { gloss: 1, metal: 0.1 }, 0, 0);
      // Arm
      b.profile([[0.55, 0.2], [0.75, 0.2], [1.35, 1.35], [2.05, 1.62], [2.02, 1.82], [1.22, 1.6]], 0.22, ...yellow, 0.03, -0.3);
      b.profile([[1.92, 1.86], [2.16, 1.8], [2.02, 0.42], [1.86, 0.4]], 0.18, ...yellow, 0.025, -0.3);
      b.pipe([[0.75, 0.42, -0.3], [1.38, 1.22, -0.3]], 0.05, bright, chrome, 8);
      b.pipe([[1.38, 1.76, -0.3], [2.0, 1.95, -0.3]], 0.045, bright, chrome, 8);
      b.profile([[1.86, 0.5], [2.1, 0.46], [1.98, 0.08], [1.5, -0.1], [1.32, 0.12], [1.42, 0.42]], 0.66, '#4a535c', steel, 0.03, -0.3);
    });
  });
}

/** A big boiler on two saddles. */
export function addBoiler(b: Kit, [x, y, z]: Vec): void {
  const long = 2.7;
  const r = 0.92;
  b.place([x - long / 2, y + r + 0.18, z], { y: 90 }, () => {
    b.turned([[0, -0.1], [0.5, -0.05], [r - 0.1, 0.12], [r, 0.3], [r, long - 0.3], [r - 0.1, long - 0.12], [0.5, long + 0.05], [0, long + 0.1]], [0, 0, 0], '#3f7f74', { gloss: 0.45, rust: 0.6 }, 20);
    b.fine(() => {
      for (const at of [0.42, long / 2, long - 0.42]) b.turned([[r, at - 0.05], [r + 0.02, at - 0.045], [r + 0.02, at + 0.045], [r, at + 0.05]], [0, 0, 0], '#c9a24a', { gloss: 0.7, metal: 0.6 }, 20);
      b.turned([[0.3, long + 0.05], [0.3, long + 0.14], [0.2, long + 0.18], [0, long + 0.18]], [0, 0, 0], '#c9a24a', { gloss: 0.7, metal: 0.6 }, 14);
    });
  });
  const saddle: Point[] = [[-0.85, 0], [0.85, 0], [0.8, 0.5], ...arc([0, r + 0.18], r, -32, -148, 6), [-0.8, 0.5]];
  for (const at of [-0.8, 0.8]) b.facing(saddle, 0.22, [x + at + 0.11, y, z], '#a67d4e', wood);
  b.rod(0.16, 0.34, [x + 0.5, y + r * 2 + 0.3, z], 'y', '#c9a24a', { gloss: 0.7, metal: 0.6 }, 12);
  b.fine(() => b.mirrored(() => { for (const at of [-0.95, 0.95]) b.pipe([[x + at, y, 1.05], [x + at, y + r + 0.2, 0.94], [x + at, y + r * 2 + 0.2, 0.3], [x + at, y + r * 2 + 0.215, 0]], 0.018, '#e0a92e', wood, 4); }));
}

