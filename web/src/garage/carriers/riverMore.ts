import type { Kit, Point, Vec } from '../models/kit';
import { bright, chrome, dark, iron, plastic, steel, white } from '../models/looks';
import { addContainer } from './container';
import { type CarrierLook, carrierParts, heldOn, inkAt } from './look';
import { darkWindow } from './window';

// Two more boats: an old one that fits through every lock, with a home that somebody has loved for a hundred years, and a large one of 110 m.

const parts = carrierParts.boat;
const clear = '#00000000';
const cream = '#f3efe4';

/** What both hulls are made of. `edge` is the deck from the stern over the side to the bow, and `below` the same at the water. */
export interface Hull { edge: readonly Point[]; below: readonly Point[]; deck: number; keel: number; half: number; sheer: (x: number) => number; wall: readonly [stern: number, bow: number] }
export function addHull(b: Kit, look: CarrierLook, { edge, below, deck, keel, half, sheer, wall }: Hull, wood: string): void {
  b.mirrored(() => {
    for (let i = 1; i < edge.length; i++) {
      const [[ax, az], [bx, bz], [cx, cz], [dx, dz]] = [edge[i - 1]!, edge[i]!, below[i - 1]!, below[i]!];
      b.faces([[[cx, 0.25, cz], [dx, 0.25, dz], [bx, sheer(bx), bz], [ax, sheer(ax), az]]], ...b.paint());
      b.faces([[[cx * 0.985, keel, cz * 0.92], [dx * 0.985, keel, dz * 0.92], [dx, 0.25, dz], [cx, 0.25, cz]]], '#8a3328', { gloss: 0.3, rust: 1 });
      b.faces([[[ax, sheer(ax) - 0.26, az + 0.02], [bx, sheer(bx) - 0.26, bz + 0.02], [bx, sheer(bx) - 0.05, bz + 0.02], [ax, sheer(ax) - 0.05, az + 0.02]]], look.second, { gloss: 0.6 });
      if (bx > wall[1] || ax < wall[0]) b.bar([ax, sheer(ax) + 0.26, az], [bx, sheer(bx) + 0.26, bz], 0.08, ...b.paint(0.1), 0.54);
    }
    b.faces(edge.slice(1).map(([bx, bz], i) => { const [ax, az] = edge[i]!; return [[ax, sheer(ax), az], [bx, sheer(bx), bz], [bx, sheer(bx), 0], [ax, sheer(ax), 0]] as [Vec, Vec, Vec, Vec]; }), wood, { gloss: 0.15 });
    b.fine(() => {
      const [from, to] = wall;
      for (let x = from + 1; x < to; x += 3) b.rod(0.022, 0.85, [x, deck + 0.42, half - 0.07], 'y', bright, chrome, 6);
      b.pipe([[from + 1, deck + 0.85, half - 0.07], [to - 1, deck + 0.85, half - 0.07]], 0.02, bright, chrome, 5);
      for (let x = from + 5; x < to; x += 13) b.place([x, deck - 0.75, half + 0.1], {}, () => b.turned([[0.22, -0.1], [0.38, -0.12], [0.44, 0], [0.38, 0.12], [0.22, 0.1]], [0, 0, 0], '#1b1f23', { gloss: 0.15 }, 18));
    });
  });
  // Both sides meet at the bow in a narrow edge, or one could look through between them
  const [[fx, fz], [gx, gz]] = [edge.at(-1)!, below.at(-1)!];
  const top = sheer(fx);
  b.faces([[[fx, top, fz], [gx, 0.25, gz], [gx, 0.25, -gz], [fx, top, -fz]], [[fx + 0.04, top + 0.53, fz + 0.04], [fx + 0.04, top - 0.02, fz + 0.04], [fx + 0.04, top - 0.02, -fz - 0.04], [fx + 0.04, top + 0.53, -fz - 0.04]]], ...b.paint());
  b.faces([[[gx, 0.25, gz], [gx * 0.985, keel, gz * 0.92], [gx * 0.985, keel, -gz * 0.92], [gx, 0.25, -gz]]], '#8a3328', { gloss: 0.3, rust: 1 });
  // The flat end behind, with the name and the home port
  const [[sx, sz], [wx, wz]] = [edge[0]!, below[0]!];
  b.faces([[[sx, sheer(sx), -sz], [wx, 0.25, -wz], [wx, 0.25, wz], [sx, sheer(sx), sz]]], ...b.paint());
  const name = look.home ? `${look.name}  ${look.home}` : look.name;
  b.picture({ kind: 'text', text: name, style: 'bare', colours: [clear, inkAt(look, sx + 0.5, deck * 0.8, 1, 0.3)] }, [sz * 1.5, sz * 0.24], [(sx + wx) / 2 - 0.14, deck * 0.66 + 0.1, 0], [0, 0, 1], [sx - wx, sheer(sx) - 0.25, 0].map((v, _, all) => v / Math.hypot(...all)) as Vec);
}
/** The name at the bow. With the sign for it, the sign is there. */
function bowName(b: Kit, look: CarrierLook, [x, y, z]: Vec, wide: number): void {
  if (!look.extras?.includes('sign-bow')) b.mirrored(() => b.picture({ kind: 'text', text: look.name, style: 'bare', colours: [clear, inkAt(look, x, y, wide, wide * 0.2)] }, [wide, wide * 0.21], [x, y, z], [0.985, 0.04, -0.17], [0, 1, 0]));
}
const windows = (b: Kit, xs: readonly number[], y: number, z: number, [wide, high]: Point, curtain?: string) => b.mirrored(() => { for (const x of xs) { darkWindow(b, [[x - wide / 2, y, z], [x + wide / 2, y, z], [x + wide / 2, y + high, z], [x - wide / 2, y + high, z]]); if (curtain) b.fine(() => { for (const s of [-1, 1]) b.box([wide * 0.17, high * 0.84, 0.02], [x + s * wide * 0.34, y + high * 0.08, z + 0.012], curtain, { gloss: 0.05 }); }); } });
const lampAt = (b: Kit, [x, y, z]: Vec, r: number, power: number) => { b.rod(r + 0.02, 0.18, [x - 0.06, y, z], 'x', '#dfe5e8', chrome, 14); b.rod(r, 0.03, [x + 0.04, y, z], 'x', '#fff8e6', white, 14); b.lamp([x + 0.2, y, z], power, '#fff1cf'); };
const sideLights = (b: Kit, [x, y, z]: Vec) => { b.ball([0.2, 0.2, 0.14], [x, y, z], '#27c36a', { gloss: 1, glow: '#2bff88', glowPower: 0.9 }); b.ball([0.2, 0.2, 0.14], [x, y, -z], '#d8352a', { gloss: 1, glow: '#ff3a28', glowPower: 0.9 }); };

/** The old one: 38.5 m long and 5 m wide. Its freight lies below wooden covers, so one sees only a little of it. */
export function addOldBarge(b: Kit, look: CarrierLook): void {
  const [half, deck] = [2.52, 1.35];
  const sheer = (x: number) => deck + (x > 13 ? ((x - 13) / 6) ** 2 * 0.75 : x < -15 ? ((-15 - x) / 4) ** 2 * 0.4 : 0);
  const hull: Hull = {
    half, deck, sheer, keel: -0.9, wall: [-14.6, 14.4],
    edge: [[-19.1, 0.95], [-18.6, 1.7], [-17.2, 2.25], [-15.2, half], [14.2, half], [16.4, 2.3], [18.1, 1.55], [19, 0.7], [19.25, 0.1]],
    below: [[-18, 0.85], [-17.6, 1.5], [-16.6, 2.05], [-15, half], [13.6, half], [15.5, 2.05], [16.9, 1.2], [17.6, 0.5], [17.8, 0.05]],
  };
  b.anchor(parts.hull, [2, 0.7, half]).anchor(parts.engine, [-12.1, 2.9, 0.9]).anchor(parts.gearbox, [-13.5, 0.7, half]).anchor(parts.screw, [-17.3, 0, 0.5]).anchor(parts.rudder, [-18.6, 0.4, 0.3]).anchor(parts.pumps, [14.9, deck + 0.5, 1.2]);
  b.part(parts.hull, () => {
    addHull(b, look, hull, '#7a5a3c');
    b.mirrored(() => {
      b.picture({ kind: 'text', text: look.company, style: 'bare', colours: [clear, inkAt(look, 1, 0.66, 7, 0.5)] }, [7.4, 0.66], [1, 0.64, half + 0.02], [1, 0, 0], [0, 1, 0]);
      b.picture({ kind: 'text', text: look.registration, style: 'bare', colours: [clear, inkAt(look, -12.2, 0.66, 1.8, 0.3)] }, [1.9, 0.3], [-12.2, 0.66, half + 0.02], [1, 0, 0], [0, 1, 0]);
    });
  });
  bowName(b, look, [15.4, 1.12, 2.4], 1.9);
  // The hold with its low walls
  const [from, to, side] = [-9.6, 13.2, 1.95];
  b.mirrored(() => { b.box([to - from, 0.75, 0.1], [(from + to) / 2, deck, side], '#3d4a55', steel); b.fine(() => { for (let x = from + 1; x < to; x += 2.4) b.box([0.12, 0.7, 0.16], [x, deck, side + 0.1], '#2f3a43', steel); }); });
  for (const x of [from, to]) b.box([0.1, 0.75, side * 2], [x, deck, 0], '#3d4a55', steel);
  b.box([to - from, 0.06, side * 2], [(from + to) / 2, deck - 0.2, 0], '#353d44', steel);
  const held = heldOn(look.loads ?? []);
  const covers = 10;
  const wide = (to - from) / covers;
  for (let i = 0; i < covers; i++) {
    const x = from + (i + 0.5) * wide;
    // With freight, the covers are on it. Every third one is open, and there one sees sacks and boxes in their colours.
    const isOpen = held.length === 0 ? i % 5 !== 0 : i % 3 === 1;
    if (!isOpen) { b.mirrored(() => b.bar([x, deck + 0.76, side], [x, deck + 1.08, 0], wide - 0.05, '#a8814f', plastic, 0.07)); continue; }
    held.slice(0, 24).filter((_, k) => k % 3 === Math.floor(i / 3) % 3).slice(0, 6).forEach((colour, k) => b.block([0.66, 0.6, 1.1], [x + ((k % 3) - 1) * 0.72, deck + 0.02 + (k > 2 ? 0.1 : 0), k < 3 ? 0.75 : -0.75], colour, { gloss: 0.15 }, 0.1));
  }
  // The home behind: cabin, wooden wheelhouse, and everything that belongs to a family
  b.block([3.5, 1.15, 3.9], [-11.9, deck, 0], cream, { gloss: 0.4 }, 0.1);
  b.block([3.8, 0.1, 4.2], [-11.9, deck + 1.15, 0], look.second, { gloss: 0.6 }, 0.04);
  windows(b, [-13, -11.9, -10.8], deck + 0.42, 1.965, [0.6, 0.48], '#c65b4a');
  const wood = { gloss: 0.5 };
  b.block([2.3, 1.15, 2.5], [-15, deck, 0], '#7c4c2a', wood, 0.06);
  b.block([2.2, 0.95, 2.4], [-15, deck + 1.15, 0], '#2a343c', { gloss: 0.5 }, 0.04);
  b.block([2.7, 0.12, 2.9], [-15, deck + 2.1, 0], cream, { gloss: 0.5 }, 0.05);
  windows(b, [-15.6, -14.5], deck + 1.24, 1.215, [0.86, 0.78]);
  for (const z of [-0.6, 0.6]) { darkWindow(b, [[-13.89, deck + 1.24, z + 0.5], [-13.89, deck + 1.24, z - 0.5], [-13.89, deck + 2.02, z - 0.5], [-13.89, deck + 2.02, z + 0.5]]); darkWindow(b, [[-16.11, deck + 1.24, z - 0.5], [-16.11, deck + 1.24, z + 0.5], [-16.11, deck + 2.02, z + 0.5], [-16.11, deck + 2.02, z - 0.5]]); }
  b.fine(() => {
    b.mirrored(() => { for (const y of [0.3, 0.62, 0.94]) b.box([2.34, 0.02, 0.02], [-15, deck + y, 1.256], '#5f3a20', wood); });
    b.box([0.7, 1.9, 0.03], [-15, deck + 0.05, -1.27], '#5f3a20', wood);
    // Washing on a line, a bicycle, a bench, and the cat that lives here
    b.pipe([[-10.2, deck + 1.25, 1.4], [-10.2, deck + 2.5, 1.4]], 0.02, bright, chrome, 5);
    b.pipe([[-13.3, deck + 2.3, 1.4], [-10.2, deck + 2.45, 1.4]], 0.008, '#e8e4d8', plastic, 4);
    for (const [x, colour, long] of [[-12.7, '#e8ecef', 0.6], [-12.1, '#4f86b8', 0.45], [-11.5, '#d8b23a', 0.5], [-10.9, '#c65b4a', 0.55]] as const) b.box([0.42, long, 0.02], [x, deck + 2.36 - long + (x + 13) * 0.02, 1.4], colour, { gloss: 0.05 });
    for (const dx of [0, 1.02]) b.place([-12.6 + dx, deck + 1.58, -1.5], {}, () => b.turned([[0.29, -0.02], [0.33, 0], [0.29, 0.02]], [0, 0, 0], '#20262c', plastic, 18));
    b.pipe([[-12.6, deck + 1.58, -1.5], [-12.25, deck + 2.0, -1.5], [-11.72, deck + 1.98, -1.5], [-11.58, deck + 1.58, -1.5]], 0.022, '#c9402f', plastic, 5);
    b.pipe([[-11.72, deck + 1.98, -1.5], [-12.05, deck + 1.56, -1.5], [-12.25, deck + 2.0, -1.5]], 0.022, '#c9402f', plastic, 5);
    b.ball([0.34, 0.2, 0.17], [-13.0, deck + 1.35, 0.5], '#d98a3a', { gloss: 0.05 });
    b.ball([0.16, 0.16, 0.15], [-12.8, deck + 1.44, 0.5], '#d98a3a', { gloss: 0.05 });
  });
  b.part(parts.engine, () => { b.rod(0.13, 1.1, [-13.5, deck + 1.7, -0.9], 'y', '#2b3238', steel, 12); b.rod(0.17, 0.12, [-13.5, deck + 2.28, -0.9], 'y', '#b98a4a', chrome, 12); b.hidden(() => b.block([2, 1.1, 1], [-13.4, -0.4, 0], '#4b8a5a', steel, 0.08)); b.box([0.4, 0.06, 0.4], [-12.1, deck + 1.26, 0.9], '#8b959d', steel); });
  b.part(parts.gearbox, () => { b.hidden(() => b.block([0.8, 0.7, 0.7], [-15, -0.3, 0], '#3f6fae', steel, 0.06)); b.box([0.5, 0.03, 0.5], [-13.6, deck + 0.02, 2.2], '#4a525a', steel); });
  b.part(parts.screw, () => { for (let i = 0; i < 4; i++) b.place([-17.5, -0.35, 0], { x: i * 90 }, () => b.block([0.06, 0.52, 0.26], [0, 0.03, 0], '#c9913a', chrome, 0.02, { y: 30 })); });
  b.part(parts.rudder, () => { b.block([1.1, 1.5, 0.08], [-18.5, -0.8, 0], '#8a3b2c', steel, 0.02); b.rod(0.05, 1.5, [-18.3, 1.2, 0], 'y', '#59636c', steel, 8); });
  b.fine(() => { b.place([-14.2, deck + 1.1, 0.95], { y: 90 }, () => b.turned([[0.26, -0.02], [0.3, 0], [0.26, 0.02]], [0, 0, 0], '#7c4c2a', wood, 18)); b.mirrored(() => b.place([-15, deck + 0.7, 1.3], {}, () => b.turned([[0.16, -0.05], [0.28, -0.06], [0.32, 0], [0.28, 0.06], [0.16, 0.05]], [0, 0, 0], '#e2552f', plastic, 18))); });
  lampAt(b, [-13.7, deck + 2.34, 0], 0.13, 1.2);
  sideLights(b, [-14.4, deck + 2.0, 1.42]);
  // The mast that folds, the winch and the anchor
  b.pipe([[13.9, sheer(13.9), 0], [13.9, sheer(13.9) + 3.4, 0]], 0.06, '#a8814f', plastic, 8);
  b.ball([0.18, 0.18, 0.18], [13.9, sheer(13.9) + 3.5, 0], '#ffffff', { gloss: 1, glow: '#fff3d6', glowPower: 0.9 });
  b.fine(() => { b.rod(0.24, 0.9, [16, sheer(16) + 0.36, 0], 'z', '#59636c', steel, 14); for (const z of [-0.5, 0.5]) b.rod(0.34, 0.07, [16, sheer(16) + 0.36, z], 'z', iron, steel, 16); b.pipe([[16.2, sheer(16) + 0.4, 0.3], [18.2, sheer(18.2) + 0.12, 0.5], [18.7, sheer(18.7), 0.9]], 0.035, '#4a525a', steel, 6); b.pipe([[-18.9, sheer(-18.9), 0], [-19.5, sheer(-18.9) + 1.6, 0]], 0.022, bright, chrome, 6); });
  b.part(parts.pumps, () => b.fine(() => { b.block([0.42, 0.4, 0.4], [14.9, sheer(14.9), 1.2], '#3d78b8', steel, 0.04); b.rod(0.03, 0.5, [14.9, sheer(14.9) + 0.6, 1.2], 'y', bright, chrome, 6); }));
}

/** The large one: 110 m long and 11.4 m wide, for four containers beside each other, with a wheelhouse that rises. */
export function addLargeBarge(b: Kit, look: CarrierLook): void {
  const [half, deck] = [5.7, 2.05];
  const sheer = (x: number) => deck + (x > 41 ? ((x - 41) / 14) ** 2 * 1.5 : x < -48 ? ((-48 - x) / 7) ** 2 * 0.45 : 0);
  const hull: Hull = {
    half, deck, sheer, keel: -1.3, wall: [-46, 43],
    edge: [[-55, 3.6], [-54, 4.9], [-51, 5.5], [-46.5, half], [43, half], [48, 5.2], [51.8, 3.9], [54, 2.1], [55, 0.3]],
    below: [[-52.6, 3.2], [-51.8, 4.4], [-49.5, 5.2], [-46, half], [42, half], [46, 4.8], [49, 3.1], [51, 1.4], [51.8, 0.1]],
  };
  b.anchor(parts.hull, [10, 1.1, half]).anchor(parts.engine, [-50.2, deck + 3.2, 3.2]).anchor(parts.gearbox, [-47, 1.1, half]).anchor(parts.screw, [-51, 0.1, 2]).anchor(parts.rudder, [-53, 0.4, 1.8]).anchor(parts.pumps, [43.6, sheer(43.6) + 0.5, 3.2]);
  b.part(parts.hull, () => {
    addHull(b, look, hull, '#5f6a70');
    b.mirrored(() => {
      b.picture({ kind: 'text', text: look.company, style: 'bare', colours: [clear, inkAt(look, -8.5, 1.06, 11, 0.9)] }, [12.2, 1.45], [-8.5, 1.04, half + 0.02], [1, 0, 0], [0, 1, 0]);
      b.picture({ kind: 'text', text: look.registration, style: 'bare', colours: [clear, inkAt(look, -43, 1.1, 3, 0.4)] }, [3.6, 0.55], [-43, 1.1, half + 0.02], [1, 0, 0], [0, 1, 0]);
    });
  });
  bowName(b, look, [46.2, 1.7, 5.24], 4.2);
  const [from, to, side] = [-41.5, 41, 4.95];
  b.mirrored(() => { b.box([to - from, 1.0, 0.12], [(from + to) / 2, deck, side], '#3d4a55', steel); b.fine(() => { for (let x = from + 2; x < to; x += 4) b.box([0.16, 0.95, 0.2], [x, deck, side + 0.14], '#2f3a43', steel); }); });
  for (const x of [from, to]) b.box([0.12, 1.0, side * 2], [x, deck, 0], '#3d4a55', steel);
  b.box([to - from, 0.06, side * 2], [(from + to) / 2, deck - 0.1, 0], '#353d44', steel);
  const held = heldOn(look.loads ?? []);
  // Four beside each other and six behind each other. So the 24 that one sees are one layer, a little below the edge of the hold.
  held.forEach((colour, i) => addContainer(b, [33.8 - Math.floor(i / 4) * 13.75, deck - 0.04, ((i % 4) - 1.5) * 2.47], colour));
  // The house with two floors, balconies and a small car on its roof
  b.block([8.6, 2.3, 10], [-47.2, deck, 0], cream, { gloss: 0.4 }, 0.12);
  b.block([9, 0.16, 10.5], [-47.2, deck + 2.3, 0], look.second, { gloss: 0.6 }, 0.05);
  windows(b, [-50.3, -48.5, -46.7, -44.9], deck + 0.9, 5.015, [1.2, 0.85], '#4f86b8');
  const lift = held.length ? 2.2 : 0.6;
  const [x, y] = [-45.2, deck + 2.46 + lift];
  b.rod(0.62, lift + 0.2, [x, y - lift / 2, 0], 'y', bright, chrome, 20);
  b.fine(() => { for (const z of [-0.26, 0.26]) b.rod(0.03, lift + 0.5, [x - 2.1, y - lift / 2 + 0.1, z], 'y', bright, chrome, 6); for (let k = 0.2; k < lift + 0.3; k += 0.3) b.rod(0.02, 0.52, [x - 2.1, y - lift + k, 0], 'z', bright, chrome, 6); });
  b.block([3.9, 0.85, 4.4], [x, y, 0], cream, { gloss: 0.4 }, 0.1);
  b.block([3.9, 1.2, 4.4], [x, y + 0.85, 0], '#2a343c', { gloss: 0.5 }, 0.12);
  b.block([4.7, 0.18, 5.2], [x, y + 2.05, 0], look.main, { gloss: 0.6 }, 0.06);
  windows(b, [x - 1, x + 0.9], y + 0.94, 2.215, [1.5, 1.0]);
  for (const z of [-1.1, 1.1]) for (const s of [1, -1]) darkWindow(b, s > 0 ? [[x + 1.965, y + 0.94, z + 0.95], [x + 1.965, y + 0.94, z - 0.95], [x + 1.965, y + 1.94, z - 0.95], [x + 1.965, y + 1.94, z + 0.95]] : [[x - 1.965, y + 0.94, z - 0.95], [x - 1.965, y + 0.94, z + 0.95], [x - 1.965, y + 1.94, z + 0.95], [x - 1.965, y + 1.94, z - 0.95]]);
  const roof = y + 2.23;
  b.fine(() => {
    b.pipe([[x, roof, 0], [x, roof + 2.6, 0]], 0.07, bright, chrome, 8);
    for (const [h, long] of [[1.3, 2], [1.9, 1.3]] as const) b.box([0.14, 0.14, long], [x + 0.1, roof + h, 0], '#f2f4f5', plastic);
    for (const z of [-1.7, 1.7]) b.rod(0.24, 0.3, [x - 0.8, roof + 0.16, z], 'y', '#f2f4f5', plastic, 14, 0.14);
    b.mirrored(() => b.place([x - 0.2, y + 0.42, 2.24], {}, () => b.turned([[0.2, -0.05], [0.34, -0.06], [0.38, 0], [0.34, 0.06], [0.2, 0.05]], [0, 0, 0], '#e2552f', plastic, 18)));
    // A small car, and the crane that lifts it to the quay
    const [cx, cy] = [-49.9, deck + 2.46];
    b.profile([[1.7, 0.28], [1.75, 0.58], [1.6, 0.74], [0.75, 0.84], [0.25, 1.28], [-1.0, 1.3], [-1.55, 0.86], [-1.75, 0.5], [-1.6, 0.24], [1.5, 0.24]].map(([a, h]): Point => [cx + a!, cy + h!]), 1.5, '#d8b23a', { gloss: 0.8 }, 0.08, -2.6);
    for (const dx of [-1.05, 1.1]) for (const dz of [-0.66, 0.66]) b.rod(0.29, 0.18, [cx + dx, cy + 0.29, -2.6 + dz], 'z', '#1d2125', { gloss: 0.15 }, 14);
    b.faces([[[cx - 1.2, cy + 0.86, -1.845], [cx + 0.6, cy + 0.86, -1.845], [cx + 0.2, cy + 1.22, -1.845], [cx - 0.95, cy + 1.23, -1.845]]], '#14202a', { gloss: 1 });
    b.rod(0.18, 1.3, [cx - 2.4, cy + 0.65, -3.9], 'y', '#e0aa28', steel, 12);
    b.bar([cx - 2.4, cy + 1.3, -3.9], [cx + 1, cy + 2.0, -3.3], 0.18, '#e0aa28', steel);
  });
  for (const z of [-1.2, 1.2]) lampAt(b, [x + 2.1, roof + 0.25, z], 0.15, 1.4);
  sideLights(b, [x + 1.1, y + 1.5, 2.5]);
  b.ball([0.2, 0.2, 0.2], [x, roof + 2.7, 0], '#ffffff', { gloss: 1, glow: '#ffffff', glowPower: 0.9 });
  b.part(parts.engine, () => b.mirrored(() => { b.rod(0.3, 1.7, [-50.2, deck + 3.2, 3.6], 'y', look.second, { gloss: 0.6 }, 16); b.rod(0.22, 0.25, [-50.2, deck + 4.1, 3.6], 'y', dark, steel, 14); b.hidden(() => b.block([4.6, 1.8, 1.5], [-48.5, -0.4, 2], '#4b8a5a', steel, 0.1)); }));
  b.part(parts.gearbox, () => b.mirrored(() => { b.hidden(() => b.block([1.3, 1.1, 1], [-50.6, -0.5, 2], '#3f6fae', steel, 0.08)); b.box([0.6, 0.04, 0.6], [-42.3, deck + 0.02, 5.3], '#4a525a', steel); }));
  b.part(parts.screw, () => b.mirrored(() => { for (let i = 0; i < 4; i++) b.place([-51.4, -0.55, 2], { x: i * 90 }, () => b.block([0.09, 0.85, 0.4], [0, 0.04, 0], '#c9913a', chrome, 0.03, { y: 30 })); }));
  b.part(parts.rudder, () => b.mirrored(() => b.block([2, 1.8, 0.12], [-53, -1.25, 1.9], '#8a3b2c', steel, 0.03)));
  // Two winches at the bow, and a third pair of lamps
  b.fine(() => {
    b.mirrored(() => { b.rod(0.36, 1.1, [48, sheer(48) + 0.5, 1.5], 'z', '#59636c', steel, 16); for (const z of [0.9, 2.1]) b.rod(0.52, 0.1, [48, sheer(48) + 0.5, z], 'z', iron, steel, 18); b.pipe([[48.3, sheer(48) + 0.5, 1.5], [51, sheer(51) + 0.14, 1.9], [52, sheer(52) + 0.1, 2.9]], 0.05, '#4a525a', steel, 6); b.pipe([[52.4, 2.2, 2.9], [51.9, 1.2, 2.6]], 0.09, '#2b3238', steel, 8); });
    for (const at of [-43.5, -20, 4, 28, 42.2]) b.mirrored(() => { b.rod(0.15, 0.45, [at, deck + 0.22, 5.35], 'y', iron, steel, 10); b.rod(0.15, 0.45, [at + 0.7, deck + 0.22, 5.35], 'y', iron, steel, 10); });
    b.pipe([[-54.6, sheer(-54.6), 0], [-55.5, sheer(-54.6) + 2.4, 0]], 0.03, bright, chrome, 6);
  });
  b.pipe([[45, sheer(45), 0], [45, sheer(45) + 3.8, 0]], 0.07, bright, chrome, 8);
  b.ball([0.22, 0.22, 0.22], [45, sheer(45) + 3.9, 0], '#ffffff', { gloss: 1, glow: '#fff3d6', glowPower: 0.9 });
  b.part(parts.pumps, () => b.fine(() => { b.block([0.7, 0.6, 0.6], [43.6, sheer(43.6), 3.2], '#3d78b8', steel, 0.05); b.pipe([[43.6, sheer(43.6) + 0.5, 3.5], [43.6, sheer(43.6) + 0.5, half + 0.05], [43.6, 1.2, half + 0.1]], 0.07, '#3d78b8', steel, 8); }));
}
