import type { Kit, Point, Vec } from '../models/kit';
import { bright, chrome, dark, iron, plastic, steel } from '../models/looks';
import { addContainer } from './container';
import { type CarrierLook, carrierParts, inkAt } from './look';
import { addHull } from './riverMore';
import { darkWindow } from './window';

// A ship for the open sea: 118 m long and 18 m wide, with a high bow against the waves, two cranes of its own, and the house with its bridge
// at the back. It looks along X, and the water is at 0.

const parts = carrierParts.boat;
const [half, deck, keel] = [9, 5.4, -3.2];
/** The edge of the deck from the stern over the side to the bow, seen from above, and the same at the water. */
const edge: Point[] = [[-58, 6.6], [-57, 8], [-53.5, 8.8], [-46, half], [30, half], [39, 8.5], [46, 7.1], [52, 5], [56.5, 2.7], [60, 0.3]];
const below: Point[] = [[-54.5, 4.4], [-53.8, 6.4], [-50.8, 8.2], [-44, half], [26, half], [35, 8], [42, 6], [47.5, 3.6], [51.5, 1.5], [53.6, 0.1]];
export const seaSheer = (x: number) => deck + (x > 34 ? ((x - 34) / 26) ** 2 * 4.4 : x < -50 ? ((-50 - x) / 8) ** 2 * 0.5 : 0);
/** Rows from the front to the back, six beside each other, and three layers. */
const rows = [33, 19.1, 5.2, -8.7, -22.6];
export const seaRoom = rows.length * 6 * 3;
const hatch = 1.5;

export function addSeaShip(b: Kit, look: CarrierLook): void {
  b.anchor(parts.engine, [-54, deck + 9, 2.4]).anchor(parts.gearbox, [-48, 1.6, half]).anchor(parts.screw, [-54.4, 0, 2]).anchor(parts.rudder, [-56.6, 0.4, 1.6]).anchor(parts.pumps, [41, seaSheer(41) + 0.8, 5]).anchor(parts.hull, [8, 2.4, half]);
  b.part(parts.hull, () => addHull(b, look, { edge, below, deck, keel, half, sheer: seaSheer, wall: [-50, 34] }, '#7c4a38'));
  addNames(b, look);
  b.block([73, hatch, 15.8], [5.2, deck, 0], '#566270', steel, 0.08);
  b.fine(() => { for (let x = -30; x <= 41; x += 3.5) b.mirrored(() => b.box([0.2, hatch - 0.15, 0.2], [x, deck, 7.96], '#465260', steel)); });
  for (const x of [-15.65, -1.75, 12.15, 26.05]) b.box([0.5, 0.12, 15.9], [x, deck + hatch, 0], '#3f4a55', steel);
  addLoads(b, look.loads ?? []);
  addCranes(b, look);
  addHouse(b, look);
  addBow(b, look);
  b.part(parts.rudder, () => b.block([2.4, 4.4, 0.3], [-56.4, keel, 0], '#8a3b2c', steel, 0.06));
  b.part(parts.screw, () => { for (let i = 0; i < 4; i++) b.place([-54.3, -1.4, 0], { x: i * 90 }, () => b.block([0.16, 1.7, 0.7], [0, 0.1, 0], '#c9913a', chrome, 0.06, { y: 30 })); });
}

function addNames(b: Kit, look: CarrierLook): void {
  b.mirrored(() => {
    b.picture({ kind: 'text', text: look.company, style: 'bare', colours: ['#00000000', inkAt(look, -6, 2.9, 36, 2.6)] }, [38, 3.6], [-6, 2.9, half + 0.03], [1, 0, 0], [0, 1, 0]);
    // How deep it lies in the water
    b.fine(() => { for (let i = 0; i < 9; i++) b.box([0.5, 0.1, 0.03], [27.5, 0.6 + i * 0.5, half + 0.02], '#f2f4f5', plastic); });
  });
}

/** The lower layers first, and each from the front to the back. */
function addLoads(b: Kit, loads: readonly string[]): void {
  loads.slice(0, seaRoom).forEach((colour, i) => {
    const [layer, inLayer] = [Math.floor(i / (rows.length * 6)), i % (rows.length * 6)];
    addContainer(b, [rows[Math.floor(inLayer / 6)]!, deck + hatch + 0.12 + layer * 2.62, ((inLayer % 6) - 2.5) * 2.55], colour);
  });
}

/** Both stand at the left side, and rest along the ship while it is at sea. */
function addCranes(b: Kit, look: CarrierLook): void {
  const yellow = '#f2b632';
  for (const [x, way] of [[-15.65, 1], [26.05, -1]] as const) {
    // Just beside the containers, which reach to 7.61
    const z = -8.36;
    b.rod(0.72, 11.6, [x, deck + 5.8, z], 'y', yellow, { gloss: 0.5 }, 18, 0.72);
    b.rod(1.35, 0.5, [x, deck + 11.7, z], 'y', '#39444e', steel, 18);
    b.block([3.4, 2.7, 2.6], [x - way * 0.4, deck + 11.9, z], yellow, { gloss: 0.5 }, 0.15);
    darkWindow(b, [[x + way * 1.32, deck + 12.5, z + 0.9], [x + way * 1.32, deck + 12.5, z - 0.9], [x + way * 1.32, deck + 14, z - 0.9], [x + way * 1.32, deck + 14, z + 0.9]]);
    // The arm with its bars, and the hook on its rope
    const end = x + way * 24;

    for (const dz of [-0.55, 0.55]) { b.bar([x + way * 1, deck + 12.5, z + dz], [end, deck + 15.2, z + dz * 0.4], 0.3, yellow, { gloss: 0.5 }); b.bar([x + way * 1, deck + 13.6, z + dz], [end, deck + 15.4, z + dz * 0.4], 0.18, yellow, { gloss: 0.5 }); }
    b.fine(() => { for (let i = 1; i < 10; i++) { const t = i / 10; const px = x + way * (1 + 23 * t); b.bar([px, deck + 12.5 + 2.7 * t, z - 0.5 + 0.3 * t], [px + way * 1.1, deck + 13.6 + 1.8 * t, z + 0.5 - 0.3 * t], 0.09, yellow, { gloss: 0.5 }); } });
    b.pipe([[x - way * 1.4, deck + 14.5, z], [x + way * 0.2, deck + 17.3, z], [end, deck + 15.4, z]], 0.05, dark, steel, 5);
    b.pipe([[end, deck + 15.2, z], [end, deck + 12.6, z]], 0.04, dark, steel, 5);
    b.block([0.6, 0.9, 0.4], [end, deck + 11.8, z], '#d8352a', { gloss: 0.5 }, 0.1);
    b.ball([0.3, 0.3, 0.3], [x, deck + 17.5, z], '#ff5a4a', { gloss: 1, glow: '#ff3a28', glowPower: 0.9 });
    b.picture({ kind: 'text', text: look.company, style: 'bare', colours: ['#00000000', '#2b3640'] }, [3, 0.5], [x - way * 0.4, deck + 13.4, z - 1.32], [-1, 0, 0], [0, 1, 0]);
  }
}

function addHouse(b: Kit, look: CarrierLook): void {
  const cream = '#f6f3ea';
  const [x, floor] = [-44.5, 2.75];
  // Five floors, each a little shorter, with a way around it
  for (let i = 0; i < 5; i++) {
    const [long, wide, y] = [11.4 - i * 0.55, i === 0 ? 16.6 : 14.4, deck + i * floor];
    b.block([long, floor, wide], [x - i * 0.28, y, 0], cream, { gloss: 0.4 }, 0.12);
    b.block([long + 1.3, 0.16, wide + 1.5], [x - i * 0.28, y + floor - 0.08, 0], i === 4 ? look.second : '#dfe3e2', { gloss: 0.5 }, 0.05);
    b.mirrored(() => { for (let k = -3; k <= 3; k++) { const px = x - i * 0.28 + k * 1.45; if (Math.abs(k) * 1.45 < long / 2 - 0.5) darkWindow(b, [[px - 0.36, y + 1.05, wide / 2 + 0.02], [px + 0.36, y + 1.05, wide / 2 + 0.02], [px + 0.36, y + 1.85, wide / 2 + 0.02], [px - 0.36, y + 1.85, wide / 2 + 0.02]]); } });
    const front = x - i * 0.28 + long / 2 + 0.02;
    for (let k = -4; k <= 4; k++) { const z = k * 1.5; if (Math.abs(z) < wide / 2 - 0.6) darkWindow(b, [[front, y + 1.05, z + 0.36], [front, y + 1.05, z - 0.36], [front, y + 1.85, z - 0.36], [front, y + 1.85, z + 0.36]]); }
    b.fine(() => b.mirrored(() => b.pipe([[x - i * 0.28 - long / 2 - 0.6, y + floor + 0.95, wide / 2 + 0.7], [front + 0.6, y + floor + 0.95, wide / 2 + 0.7]], 0.03, bright, chrome, 5)));
  }
  // The bridge with its two wings over the water, so that one sees the quay when the ship comes in
  const y = deck + 5 * floor;
  b.block([6.4, 1.1, 18.6], [x - 0.6, y, 0], cream, { gloss: 0.4 }, 0.1);
  b.block([6, 1.35, 12.4], [x - 0.6, y + 1.1, 0], '#2a343c', { gloss: 0.5 }, 0.06);
  b.block([7.4, 0.26, 13.6], [x - 0.5, y + 2.45, 0], look.main, { gloss: 0.6 }, 0.08);
  for (let k = -4; k <= 4; k++) darkWindow(b, [[x + 2.42, y + 1.18, k * 1.34 + 0.58], [x + 2.42, y + 1.18, k * 1.34 - 0.58], [x + 2.42, y + 2.38, k * 1.34 - 0.58], [x + 2.42, y + 2.38, k * 1.34 + 0.58]]);
  b.mirrored(() => { for (const dx of [-2.1, -0.6, 0.9]) darkWindow(b, [[x - 0.6 + dx - 0.62, y + 1.18, 6.22], [x - 0.6 + dx + 0.62, y + 1.18, 6.22], [x - 0.6 + dx + 0.62, y + 2.38, 6.22], [x - 0.6 + dx - 0.62, y + 2.38, 6.22]]); });
  const roof = y + 2.7;
  b.pipe([[x - 0.8, roof, 0], [x - 0.8, roof + 6.4, 0]], 0.22, '#f2f4f5', steel, 10);
  for (const [h, wide] of [[2.6, 3.6], [4.4, 2.6]] as const) b.box([0.3, 0.28, wide], [x - 0.5, roof + h, 0], '#f2f4f5', plastic);
  b.bar([x - 0.8, roof + 3.6, -2.2], [x - 0.8, roof + 3.6, 2.2], 0.12, bright, chrome);
  b.fine(() => {
    for (const z of [-4.6, 4.6]) b.ball([1.5, 1.5, 1.5], [x - 1.6, roof + 1, z], '#f6f7f7', { gloss: 0.5 });
    for (const z of [-5.6, -3, 3, 5.6]) b.pipe([[x + 1.4, roof, z], [x + 1.4, roof + 3.2, z]], 0.025, bright, chrome, 5);
    b.mirrored(() => b.place([x - 2.6, y + 0.55, 9.36], {}, () => b.turned([[0.3, -0.07], [0.46, -0.09], [0.52, 0], [0.46, 0.09], [0.3, 0.07]], [0, 0, 0], '#e2552f', plastic, 18)));
  });
  // The funnel in the colours of the company
  b.part(parts.engine, () => {
    b.block([4, 7.6, 4.6], [-53.2, deck + 5.5, 0], look.main, { gloss: 0.6 }, 0.5);
    b.block([4.06, 1.5, 4.66], [-53.2, deck + 10.3, 0], look.second, { gloss: 0.6 }, 0.5);
    b.block([6, 5.6, 9], [-52.8, deck, 0], cream, { gloss: 0.4 }, 0.12);
    for (const z of [-0.9, 0.2, 1.1]) b.rod(0.3, 1.3, [-53.6, deck + 13.6, z], 'y', dark, steel, 12);
    b.hidden(() => b.block([8, 3.6, 4], [-46, 0, 0], '#4b8a5a', steel, 0.15));
  });
  b.part(parts.gearbox, () => b.hidden(() => { b.block([2, 1.6, 1.8], [-51, -1, 0], '#3f6fae', steel, 0.1); b.rod(0.2, 3, [-52.6, -1.4, 0], 'x', bright, chrome, 10); }));
  // The lifeboat on its slide at the stern: in an emergency, it falls into the water with everybody inside
  b.place([-56.4, deck + 4.9, 0], { z: 32 }, () => {
    b.ball([6.4, 2, 2.2], [0, 0.9, 0], '#ef6a2a', { gloss: 0.6 });
    b.block([2, 0.9, 1.5], [-1.4, 1.5, 0], '#ef6a2a', { gloss: 0.6 }, 0.2);
    for (const z of [-0.8, 0.8]) b.bar([-3.4, -0.25, z], [3.6, -0.25, z], 0.2, iron, steel);
  });
  b.mirrored(() => b.bar([-54.4, deck, 1.1], [-54.4, deck + 5.6, 1.1], 0.24, iron, steel));
  b.lamp([x + 3.4, y + 2, 4], 1.6, '#fff1cf'); b.lamp([x + 3.4, y + 2, -4], 1.6, '#fff1cf');
  b.ball([0.4, 0.4, 0.4], [x - 0.8, roof + 6.6, 0], '#ffffff', { gloss: 1, glow: '#ffffff', glowPower: 0.9 });
  b.ball([0.5, 0.5, 0.32], [x + 1.4, y + 0.6, 9.4], '#27c36a', { gloss: 1, glow: '#2bff88', glowPower: 0.9 });
  b.ball([0.5, 0.5, 0.32], [x + 1.4, y + 0.6, -9.4], '#d8352a', { gloss: 1, glow: '#ff3a28', glowPower: 0.9 });
}

function addBow(b: Kit, look: CarrierLook): void {
  const at = (x: number): number => seaSheer(x);
  // A wall against the waves, and behind it the winches
  b.bar([43.6, at(43.6) + 0.9, -6.6], [43.6, at(43.6) + 0.9, 6.6], 0.16, ...b.paint(0.1), 1.9);
  b.fine(() => {
    for (const z of [-2.2, 2.2]) { b.rod(0.75, 1.5, [49, at(49) + 0.9, z], 'z', '#59636c', steel, 16); for (const dz of [-0.85, 0.85]) b.rod(1, 0.14, [49, at(49) + 0.9, z + dz], 'z', iron, steel, 18); }
    for (const [x, z] of [[46, 5], [52, 3], [-55, 6], [-40, 8.3], [0, 8.4], [30, 8.4]] as const) b.mirrored(() => { b.rod(0.24, 0.8, [x, at(x) + 0.4, z], 'y', iron, steel, 10); b.rod(0.24, 0.8, [x + 1.1, at(x) + 0.4, z], 'y', iron, steel, 10); });
  });
  // The anchors, and the mast with its light
  b.mirrored(() => { b.pipe([[53.3, 6, 3.1], [52.6, 4.6, 2.9]], 0.16, '#2b3238', steel, 8); b.bar([51.8, 4.3, 3.7], [53.6, 4.3, 2.3], 0.3, '#2b3238', steel); });
  b.pipe([[54, at(54), 0], [54, at(54) + 7.5, 0]], 0.16, bright, chrome, 8);
  b.ball([0.4, 0.4, 0.4], [54, at(54) + 7.7, 0], '#ffffff', { gloss: 1, glow: '#fff3d6', glowPower: 0.9 });
  b.mirrored(() => b.picture({ kind: 'text', text: look.name, style: 'bare', colours: ['#00000000', inkAt(look, 44, 6, 9, 1.8)] }, [9.4, 1.9], [43.5, 5.6, 7.72], [0.968, 0.02, -0.25], [0, 0.96, 0.28]));
  b.part(parts.pumps, () => b.fine(() => { b.block([1.2, 1, 1], [41, at(41), 4.6], '#3d78b8', steel, 0.08); b.pipe([[41, at(41) + 0.8, 5], [41, at(41) + 0.8, 7.9]] as Vec[], 0.12, '#7d8890', steel, 8); }));

}
