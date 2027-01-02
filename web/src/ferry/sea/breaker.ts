import { addHull, type Hull } from '../../garage/carriers/riverMore';
import { darkWindow } from '../../garage/carriers/window';
import { Kit, type Vec } from '../../garage/models/kit';
import { bright, chrome, dark, iron, plastic, steel } from '../../garage/models/looks';
import { Model } from '../../garage/models/model';

// The icebreaker of the Gulf of Finland: 108 m long and 24 m wide, heavy and round, with a bow that lies flat over the ice and presses it down. She looks
// along X, and the water is at 0.

export const breakerSize = { long: 108, wide: 24 } as const;
const [half, deck, keel] = [12, 6.4, -6];
const [blue, white, yellow] = ['#1d4a86', '#f4f6f5', '#f2b632'];
const sheer = (x: number) => deck + (x > 14 ? ((x - 14) / 40) ** 2 * 4.6 : x < -40 ? ((-40 - x) / 14) ** 2 * 0.6 : 0);
const hull: Hull = {
  half, deck, keel, sheer, wall: [-36, 8],
  edge: [[-54, 8.4], [-53, 10], [-49, 11.3], [-42, half], [18, half], [27, 11.6], [35, 10.2], [42, 8], [48, 5], [52, 2.2], [54, 0.3]],
  below: [[-51, 7], [-50, 8.8], [-46, 10.6], [-39, half], [10, half], [17, 11.2], [23.6, 9.4], [29.6, 7], [34.6, 4.2], [38, 1.7], [39.6, 0.2]],
};

function addBreaker(b: Kit, name: string): void {
  addHull(b, { kind: 'boat', main: blue, second: yellow, scheme: 'plain', name, company: '', registration: '', home: 'Helsinki' }, hull, '#5f6d63');
  b.mirrored(() => b.picture({ kind: 'text', text: name.toUpperCase(), style: 'bare', colours: ['#00000000', '#ffffff'] }, [30, 3.2], [-12, 3.6, half + 0.04], [1, 0, 0], [0, 1, 0]));
  const floor = 2.8;
  // The house is as wide as the ship, and higher than it is long
  for (let i = 0; i < 5; i++) {
    const [long, wide, y] = [[30, 20.6], [27, 20], [23, 19], [19, 18], [15.5, 17]][i]!.concat(deck + i * floor) as Vec;
    const x = 4 + i * 0.7;
    b.block([long, floor, wide], [x, y, 0], white, { gloss: 0.45 }, 0.14);
    b.block([long + 1, 0.16, wide + 1], [x, y + floor - 0.08, 0], '#dfe5e6', { gloss: 0.5 }, 0.05);
    b.mirrored(() => { for (let k = Math.ceil(-long / 4) + 1; k < long / 4 - 0.6; k++) { const px = x + k * 2; darkWindow(b, [[px - 0.42, y + 1.05, wide / 2 + 0.02], [px + 0.42, y + 1.05, wide / 2 + 0.02], [px + 0.42, y + 1.95, wide / 2 + 0.02], [px - 0.42, y + 1.95, wide / 2 + 0.02]]); } });
    const front = x + long / 2 + 0.02;
    for (let k = -3; k <= 3; k++) { const z = k * 2.3; if (Math.abs(z) < wide / 2 - 0.8) darkWindow(b, [[front, y + 1.05, z + 0.45], [front, y + 1.05, z - 0.45], [front, y + 1.95, z - 0.45], [front, y + 1.95, z + 0.45]]); }
  }
  // The bridge reaches over both sides, so that one sees how near the ships behind and beside are
  const y = deck + 5 * floor;
  const x = 7.6;
  b.block([11, 1, 25.4], [x, y, 0], white, { gloss: 0.45 }, 0.12);
  b.block([10.6, 1.8, 25], [x, y + 1, 0], '#232d35', { gloss: 0.5 }, 0.06);
  b.block([12, 0.3, 26.4], [x, y + 2.8, 0], yellow, { gloss: 0.5 }, 0.1);
  for (let k = -5; k <= 5; k++) for (const s of [1, -1]) darkWindow(b, [[x + s * 5.33, y + 1.1, s * (k * 2.25 + 1)], [x + s * 5.33, y + 1.1, s * (k * 2.25 - 1)], [x + s * 5.33, y + 2.72, s * (k * 2.25 - 1)], [x + s * 5.33, y + 2.72, s * (k * 2.25 + 1)]].map(([a, c, d]) => [a, c, d] as Vec) as [Vec, Vec, Vec, Vec]);
  b.mirrored(() => { for (const dx of [-3.4, 0, 3.4]) darkWindow(b, [[x + dx - 1.5, y + 1.1, 12.53], [x + dx + 1.5, y + 1.1, 12.53], [x + dx + 1.5, y + 2.72, 12.53], [x + dx - 1.5, y + 2.72, 12.53]]); });
  const roof = y + 3.1;
  b.pipe([[x - 1, roof, 0], [x - 1, roof + 9, 0]], 0.3, white, steel, 10);
  for (const [h, wide] of [[3, 5], [5.4, 3.8], [7.6, 2.4]] as const) b.box([0.36, 0.32, wide], [x - 0.7, roof + h, 0], white, plastic);
  b.ball([0.5, 0.5, 0.5], [x - 1, roof + 9.3, 0], '#ffffff', { gloss: 1, glow: '#ffffff', glowPower: 0.9 });
  b.fine(() => { for (const z of [-7, 7]) b.ball([2.2, 2.2, 2.2], [x - 3, roof + 1.4, z], '#f6f7f7', { gloss: 0.5 }); for (const z of [-11, -4, 4, 11]) b.pipe([[x + 3, roof, z], [x + 3, roof + 4, z]], 0.035, bright, chrome, 5); });
  // Strong lamps, because most of the ice is there in the dark months
  for (const z of [-9, -3, 3, 9]) { b.rod(0.55, 0.5, [x + 5.4, roof + 0.5, z], 'x', '#dfe5e8', chrome, 14); b.lamp([x + 5.9, roof + 0.5, z], 2.6, '#fff6dc'); }
  b.ball([0.5, 0.5, 0.32], [x + 2, y + 0.5, 12.8], '#27c36a', { gloss: 1, glow: '#2bff88', glowPower: 0.9 });
  b.ball([0.5, 0.5, 0.32], [x + 2, y + 0.5, -12.8], '#d8352a', { gloss: 1, glow: '#ff3a28', glowPower: 0.9 });
  // Two wide funnels side by side
  for (const z of [-5.2, 5.2]) {
    b.block([6.4, 8.2, 4], [-14.6, deck + 6.4, z], blue, { gloss: 0.5 }, 0.5);
    b.block([6.46, 1.6, 4.06], [-14.6, deck + 11.2, z], yellow, { gloss: 0.5 }, 0.4);
    for (const dx of [-1.6, 0, 1.6]) b.rod(0.4, 1.3, [-14.6 + dx, deck + 15, z], 'y', dark, steel, 12);
  }
  b.block([13, 6.6, 18], [-15, deck, 0], white, { gloss: 0.45 }, 0.14);
  // Behind: the place for a helicopter, a crane, and the notch in which another ship lies when it is towed
  b.rod(8.2, 0.4, [-37, deck + 3.2, 0], 'y', '#4f6a58', steel, b.isSmall ? 16 : 32);
  for (const [px, pz] of [[-31, 5], [-31, -5], [-42.5, 5], [-42.5, -5]] as const) b.rod(0.35, 3.1, [px, deck + 1.5, pz], 'y', '#c3ccd0', steel, 8);
  b.fine(() => { const ring = Array.from({ length: 25 }, (_, i): Vec => [-37 + Math.cos((i / 24) * Math.PI * 2) * 5.6, deck + 3.43, Math.sin((i / 24) * Math.PI * 2) * 5.6]); b.pipe(ring, 0.12, yellow, plastic, 4); for (const dz of [-1.5, 1.5]) b.box([4, 0.05, 0.6], [-37, deck + 3.4, dz], '#ffffff', plastic); b.box([0.6, 0.05, 3], [-37, deck + 3.4, 0], '#ffffff', plastic); });
  b.rod(0.8, 5, [-24.5, deck + 2.5, 9], 'y', yellow, { gloss: 0.5 }, 16);
  b.block([2.8, 2, 2.2], [-24.5, deck + 5, 9], yellow, { gloss: 0.5 }, 0.15);
  b.bar([-25.6, deck + 6, 9], [-45, deck + 8.6, 9], 0.5, yellow, { gloss: 0.5 }, 0.7);
  b.block([4, 2.6, 7], [-51, deck - 0.4, 0], '#2b3238', { gloss: 0.2 }, 0.4);
  b.mirrored(() => {
    b.ball([7, 2.2, 2.4], [-3, deck + 9.6, 11], '#ef6a2a', { gloss: 0.6 });
    for (const dx of [-2.4, 2.4]) b.pipe([[-3 + dx, deck + 8.4, 10], [-3 + dx, deck + 11.4, 10.2], [-3 + dx, deck + 11.8, 11]], 0.12, '#f2f4f5', steel, 6);
    b.pipe([[41, 6.8, 6.72], [38.5, 5, 6.56]], 0.22, '#2b3238', steel, 8); b.bar([37.1, 4.6, 7.14], [39, 4.6, 5.96], 0.4, '#2b3238', steel);
  });
  b.fine(() => { for (const [px, pz] of [[36, 7], [44, 4.6], [-47, 9.6]] as const) b.mirrored(() => { b.rod(0.3, 0.9, [px, sheer(px) + 0.45, pz], 'y', iron, steel, 10); b.rod(0.3, 0.9, [px + 1.3, sheer(px) + 0.45, pz], 'y', iron, steel, 10); }); });
  for (const z of [-2.6, 2.6]) { b.rod(0.9, 1.8, [39, sheer(39) + 1.1, z], 'z', '#59636c', steel, 16); for (const dz of [-1, 1]) b.rod(1.2, 0.16, [39, sheer(39) + 1.1, z + dz], 'z', iron, steel, 18); }
  b.pipe([[48, sheer(48), 0], [48, sheer(48) + 8, 0]], 0.18, bright, chrome, 8);
}

export function createIcebreaker(name = 'Jääkukka'): Model {
  const b = new Kit();
  b.coats[0] = { main: blue, second: yellow, scheme: 'plain', rims: '#000000', area: [-54, 0, 108, 12] };
  b.part('body', () => addBreaker(b, name));
  b.paintFaces();
  return new Model(b, [{ model: 'bozena' }]);
}
