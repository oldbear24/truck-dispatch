import type { Kit, Point, Vec } from '../models/kit';
import { bright, chrome, dark, iron, plastic, steel, white } from '../models/looks';
import type { CarrierLook } from './look';
import { carrierParts, heldOn, onDeck } from './look';
import { darkWindow } from './window';

// A river barge of 80 m with its bridge and its home at the back. It looks along X, and the water is at 0.

const parts = carrierParts.boat;
const [half, deck, keel] = [4.75, 1.7, -1.1];
/** The edge of the deck from the stern over the side to the bow, seen from above. */
const edge: Point[] = [[-40, 2.2], [-39.2, 3.6], [-36.5, 4.5], [-33, half], [30, half], [34, 4.35], [37, 3.3], [39, 1.9], [40.2, 0.25]];
/** The same at the water, which is narrower at both ends. */
const below: Point[] = [[-38.2, 1.9], [-37.6, 3.1], [-35.6, 4.2], [-32.6, half], [29, half], [32.4, 4.0], [34.8, 2.7], [36.3, 1.4], [37.2, 0.1]];
const sheer = (x: number) => deck + (x > 28 ? ((x - 28) / 12) ** 2 * 1.15 : x < -34 ? ((-34 - x) / 6) ** 2 * 0.35 : 0);

export function addBarge(b: Kit, look: CarrierLook): void {
  b.anchor(parts.engine, [-35.9, deck + 3.3, 1.7]).anchor(parts.gearbox, [-34, 0.9, half]).anchor(parts.screw, [-36.6, 0.1, 1.6]).anchor(parts.rudder, [-38.4, 0.3, 1.3]).anchor(parts.pumps, [30.6, sheer(30.6) + 0.5, 2.9]).anchor(parts.hull, [10, 0.9, half]);
  b.part(parts.hull, () => addHull(b, look));
  addHold(b);
  addLoads(b, heldOn(look.loads ?? []));
  addHouse(b, look);
  addBow(b, look);
  b.part(parts.rudder, () => b.mirrored(() => b.block([1.7, 1.5, 0.1], [-38.2, -1.1, 1.2], '#8a3b2c', steel, 0.03)));
  b.part(parts.screw, () => b.mirrored(() => { for (let i = 0; i < 4; i++) b.place([-36.6, -0.5, 1.2], { x: i * 90 }, () => b.block([0.08, 0.72, 0.34], [0, 0.04, 0], '#c9913a', chrome, 0.03, { y: 30 })); }));
}

function addHull(b: Kit, look: CarrierLook): void {
  b.mirrored(() => {
    for (let i = 1; i < edge.length; i++) {
      const [[ax, az], [bx, bz]] = [edge[i - 1]!, edge[i]!];
      const [[cx, cz], [dx, dz]] = [below[i - 1]!, below[i]!];
      b.faces([[[cx, 0.25, cz], [dx, 0.25, dz], [bx, sheer(bx), bz], [ax, sheer(ax), az]]], ...b.paint());
      // Red paint below the water line, which one sees when the boat is empty
      b.faces([[[cx * 0.985, keel, cz * 0.94], [dx * 0.985, keel, dz * 0.94], [dx, 0.25, dz], [cx, 0.25, cz]]], '#8a3328', { gloss: 0.3, rust: 1 });
      // A strip in the second colour, and the low wall around the deck
      b.faces([[[ax, sheer(ax) - 0.3, az + 0.02], [bx, sheer(bx) - 0.3, bz + 0.02], [bx, sheer(bx) - 0.06, bz + 0.02], [ax, sheer(ax) - 0.06, az + 0.02]]], look.second, { gloss: 0.6 });
      if (bx > 30 || ax < -33) b.bar([ax, sheer(ax) + 0.3, az], [bx, sheer(bx) + 0.3, bz], 0.09, ...b.paint(0.1), 0.62);
    }
    // The deck beside the hold, and its rail
    b.faces(edge.slice(1).map(([bx, bz], i) => { const [ax, az] = edge[i]!; return [[ax, sheer(ax), az], [bx, sheer(bx), bz], [bx, sheer(bx), 0], [ax, sheer(ax), 0]] as [Vec, Vec, Vec, Vec]; }), '#6d4a3c', { gloss: 0.15, rust: 0.8 });
    b.fine(() => {
      for (let x = -30; x <= 30; x += 3) b.rod(0.025, 0.95, [x, deck + 0.47, half - 0.08], 'y', bright, chrome, 6);
      for (const y of [0.5, 0.95]) b.pipe([[-30, deck + y, half - 0.08], [30, deck + y, half - 0.08]], 0.02, bright, chrome, 5);
      // Old tyres and wood protect the side at a quay
      for (const x of [-26, -12, 2, 16, 27]) b.place([x, 0.95, half + 0.1], {}, () => b.turned([[0.24, -0.1], [0.42, -0.12], [0.48, 0], [0.42, 0.12], [0.24, 0.1]], [0, 0, 0], '#1b1f23', { gloss: 0.15 }, 18));
      for (const x of [-31.5, -14, 6, 24]) { b.rod(0.13, 0.4, [x, deck + 0.2, 4.1], 'y', iron, steel, 10); b.rod(0.13, 0.4, [x + 0.6, deck + 0.2, 4.1], 'y', iron, steel, 10); b.rod(0.2, 0.06, [x, deck + 0.42, 4.1], 'y', iron, steel, 10); b.rod(0.2, 0.06, [x + 0.6, deck + 0.42, 4.1], 'y', iron, steel, 10); }
      // How deep it lies in the water
      for (let i = 0; i < 6; i++) b.box([0.2, 0.05, 0.02], [27.5, 0.35 + i * 0.18, half + 0.015], '#f2f4f5', plastic);
    });
    b.picture({ kind: 'text', text: look.name, style: 'bare', colours: ['#00000000', '#ffffff'] }, [3.4, 0.72], [33.1, 1.35, 4.42], [0.985, 0.04, -0.17], [0, 1, 0]);
    b.picture({ kind: 'text', text: look.company, style: 'bare', colours: ['#00000000', '#ffffff'] }, [12.6, 1.2], [-5, 0.84, half + 0.02], [1, 0, 0], [0, 1, 0]);
    b.picture({ kind: 'text', text: look.registration, style: 'bare', colours: ['#00000000', '#ffffff'] }, [3.2, 0.5], [-31.6, 0.95, half + 0.02], [1, 0, 0], [0, 1, 0]);
  });
  // The stern with its name and the home port
  b.faces([[[-40, sheer(-40), -2.2], [-38.2, 0.25, -1.9], [-38.2, 0.25, 1.9], [-40, sheer(-40), 2.2]]], ...b.paint());
  b.picture({ kind: 'text', text: look.home ? `${look.name}  ${look.home}` : look.name, style: 'bare', colours: ['#00000000', '#ffffff'] }, [3.3, 0.5], [-39.45, 1.3, 0], [0, 0, 1], [-0.72, 0.69, 0]);
}

/** The long hold with its high edge. Containers and covers come on top of it. */
function addHold(b: Kit): void {
  const [from, to, wide, high] = [-27, 29, 3.85, 1.05];
  const middle = (from + to) / 2;
  b.mirrored(() => { b.block([to - from, high, 0.2], [middle, deck, wide], '#566270', steel, 0.04); b.fine(() => { for (let x = from + 1.5; x < to; x += 2.8) b.box([0.12, high - 0.1, 0.22], [x, deck, wide + 0.18], '#465260', steel); }); });
  for (const x of [from, to]) b.block([0.2, high, wide * 2], [x, deck, 0], '#566270', steel, 0.04);
  b.box([to - from, 0.05, wide * 2], [middle, deck + 0.06, 0], '#39424b', { gloss: 0.1, rust: 1 });
  b.mirrored(() => b.box([to - from, 0.06, 0.4], [middle, deck + high, wide + 0.06], '#697684', steel));
}

/** Containers in the hold, from the front to the back, and first the lower layer. */
function addLoads(b: Kit, loads: readonly string[]): void {
  loads.forEach((colour, i) => {
    const [x, y, z] = [21.6 - Math.floor((i % 12) / 3) * 13.9, deck + 0.12 + Math.floor(i / 12) * 2.62, ((i % 3) - 1) * 2.55];
    b.block([13.4, 2.58, 2.46], [x, y, z], colour, { gloss: 0.35, rust: 0.7 }, 0.03);
    b.fine(() => {
      // Ribs along the side, the corners, and the doors at the back
      for (let k = -9; k <= 9; k++) b.mirrored(() => b.box([0.16, 2.2, 0.03], [x + k * 0.68, y + 0.19, z + 1.235], colour, { gloss: 0.2 }));
      for (const sx of [-6.68, 6.68]) for (const sz of [-1.2, 1.2]) b.box([0.14, 2.6, 0.12], [x + sx, y, z + sz], '#39424b', steel);
      for (const s of [-0.5, 0.5]) b.rod(0.03, 2.2, [x - 6.74, y + 1.28, z + s], 'y', bright, chrome, 6);
    });
  });
}

/** How much higher the bridge stands with so many containers on board: with a second layer, the windows have to be above it. */
export const bridgeLift = (containers: number): number => (containers > onDeck / 2 ? 2.6 : 0);

function addHouse(b: Kit, look: CarrierLook): void {
  const cream = '#f3efe4';
  // The home of the crew, half below the deck
  b.block([7.6, 1.9, 8.1], [-33.1, deck, 0], cream, { gloss: 0.4 }, 0.12);
  b.block([8, 0.16, 8.5], [-33.1, deck + 1.9, 0], look.second, { gloss: 0.6 }, 0.05);
  b.mirrored(() => {
    for (const x of [-35.8, -34.3, -32.8, -31.3]) { darkWindow(b, [[x - 0.45, deck + 0.75, 4.065], [x + 0.45, deck + 0.75, 4.065], [x + 0.45, deck + 1.45, 4.065], [x - 0.45, deck + 1.45, 4.065]]); b.fine(() => { for (const s of [-1, 1]) b.box([0.16, 0.6, 0.01], [x + s * 0.3, deck + 0.8, 4.063], '#d98d7a', { gloss: 0.05 }); }); }
    b.fine(() => { b.box([0.75, 1.5, 0.03], [-30, deck + 0.1, 4.06], '#8a5a34', plastic); b.rod(0.05, 0.05, [-29.75, deck + 0.85, 4.1], 'z', bright, chrome, 8); });
  });
  // The bridge, with windows to all sides
  // It is lifted when the containers in front of it would hide the river, as on real boats.
  const lift = bridgeLift(heldOn(look.loads ?? []).length);
  const [x, y] = [-31.9, deck + 2.06 + lift];
  if (lift) {
    b.mirrored(() => b.rod(0.2, lift + 0.1, [x - 0.9, y - lift / 2, 1.5], 'y', bright, chrome, 14));
    b.block([1.6, lift, 1.7], [x + 0.6, y - lift, 0], '#59636c', steel, 0.05);
    b.fine(() => {
      for (const z of [-0.28, 0.28]) b.rod(0.03, lift + 0.5, [x - 2.25, y - lift / 2 + 0.2, z], 'y', bright, chrome, 6);
      for (let step = 0.25; step < lift + 0.4; step += 0.3) b.rod(0.02, 0.56, [x - 2.25, y - lift + step, 0], 'z', bright, chrome, 6);
    });
  }
  b.block([4.2, 0.95, 5], [x, y, 0], cream, { gloss: 0.4 }, 0.08);
  b.block([4, 1.15, 4.8], [x, y + 0.95, 0], '#2a343c', { gloss: 0.5 }, 0.05);
  b.block([4.9, 0.2, 5.7], [x, y + 2.1, 0], look.main, { gloss: 0.6 }, 0.06);
  b.mirrored(() => { for (const dx of [-1.3, 0, 1.3]) darkWindow(b, [[x + dx - 0.58, y + 1.02, 2.412], [x + dx + 0.58, y + 1.02, 2.412], [x + dx + 0.58, y + 2.0, 2.412], [x + dx - 0.58, y + 2.0, 2.412]]); });
  for (const z of [-1.55, 0, 1.55]) {
    darkWindow(b, [[x + 2.012, y + 1.02, z + 0.7], [x + 2.012, y + 1.02, z - 0.7], [x + 2.012, y + 2.0, z - 0.7], [x + 2.012, y + 2.0, z + 0.7]]);
    darkWindow(b, [[x - 2.012, y + 1.02, z - 0.7], [x - 2.012, y + 1.02, z + 0.7], [x - 2.012, y + 2.0, z + 0.7], [x - 2.012, y + 2.0, z - 0.7]]);
  }
  const roof = y + 2.3;
  b.fine(() => {
    // Mast with the radar, aerials and lamps
    b.pipe([[x, roof, 0], [x, roof + 2.4, 0]], 0.07, bright, chrome, 8);
    b.box([0.14, 0.14, 1.9], [x + 0.1, roof + 1.5, 0], '#f2f4f5', plastic);
    b.rod(0.16, 0.24, [x, roof + 1.36, 0], 'y', '#d9dfe3', plastic, 12);
    for (const z of [-1.6, 1.6]) b.pipe([[x - 1.2, roof, z], [x - 1.2, roof + 1.9, z]], 0.015, bright, chrome, 5);
    for (const z of [-1.1, 1.1]) { b.rod(0.17, 0.2, [x + 2.1, roof + 0.25, z], 'x', '#dfe5e8', chrome, 14); b.rod(0.14, 0.03, [x + 2.21, roof + 0.25, z], 'x', '#fff8e6', white, 14); b.box([0.06, 0.2, 0.06], [x + 2.05, roof, z], iron, steel); }
    // Life belts, a bench, flowers, a bicycle and a small car on the roof of the house
    b.mirrored(() => b.place([x - 0.2, y + 0.48, 2.54], {}, () => b.turned([[0.2, -0.05], [0.34, -0.06], [0.38, 0], [0.34, 0.06], [0.2, 0.05]], [0, 0, 0], '#e2552f', plastic, 18)));
    for (const z of [-3.4, 3.4]) { b.block([1.6, 0.26, 0.4], [-35.2, deck + 2.06, z], '#8a5a34', plastic, 0.03); for (let i = 0; i < 6; i++) b.ball([0.24, 0.24, 0.24], [-35.85 + i * 0.26, deck + 2.4, z + (i % 2 ? 0.06 : -0.06)], ['#e04f6b', '#f2c23a', '#ffffff'][i % 3]!, { gloss: 0.1 }); }
  });
  b.part(parts.engine, () => {
    b.mirrored(() => b.rod(0.22, 1.5, [-35.9, deck + 2.7, 1.7], 'y', look.second, { gloss: 0.6 }, 14));
    b.mirrored(() => b.rod(0.17, 0.25, [-35.9, deck + 3.5, 1.7], 'y', dark, steel, 14));
    b.hidden(() => b.block([3.6, 1.5, 1.4], [-34.5, 0, 0], '#4b8a5a', steel, 0.1));
  });
  b.part(parts.gearbox, () => b.mirrored(() => { b.hidden(() => { b.block([1.1, 0.9, 0.8], [-36.2, -0.1, 1.2], '#3f6fae', steel, 0.08); b.rod(0.08, 1.2, [-36.7, -0.3, 1.2], 'x', bright, chrome, 10); }); b.box([0.5, 0.04, 0.5], [-29, deck + 0.02, 1.6], '#4a525a', steel); }));
  b.lamp([x + 2.4, roof + 0.25, 1.1], 1.4, '#fff1cf');
  b.lamp([x + 2.4, roof + 0.25, -1.1], 1.4, '#fff1cf');
  b.ball([0.18, 0.18, 0.18], [x, roof + 2.5, 0], '#ffffff', { gloss: 1, glow: '#ffffff', glowPower: 0.9 });
  b.ball([0.24, 0.24, 0.16], [x + 1.2, y + 1.6, 2.62], '#27c36a', { gloss: 1, glow: '#2bff88', glowPower: 0.9 });
  b.ball([0.24, 0.24, 0.16], [x + 1.2, y + 1.6, -2.62], '#d8352a', { gloss: 1, glow: '#ff3a28', glowPower: 0.9 });
  // The flag at the stern, in the colours of the company
  b.pipe([[-39.6, sheer(-39.6), 0], [-40.4, sheer(-39.6) + 2.3, 0]], 0.03, bright, chrome, 6);
  b.fine(() => { for (const [i, c] of [look.second, '#ffffff', look.main].entries()) b.place([-41.0, sheer(-39.6) + 1.1 + i * 0.3, 0], { y: 6 - i * 4 }, () => b.box([1.3, 0.3, 0.02], [0, 0, 0], c, { gloss: 0.05 })); });
}

function addBow(b: Kit, look: CarrierLook): void {
  const y = sheer(34);
  b.fine(() => {
    // The winch of the anchor with its chain, and the anchors at the bow
    b.rod(0.34, 1.2, [34.4, y + 0.5, 0], 'z', '#59636c', steel, 16);
    for (const z of [-0.7, 0.7]) { b.rod(0.5, 0.1, [34.4, y + 0.5, z], 'z', iron, steel, 18); b.pipe([[34.7, y + 0.55, z * 0.5], [36.6, sheer(36.6) + 0.12, z * 0.9], [37.4, sheer(37.4) + 0.1, z * 1.6]], 0.05, '#4a525a', steel, 6); }
    b.block([0.9, 0.7, 0.8], [33.2, y, 0], look.second, { gloss: 0.5 }, 0.05);
  });
  b.mirrored(() => { b.pipe([[37.9, 1.9, 2.55], [37.75, 1.2, 2.5]], 0.07, '#2b3238', steel, 8); b.bar([37.2, 1.1, 2.9], [38.3, 1.1, 2.1], 0.12, '#2b3238', steel); });
  b.pipe([[32, sheer(32), 0], [32, sheer(32) + 3.4, 0]], 0.06, bright, chrome, 8);
  b.ball([0.2, 0.2, 0.2], [32, sheer(32) + 3.5, 0], '#ffffff', { gloss: 1, glow: '#fff3d6', glowPower: 0.9 });
  b.part(parts.pumps, () => b.fine(() => { b.block([0.6, 0.5, 0.5], [30.6, sheer(30.6), 2.6], '#3d78b8', steel, 0.05); b.pipe([[30.6, sheer(30.6) + 0.4, 2.9], [30.6, sheer(30.6) + 0.4, half + 0.05], [30.6, 1.0, half + 0.1]], 0.08, '#7d8890', steel, 8); }));
}
