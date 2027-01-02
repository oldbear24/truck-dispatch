import type { Kit, Point, Vec } from '../models/kit';
import { bright, chrome, dark, iron, plastic, steel, white } from '../models/looks';
import { addContainer } from './container';
import { type CarrierLook, carrierParts, inkAt } from './look';
import { addHull, type Hull } from './riverMore';
import { darkWindow } from './window';

// Two more ships for the open sea: a small old coaster with a round house and two masts, and a large new one that has its bridge at the front, so that
// its containers lie in calm air behind it. Both look along X, and the water is at 0.

const parts = carrierParts.boat;
const clear = '#00000000';
const cream = '#f3efe4';
const yellow = '#f2b632';

/** Each row of containers, from the front to the back: the middle along the ship, how many beside each other, and how many on each other. */
interface Row { x: number; beside: number; high: number }
const coasterRows: readonly Row[] = [22.6, 8.7, -5.2].map((x) => ({ x, beside: 5, high: 3 }));
const feederRows: readonly Row[] = [30, 16.1, 2.2, -11.7, -25.6, -39.5].map((x, i) => ({ x, beside: 10, high: i < 3 ? 3 : 2 }));
const roomOf = (rows: readonly Row[]) => rows.reduce((sum, r) => sum + r.beside * r.high, 0);
export const coasterRoom = roomOf(coasterRows);
export const feederRoom = roomOf(feederRows);

/** The lower layers first, and each from the front to the back. */
function addLoads(b: Kit, loads: readonly string[], rows: readonly Row[], floor: number): void {
  const places: Vec[] = [0, 1, 2].flatMap((layer) => rows.filter((r) => r.high > layer).flatMap(({ x, beside }) => Array.from({ length: beside }, (_, i): Vec => [x, floor + 0.12 + layer * 2.62, (i - (beside - 1) / 2) * 2.55])));
  loads.slice(0, places.length).forEach((colour, i) => addContainer(b, places[i]!, colour));
}

/** The name of the company on both sides, and how deep it lies in the water. */
function addSides(b: Kit, look: CarrierLook, [x, y]: Point, half: number, wide: number, marks: number): void {
  const high = wide * 0.13;
  b.mirrored(() => {
    b.picture({ kind: 'text', text: look.company, style: 'bare', colours: [clear, inkAt(look, x, y, wide, high)] }, [wide, high], [x, y, half + 0.03], [1, 0, 0], [0, 1, 0]);
    b.fine(() => { for (let i = 0; i < 7; i++) b.box([0.45, 0.09, 0.03], [marks, 0.6 + i * 0.45, half + 0.02], '#f2f4f5', plastic); });
  });
}
/** The name on one piece of the side, which leans and turns there: its middle and its two directions follow from the corners of that piece. */
function addName(b: Kit, look: CarrierLook, { edge, below, sheer }: Hull, piece: number, [wide, high]: Point, up = 0.6): void {
  const [[ax, az], [bx, bz], [cx, cz], [dx, dz]] = [edge[piece - 1]!, edge[piece]!, below[piece - 1]!, below[piece]!];
  const mid = (p: Vec, q: Vec, t = 0.5) => p.map((v, k) => v + (q[k]! - v) * t) as Vec;
  const minus = (p: Vec, q: Vec) => p.map((v, k) => v - q[k]!) as Vec;
  const cross = ([a, d, e]: Vec, [f, g, h]: Vec): Vec => [d * h - e * g, e * f - a * h, a * g - d * f];
  const one = (v: Vec) => v.map((n) => n / Math.hypot(...v)) as Vec;
  const [back, front]: [Vec, Vec] = [mid([cx, 0.25, cz], [ax, sheer(ax), az], up), mid([dx, 0.25, dz], [bx, sheer(bx), bz], up)];
  const out = one(cross(minus(front, back), minus(mid([ax, sheer(ax), az], [bx, sheer(bx), bz]), mid([cx, 0.25, cz], [dx, 0.25, dz]))));
  const right = one(cross([0, 1, 0], out));
  const at = mid(back, front).map((v, k) => v + out[k]! * 0.12) as Vec;
  const up2 = cross(out, right);
  // Who has bought a sign has a white board there, with a dark frame
  if (look.extras?.includes('sign-bow')) b.mirrored(() => {
    const corner = (x: number, y: number, far: number): Vec => at.map((v, k) => v + right[k]! * x + up2[k]! * y + out[k]! * far) as Vec;
    const board = (x: number, y: number, far: number, colour: string) => b.faces([[corner(-x, -y, far), corner(x, -y, far), corner(x, y, far), corner(-x, y, far)]], colour, { gloss: 0.5 });
    board(wide * 0.56, high * 0.62, 0.02, '#22313d'); board(wide * 0.545, high * 0.56, 0.05, '#f3efe4');
    b.picture({ kind: 'text', text: look.name, style: 'bare', colours: [clear, '#22313d'] }, [wide, high], corner(0, 0, 0.09), right, up2);
  });
  else b.mirrored(() => b.picture({ kind: 'text', text: look.name, style: 'bare', colours: [clear, inkAt(look, at[0], at[1], wide, high)] }, [wide, high], at, right, up2));
}
function addScrew(b: Kit, x: number, r: number, keel: number): void {
  b.part(parts.rudder, () => b.block([r * 1.3, -keel + 1, 0.28], [x - r * 1.1, keel, 0], '#8a3b2c', steel, 0.06));
  b.part(parts.screw, () => { for (let i = 0; i < 4; i++) b.place([x, keel + r + 0.35, 0], { x: i * 90 }, () => b.block([0.15, r * 0.95, r * 0.4], [0, 0.1, 0], '#c9913a', chrome, 0.05, { y: 30 })); });
}
const sideLights = (b: Kit, [x, y, z]: Vec, r: number) => {
  b.ball([r, r, r * 0.66], [x, y, z], '#27c36a', { gloss: 1, glow: '#2bff88', glowPower: 0.9 });
  b.ball([r, r, r * 0.66], [x, y, -z], '#d8352a', { gloss: 1, glow: '#ff3a28', glowPower: 0.9 });
};
const topLight = (b: Kit, at: Vec, r = 0.36) => b.ball([r, r, r], at, '#ffffff', { gloss: 1, glow: '#fff3d6', glowPower: 0.9 });
const bollards = (b: Kit, at: readonly Point[], sheer: (x: number) => number) => b.fine(() => { for (const [x, z] of at) b.mirrored(() => { for (const dx of [0, 0.9]) b.rod(0.2, 0.7, [x + dx, sheer(x) + 0.35, z], 'y', iron, steel, 10); }); });
function winch(b: Kit, [x, y, z]: Vec, r: number): void {
  b.rod(r, r * 2, [x, y + r * 1.15, z], 'z', '#59636c', steel, 14);
  for (const dz of [-1.1, 1.1]) b.rod(r * 1.35, 0.12, [x, y + r * 1.15, z + dz * r], 'z', iron, steel, 16);
}
/** A round window with a ring of brass. */
const porthole = (b: Kit, [x, y, z]: Vec, r = 0.24) => { b.rod(r + 0.07, 0.07, [x, y, z], 'z', '#b98d45', chrome, 14); b.rod(r, 0.09, [x, y, z + 0.005], 'z', '#17242f', { gloss: 0.9 }, 14); };

// The coaster: 78 m long and 14 m wide
const small = { half: 7, deck: 3.9, keel: -2.5 };
export const coasterSheer = (x: number) => small.deck + (x > 15 ? ((x - 15) / 25) ** 2 * 3.5 : x < -22 ? ((-22 - x) / 16) ** 2 * 1.3 : 0);
const coaster: Hull = {
  ...small, sheer: coasterSheer, wall: [-12, 20],
  edge: [[-38.4, 2.4], [-37.9, 4.2], [-36.4, 5.5], [-33.6, 6.4], [-29, 7], [26, 7], [31, 6.75], [35, 5.35], [38, 3.5], [40.2, 1.5], [41.2, 0.15]],
  below: [[-34.6, 1], [-34.2, 2.2], [-33, 3.8], [-30.6, 5.4], [-27, 7], [22, 7], [27, 6.2], [31.4, 4.6], [34.6, 2.8], [37, 1], [37.9, 0.05]],
};
export function addCoaster(b: Kit, look: CarrierLook): void {
  const { deck, keel, half } = small;
  const at = coasterSheer;
  b.anchor(parts.engine, [-31.6, deck + 11, 1.6]).anchor(parts.gearbox, [-29, 1.2, half]).anchor(parts.screw, [-34.6, 0, 1.2]).anchor(parts.rudder, [-36.4, 0.3, 1]).anchor(parts.pumps, [34.6, at(34.6) + 0.9, 3]).anchor(parts.hull, [4, 1.9, half]);
  b.part(parts.hull, () => addHull(b, look, coaster, '#8a6a4a'));
  addSides(b, look, [3, 2.05], half, 24, 21);
  // The hold with its high edge. Its covers are green, as they were sixty years ago.
  const hatch = 1.2;
  b.block([42.6, hatch, 12.9], [8.7, deck, 0], '#4d6a55', steel, 0.08);
  b.fine(() => { for (let x = -11; x <= 29; x += 2.9) b.mirrored(() => b.box([0.16, hatch - 0.15, 0.16], [x, deck, 6.49], '#3e5746', steel)); });
  for (const x of [1.75, 15.65]) b.box([0.4, 0.1, 13], [x, deck + hatch, 0], '#3e5746', steel);
  addLoads(b, look.loads ?? [], coasterRows, deck + hatch);
  addMast(b, 31.4, at(31.4), 15.4);
  addMast(b, -14.1, deck, 15.8);
  addOldHouse(b, look);
  // The bow: a raised deck with the winch for the anchors, a bell, and the name
  b.bar([32.9, at(32.9) + 0.4, -5.7], [32.9, at(32.9) + 0.4, 5.7], 0.14, ...b.paint(0.1), 0.8);
  winch(b, [35.3, at(35.3), 0], 0.62);
  b.fine(() => { b.pipe([[38.4, at(38.4), 0], [38.4, at(38.4) + 1.7, 0]], 0.07, bright, chrome, 8); b.turned([[0.02, 0.34], [0.15, 0.3], [0.2, 0.1], [0.3, 0]], [38.4, at(38.4) + 1.3, 0.34], '#c9a24a', chrome, 14); });
  bollards(b, [[33.6, 5], [36.8, 3.3], [-34, 5], [-20, 6.5]], at);
  b.mirrored(() => {
    b.pipe([[37.2, 4.9, 3.06], [36.6, 3.4, 2.74]], 0.13, '#2b3238', steel, 8); b.bar([35.9, 3.1, 3.25], [37.2, 3.1, 2.25], 0.24, '#2b3238', steel);
  });
  addName(b, look, coaster, 7, [4.6, 1.15]);
  b.part(parts.pumps, () => b.fine(() => { b.block([0.9, 0.8, 0.8], [34.6, at(34.6), 2.7], '#3d78b8', steel, 0.06); b.pipe([[34.6, at(34.6) + 0.6, 3], [34.6, at(34.6) + 0.6, 5.4]], 0.1, '#7d8890', steel, 8); }));
  addScrew(b, -34.9, 1.35, keel);
}

/** A mast with two booms that stand upright while the ship is at sea, and with its ropes down to both sides. */
function addMast(b: Kit, x: number, foot: number, high: number): void {
  b.rod(0.42, high, [x, foot + high / 2, 0], 'y', yellow, { gloss: 0.5 }, 16, 0.24);
  b.bar([x, foot + high * 0.78, -2.3], [x, foot + high * 0.78, 2.3], 0.24, yellow, { gloss: 0.5 });
  b.block([1.3, 1.5, 3.6], [x, foot, 0], '#dfe3e2', steel, 0.1);
  for (const z of [-1.95, 1.95]) {
    b.rod(0.17, high * 0.72, [x + 0.1, foot + 1.5 + high * 0.36, z], 'y', yellow, { gloss: 0.5 }, 10, 0.12);
    b.fine(() => { b.pipe([[x + 0.1, foot + 1.5 + high * 0.72, z], [x, foot + high - 0.3, 0]], 0.03, dark, steel, 5); b.block([0.26, 0.5, 0.2], [x + 0.36, foot + 2.2, z], '#d8352a', { gloss: 0.5 }, 0.06); });
  }
  b.fine(() => b.mirrored(() => { for (const dx of [-0.8, 0.8]) b.pipe([[x, foot + high - 0.6, 0.1], [x + dx, foot + 0.3, 5.1]], 0.035, dark, steel, 5); }));
  topLight(b, [x, foot + high + 0.25, 0], 0.3);
}

function addOldHouse(b: Kit, look: CarrierLook): void {
  const { deck } = small;
  const wood = '#8f5a34';
  const floor = 2.55;
  // Two floors with a round front, and the wheelhouse of wood on top
  const round = (long: number, wide: number, y: number, high: number, x: number, colour: string, cut = 0.1) => {
    b.block([long, high, wide], [x, y, 0], colour, { gloss: 0.35 }, cut);
    b.place([x + long / 2, y + high / 2, 0], {}, () => b.scaled([0.34, 1, 1], () => b.rod(wide / 2, high, [0, 0, 0], 'y', colour, { gloss: 0.35 }, 28)));
  };
  round(13, 11.4, deck, floor, -25.2, cream);
  round(13.8, 12.6, deck + floor - 0.08, 0.18, -25.2, '#a87c50');
  round(9.4, 9, deck + floor + 0.1, floor, -25.6, cream);
  round(10.4, 10.4, deck + 2 * floor + 0.02, 0.18, -25.6, '#a87c50');
  const y = deck + 2 * floor + 0.2;
  round(5, 6.4, y, 1.15, -24.4, wood, 0.06);
  round(4.8, 6.1, y + 1.15, 1.15, -24.4, '#2a343c', 0.04);
  round(5.5, 7.1, y + 2.3, 0.2, -24.4, look.second, 0.06);
  // Glass around the front of the wheelhouse, between posts of wood
  const nose = (z: number, half: number, at: number) => at + 0.34 * Math.sqrt(Math.max(0, half * half - z * z));
  for (let k = -3; k < 3; k++) { const [z0, z1] = [k * 0.98 + 0.06, (k + 1) * 0.98 - 0.06]; const [x0, x1] = [nose(z0, 3.05, -22) + 0.03, nose(z1, 3.05, -22) + 0.03]; darkWindow(b, [[x1, y + 1.22, z1], [x0, y + 1.22, z0], [x0, y + 2.22, z0], [x1, y + 2.22, z1]]); }
  for (let k = -3; k <= 3; k++) { const z = k * 0.98; b.box([0.1, 1.15, 0.12], [nose(z, 3.05, -22) + 0.04, y + 1.15, z], wood); }
  b.mirrored(() => {
    for (const x of [-25.9, -24.3, -22.8]) darkWindow(b, [[x - 0.6, y + 1.22, 3.07], [x + 0.6, y + 1.22, 3.07], [x + 0.6, y + 2.22, 3.07], [x - 0.6, y + 2.22, 3.07]]);
    for (const x of [-30.4, -28.2, -26, -23.8, -21.6, -19.6]) porthole(b, [x, deck + 1.45, 5.73]);
    for (const x of [-29, -27, -25, -23]) porthole(b, [x, deck + floor + 1.5, 4.53]);
    // The wings of the bridge, open, with a wall of wood
    b.block([2.2, 0.16, 3.4], [-23.4, y - 0.18, 4.9], '#a87c50', { gloss: 0.3 }, 0.04);
    b.bar([-24.5, y, 6.5], [-22.3, y, 6.5], 0.08, wood, { gloss: 0.5 }, 1.05);
    b.bar([-22.3, y, 3.3], [-22.3, y, 6.5], 0.08, wood, { gloss: 0.5 }, 1.05);
    b.fine(() => {
      b.pipe([[-31.6, deck + floor + 1, 6.2], [-18.6, deck + floor + 1, 6.2]], 0.03, bright, chrome, 5);
      for (let x = -31.6; x <= -18.6; x += 2.6) b.rod(0.025, 1, [x, deck + floor + 0.5, 6.2], 'y', bright, chrome, 6);
      b.place([-27.6, deck + floor + 0.75, 6.3], {}, () => b.turned([[0.28, -0.07], [0.44, -0.09], [0.5, 0], [0.44, 0.09], [0.28, 0.07]], [0, 0, 0], '#e2552f', plastic, 18));
    });
    // A lifeboat hangs on each side
    b.ball([5, 1.5, 1.7], [-29.2, deck + 2 * floor + 1.1, 4.9], '#f4f1e6', { gloss: 0.5 });
    b.block([4.2, 0.5, 1.5], [-29.2, deck + 2 * floor + 1, 4.9], '#e5702f', { gloss: 0.4 }, 0.12);
    for (const x of [-31, -27.4]) b.pipe([[x, deck + 2 * floor + 0.1, 4.3], [x, deck + 2 * floor + 2.3, 4.4], [x, deck + 2 * floor + 2.6, 5]], 0.09, '#f2f4f5', steel, 6);
  });
  // The tall funnel leans back a little, with a band in the second colour
  b.part(parts.engine, () => b.place([-31, deck + floor + 0.1, 0], { z: 5 }, () => {
    b.rod(1.35, 7.4, [0, 3.7, 0], 'y', look.main, { gloss: 0.6 }, 26);
    b.rod(1.38, 1.5, [0, 5.3, 0], 'y', look.second, { gloss: 0.6 }, 26);
    b.rod(1.37, 0.9, [0, 7, 0], 'y', dark, steel, 26);
    b.fine(() => b.pipe([[1.5, 1, 0], [1.5, 7.6, 0]], 0.08, bright, chrome, 8));
  }));
  b.hidden(() => { b.part(parts.engine, () => b.block([6, 2.8, 3], [-28, 0, 0], '#4b8a5a', steel, 0.12)); b.part(parts.gearbox, () => { b.block([1.6, 1.3, 1.5], [-32, -0.9, 0], '#3f6fae', steel, 0.08); b.rod(0.16, 2.4, [-33.4, -1.2, 0], 'x', bright, chrome, 10); }); });
  // A mast with a radar, and washing on a line behind the house, because somebody lives here
  const roof = y + 2.5;
  b.pipe([[-25.6, roof, 0], [-25.6, roof + 4.4, 0]], 0.14, '#f2f4f5', steel, 10);
  b.box([0.22, 0.22, 2.4], [-25.4, roof + 2.2, 0], '#f2f4f5', plastic);
  topLight(b, [-25.6, roof + 4.6, 0], 0.3);
  sideLights(b, [-22.3, y + 0.5, 6.56], 0.36);
  b.lamp([-19.8, y + 1.8, 2], 1.2, '#fff1cf');
  b.fine(() => {
    b.pipe([[-32.4, deck + 5.5, -3.4], [-36.6, deck + 5.2, -2.4]], 0.02, bright, chrome, 4);
    for (const z of [[-32.4, -3.4], [-36.6, -2.4]] as const) b.rod(0.05, 5.4, [z[0], deck + 2.8, z[1]], 'y', '#f2f4f5', steel, 6);
    [['#c9402f', 0.9], ['#f4f1e6', 1.1], ['#3f7fb8', 0.8], ['#e0b13a', 1]].forEach(([colour, h], i) => { const t = 0.18 + i * 0.2; b.box([0.62, h as number, 0.03], [-32.4 - 4.2 * t, deck + 5.38 - 0.3 * t - (h as number), -3.4 + t], colour as string, { kind: 'cloth' }); });
  });
}

// The large one: 150 m long and 27 m wide
const large = { half: 13.7, deck: 7.6, keel: -4.2 };
export const feederSheer = (x: number) => large.deck + (x > 42 ? Math.min(1, (x - 42) / 10) ** 2 * 1.2 : 0);
const feeder: Hull = {
  ...large, sheer: feederSheer, wall: [-66, 40],
  edge: [[-75.6, 11.6], [-75, 12.7], [-72.6, 13.4], [-66, 13.7], [40, 13.7], [48, 13], [55, 11.4], [61.5, 8.9], [67, 5.8], [71, 2.9], [73.2, 0.3]],
  below: [[-72.6, 8.4], [-72, 10.6], [-69.6, 12.4], [-62, 13.7], [34, 13.7], [43, 12.2], [51, 9.5], [58.6, 6.2], [65.4, 3.1], [71, 1], [73.8, 0.1]],
};
export function addFeeder(b: Kit, look: CarrierLook): void {
  const { deck, keel, half } = large;
  const at = feederSheer;
  b.anchor(parts.engine, [-62, deck + 12, 3.4]).anchor(parts.gearbox, [-58, 2.2, half]).anchor(parts.screw, [-71, 0, 3]).anchor(parts.rudder, [-74, 0.5, 2.4]).anchor(parts.pumps, [-52, deck + 1.4, 9]).anchor(parts.hull, [-5, 3.9, half]);
  b.part(parts.hull, () => addHull(b, look, feeder, '#5b4a44'));
  addSides(b, look, [-8, 4], half, 48, 32);
  const hatch = 1.6;
  b.block([84, hatch, 26], [-4.75, deck, 0], '#4f5b69', steel, 0.08);
  b.fine(() => { for (let x = -45; x <= 36; x += 4.5) b.mirrored(() => b.box([0.2, hatch - 0.15, 0.2], [x, deck, 13.04], '#414c59', steel)); });
  // Guides between the rows hold the containers in every storm
  for (const x of [37.05, 23.05, 9.15, -4.75, -18.65, -32.55, -46.5]) {
    const high = x < -12 ? 4.4 : 7;
    for (let k = -2; k <= 2; k++) b.box([0.3, high, 0.34], [x, deck + hatch, k * 5.1], '#8d99a5', steel);
    b.mirrored(() => b.box([0.3, high, 0.34], [x, deck + hatch, 12.75], '#8d99a5', steel));
    for (let y = 2.5; y <= high; y += 2.25) b.box([0.16, 0.14, 25.5], [x, deck + hatch + y - 0.1, 0], '#8d99a5', steel);
  }
  addLoads(b, look.loads ?? [], feederRows, deck + hatch);
  addFrontHouse(b, look);
  addShell(b);
  addName(b, look, feeder, 7, [9, 2.25], 0.66);
  // Behind: the engine house with two funnels side by side
  b.part(parts.engine, () => {
    b.block([13, 5.4, 17], [-57, deck, 0], cream, { gloss: 0.4 }, 0.16);
    for (const z of [-4.3, 4.3]) {
      b.block([5.4, 7.6, 3.4], [-58.4, deck + 5.3, z], look.main, { gloss: 0.6 }, 0.6);
      b.block([5.46, 1.3, 3.46], [-58.4, deck + 10, z], look.second, { gloss: 0.6 }, 0.5);
      for (const dx of [-1.1, 0.4]) b.rod(0.36, 1.5, [-58.6 + dx, deck + 13.4, z], 'y', dark, steel, 12);
    }
    b.hidden(() => b.block([11, 5, 5], [-58, 0, 0], '#4b8a5a', steel, 0.15));
  });
  b.fine(() => { for (let k = -2; k <= 2; k++) b.box([0.05, 1.8, 2.2], [-50.47, deck + 1.9, k * 3], '#9aa4ad', steel); });
  b.part(parts.gearbox, () => b.hidden(() => { b.block([2.6, 2.2, 2.4], [-65.5, -1.2, 0], '#3f6fae', steel, 0.1); b.rod(0.26, 4, [-68, -1.8, 0], 'x', bright, chrome, 10); }));
  b.part(parts.pumps, () => b.fine(() => { b.block([1.5, 1.2, 1.3], [-49.2, deck, 8.6], '#3d78b8', steel, 0.08); b.pipe([[-49.2, deck + 0.9, 9], [-49.2, deck + 0.9, 13.5]], 0.14, '#7d8890', steel, 8); }));
  winch(b, [-69, deck, 5], 0.8); winch(b, [-69, deck, -5], 0.8);
  bollards(b, [[-73, 10], [-66, 12.6], [-10, 13.35], [20, 13.35]], at);
  // The boat that falls into the water with everybody inside
  b.place([-71.6, deck + 4.4, 0], { z: 32 }, () => { b.ball([6.8, 2.1, 2.4], [0, 0.9, 0], '#ef6a2a', { gloss: 0.6 }); b.block([2.1, 0.9, 1.6], [-1.5, 1.6, 0], '#ef6a2a', { gloss: 0.6 }, 0.2); for (const z of [-0.85, 0.85]) b.bar([-3.5, -0.25, z], [3.7, -0.25, z], 0.22, iron, steel); });
  b.mirrored(() => b.bar([-69.4, deck, 1.2], [-69.4, deck + 5.4, 1.2], 0.26, iron, steel));
  b.pipe([[-64.6, deck + 5.2, 0], [-64.6, deck + 12.6, 0]], 0.18, '#f2f4f5', steel, 8);
  topLight(b, [-64.6, deck + 12.9, 0]);
  addScrew(b, -71.2, 2.3, keel);
}

function addFrontHouse(b: Kit, look: CarrierLook): void {
  const floor = 2.75;
  const [x, foot] = [45.6, large.deck];
  for (let i = 0; i < 5; i++) {
    const [long, wide, y] = [11.6, i === 0 ? 23.5 : 20, foot + i * floor];
    b.block([long, floor, wide], [x, y, 0], i % 2 ? '#eef0ec' : '#f6f5ee', { gloss: 0.45 }, 0.14);
    // One long band of glass on each floor, as in a new house
    b.mirrored(() => darkWindow(b, [[x - 4.9, y + 1, wide / 2 + 0.02], [x + 4.9, y + 1, wide / 2 + 0.02], [x + 4.9, y + 1.95, wide / 2 + 0.02], [x - 4.9, y + 1.95, wide / 2 + 0.02]], [0.06, 0.06, 0.06, 0.06]));
    if (i > 1) for (const z of [-7.2, -2.4, 2.4, 7.2]) darkWindow(b, [[x + long / 2 + 0.02, y + 1, z + 2.1], [x + long / 2 + 0.02, y + 1, z - 2.1], [x + long / 2 + 0.02, y + 1.95, z - 2.1], [x + long / 2 + 0.02, y + 1.95, z + 2.1]], [0.06, 0.06, 0.06, 0.06]);
  }
  // A wide stripe in the second colour goes up the side
  b.mirrored(() => b.faces([[[x - 5.8, foot + floor + 0.1, 10.03], [x - 4.3, foot + floor + 0.1, 10.03], [x - 1.2, foot + 5 * floor - 0.1, 10.03], [x - 5.8, foot + 5 * floor - 0.1, 10.03]]], look.second, { gloss: 0.6 }));
  const y = foot + 5 * floor;
  b.block([8.4, 1, 28.2], [x + 1, y, 0], cream, { gloss: 0.45 }, 0.12);
  b.block([8, 1.6, 27.8], [x + 1, y + 1, 0], '#232d35', { gloss: 0.5 }, 0.06);
  b.block([10.4, 0.3, 29], [x + 1.4, y + 2.6, 0], look.main, { gloss: 0.6 }, 0.1);
  const front = x + 5.03;
  for (let k = -6; k <= 6; k++) darkWindow(b, [[front, y + 1.08, k * 2.1 + 0.95], [front, y + 1.08, k * 2.1 - 0.95], [front, y + 2.54, k * 2.1 - 0.95], [front, y + 2.54, k * 2.1 + 0.95]]);
  b.mirrored(() => { for (const dx of [-2.7, 0, 2.7]) darkWindow(b, [[x + 1 + dx - 1.15, y + 1.08, 13.93], [x + 1 + dx + 1.15, y + 1.08, 13.93], [x + 1 + dx + 1.15, y + 2.54, 13.93], [x + 1 + dx - 1.15, y + 2.54, 13.93]]); });
  // Legs under the wings of the bridge
  b.mirrored(() => b.bar([x, foot + 3.4 * floor, 10], [x, y + 0.1, 13.6], 0.5, '#e4e7e3', { gloss: 0.4 }));
  const roof = y + 2.9;
  b.block([2.6, 5.2, 1.5], [x + 0.6, roof, 0], look.main, { gloss: 0.6 }, 0.3);
  for (const [h, wide] of [[2.4, 4.4], [4.3, 3.1]] as const) b.box([0.34, 0.32, wide], [x + 2.2, roof + h, 0], '#f2f4f5', plastic);
  topLight(b, [x + 0.6, roof + 5.6, 0], 0.42);
  b.fine(() => { for (const z of [-7.5, 7.5]) b.ball([1.8, 1.8, 1.8], [x - 0.6, roof + 1.1, z], '#f6f7f7', { gloss: 0.5 }); for (const z of [-11, -4.4, 4.4, 11]) b.pipe([[x + 2, roof, z], [x + 2, roof + 3.6, z]], 0.03, bright, chrome, 5); });
  sideLights(b, [x + 3.6, y + 0.5, 14.15], 0.5);
  b.lamp([front + 0.6, y + 2, 6], 1.8, '#fff1cf'); b.lamp([front + 0.6, y + 2, -6], 1.8, '#fff1cf');
}

/** The closed round bow: the sea runs over it and off again, and nobody has to go outside in front. */
function addShell(b: Kit): void {
  const edge = feeder.edge;
  const wideAt = (x: number) => { const i = Math.max(1, edge.findIndex(([at]) => at >= x)); const [[ax, az], [bx, bz]] = [edge[i - 1]!, edge[i]!]; return az + ((bz - az) * (x - ax)) / (bx - ax); };
  const [from, to, sides] = [51.5, 73.1, b.isSmall ? 6 : 12];
  const steps = b.isSmall ? 5 : 10;
  const at = (i: number, k: number): Vec => {
    const t = i / steps;
    const x = from + (to - from) * t;
    const a = (Math.PI * k) / sides;
    const high = 4.9 * Math.sqrt(Math.max(0, 1 - t ** 1.9));
    return [x, feederSheer(x) + high * Math.sin(a) ** 0.72, wideAt(x) * Math.cos(a)];
  };
  const faces: [Vec, Vec, Vec, Vec][] = [];
  for (let i = 0; i < steps; i++) for (let k = 0; k < sides; k++) faces.push([at(i, k), at(i + 1, k), at(i + 1, k + 1), at(i, k + 1)]);
  b.faces(faces, cream, { gloss: 0.5 });
  // Its flat back, towards the house
  b.faces(Array.from({ length: sides }, (_, k): [Vec, Vec, Vec, Vec] => { const m: Vec = [from, feederSheer(from), 0]; return [at(0, k), at(0, k + 1), m, m]; }), '#dfe1dc', { gloss: 0.4 });
  b.mirrored(() => {
    b.pipe([[66, 7, 5.9], [65.2, 5.2, 5.4]], 0.2, '#2b3238', steel, 8); b.bar([64.4, 4.8, 6.3], [66.2, 4.8, 4.8], 0.36, '#2b3238', steel);
  });
  b.pipe([[66, feederSheer(66) + 3, 0], [66, feederSheer(66) + 9, 0]], 0.18, bright, white, 8);
  topLight(b, [66, feederSheer(66) + 9.3, 0], 0.42);
}
