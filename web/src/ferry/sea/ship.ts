import { inventedPlate } from '../../plates/plate';
import { trailerLike } from '../../garage/catalogue/trailers';
import type { Vehicle } from '../../garage/catalogue/vehicles';
import { addHull } from '../../garage/carriers/riverMore';
import { Kit, type Point, type Vec } from '../../garage/models/kit';
import { bright, chrome, dark, iron, plastic, steel } from '../../garage/models/looks';
import { Model } from '../../garage/models/model';
import { chance } from '../../ride/path';

// A large white ferry for trucks: 196 m long and 28 m wide. Her house with the cabins is in front, and behind it lies the open deck, where one
// sees the vehicles. She looks along X, and the water is at 0, as with the ships in garage/carriers.

export const ferrySize = { long: 196, wide: 28 } as const;
const [half, keel] = [14, -6.4];
/** The open deck, above the closed ones for more trucks. */
export const deck = 14.6;
const edge: Point[] = [[-98, 12.6], [-96, 13.6], [-92, half], [16, half], [58, half], [70, 12.9], [80, 10.4], [88, 7], [94, 3.4], [98, 0.3]];
const below: Point[] = [[-92, 11.4], [-90.5, 12.8], [-86, half], [12, half], [50, 13.6], [60, 11.6], [69, 8.4], [77, 4.9], [83, 2], [86.5, 0.2]];
const sheer = (x: number) => deck + (x > 62 ? ((x - 62) / 36) ** 2 * 3.4 : 0);

const white = '#f4f6f5';
const [blue, gold] = ['#1f4f7c', '#d9a441'];
const gloss = { gloss: 0.5 };
/** The house: from where to where each floor goes, from below to above. */
const floors: readonly (readonly [from: number, to: number, wide: number])[] = [[-6, 74, 27.6], [-6, 73, 27.2], [-2, 72, 26.4], [3, 71, 26.4], [9, 69, 25], [16, 66, 23]];
const floor = 2.85;

/** `line` is the name of the ferry, for her side. */
export function addFerry(b: Kit, name: string, line: string): void {
  addHull(b, { kind: 'boat', main: white, second: gold, scheme: 'plain', name, company: '', registration: '' }, { edge, below, deck, keel, half, sheer, wall: [-94, -8] }, '#3c6f57');
  // The blue band at the water, a little outside of the white. Where the hull bends, its two triangles are not quite flat.
  b.mirrored(() => {
    for (let i = 1; i < edge.length; i++) {
      const at = (k: number, share: number): Vec => { const [[ex, ez], [bx, bz]] = [edge[k]!, below[k]!]; return [bx + (ex - bx) * share, 0.25 + (sheer(ex) - 0.25) * share, bz + (ez - bz) * share + 0.1]; };
      b.faces([[at(i - 1, 0), at(i, 0), at(i, 0.33), at(i - 1, 0.33)]], blue, gloss);
      b.faces([[at(i - 1, 0.35), at(i, 0.35), at(i, 0.385), at(i - 1, 0.385)]], gold, gloss);
    }
    b.picture({ kind: 'text', text: line.toUpperCase(), style: 'bare', colours: ['#00000000', blue] }, [66, 5.4], [-28, 10.2, half + 0.06], [1, 0, 0], [0, 1, 0]);
    b.picture({ kind: 'text', text: name, style: 'bare', colours: ['#00000000', blue] }, [15, 2.6], [73.5, 12.1, 12.02], [0.965, 0, -0.262], [0, 0.97, 0.24]);
    // Round windows in the closed decks
    b.fine(() => { for (let x = 8; x < 56; x += 4) b.rod(0.42, 0.06, [x, 11.4, half + 0.03], 'z', '#1d2a35', { gloss: 0.8 }, 12); });
  });
  addHouse(b);
  addDeck(b);
}

/** A window of a cabin: dark glass by day, and with light in most of them at night. */
function pane(b: Kit, corners: [Vec, Vec, Vec, Vec]): void {
  const luck = chance(Math.round(corners[0][0] * 10), Math.round(corners[0][1] * 10), Math.round(corners[0][2] * 10));
  b.faces([corners], '#1b2a36', { gloss: 0.75, dirt: 0, ...(luck < 0.62 && { glow: luck < 0.4 ? '#ffdc94' : '#ffeecb', glowPower: 0.75 }) });
}

function addHouse(b: Kit): void {
  floors.forEach(([from, to, wide], i) => {
    const y = deck + i * floor;
    b.block([to - from, floor, wide], [(from + to) / 2, y, 0], white, gloss, 0.25);
    b.block([to - from + 0.9, 0.2, wide + 0.9], [(from + to) / 2, y + floor - 0.12, 0], i === 3 ? gold : '#dbe2e4', gloss, 0.06);
    b.mirrored(() => { for (let x = from + 3; x < to - 2; x += 3.1) pane(b, [[x - 0.72, y + 1, wide / 2 + 0.03], [x + 0.72, y + 1, wide / 2 + 0.03], [x + 0.72, y + 2.05, wide / 2 + 0.03], [x - 0.72, y + 2.05, wide / 2 + 0.03]]); });
    // Those at the back look down on the vehicles.
    b.fine(() => { for (let z = -wide / 2 + 2.4; z < wide / 2 - 1.6; z += 3.1) pane(b, [[from - 0.03, y + 1, z - 0.7], [from - 0.03, y + 1, z + 0.7], [from - 0.03, y + 2.05, z + 0.7], [from - 0.03, y + 2.05, z - 0.7]]); });
    if (i > 1) b.fine(() => b.mirrored(() => b.pipe([[from, y + floor + 1, wide / 2 + 0.3], [to, y + floor + 1, wide / 2 + 0.3]], 0.04, bright, chrome, 5)));
  });
  // The bridge with its wings, and her large windows all along the front
  const y = deck + floors.length * floor;
  b.block([11, 3.1, 24], [60, y, 0], white, gloss, 0.25);
  b.block([5, 2.6, 31], [63, y + 0.1, 0], white, gloss, 0.2);
  for (let z = -14.4; z < 14.5; z += 1.8) pane(b, [[65.53, y + 1.15, z + 0.78], [65.53, y + 1.15, z - 0.78], [65.53, y + 2.35, z - 0.78], [65.53, y + 2.35, z + 0.78]]);
  b.mirrored(() => { for (const x of [56.6, 58.6, 60.2]) pane(b, [[x - 0.75, y + 1.15, 12.03], [x + 0.75, y + 1.15, 12.03], [x + 0.75, y + 2.35, 12.03], [x - 0.75, y + 2.35, 12.03]]); });
  b.block([12, 0.3, 25], [60, y + 3.05, 0], blue, gloss, 0.08);
  const roof = y + 3.3;
  b.pipe([[57, roof, 0], [56, roof + 9, 0]], 0.34, white, steel, 10);
  for (const [h, wide] of [[3.4, 6.5], [6.2, 4.4]] as const) b.box([0.4, 0.35, wide], [56.7, roof + h, 0], white, plastic);
  b.bar([56.9, roof + 4.9, -3.4], [56.9, roof + 4.9, 3.4], 0.16, bright, chrome);
  b.fine(() => { for (const [x, z] of [[50, 6], [50, -6], [46, 0]] as const) b.ball([2.3, 2.3, 2.3], [x, deck + 5.4 * floor + 2.6, z], '#f6f7f7', gloss); });
  // The funnel
  b.block([11, 11.5, 9], [10, deck + 4 * floor, 0], blue, gloss, 0.8);
  b.block([11.1, 1.7, 9.1], [10, deck + 4 * floor + 7.6, 0], gold, gloss, 0.8);
  for (const z of [-2, 0, 2]) b.rod(0.55, 1.8, [8.6, deck + 4 * floor + 12.2, z], 'y', dark, steel, 12);
  // Lifeboats under the third floor, three on each side
  b.mirrored(() => { for (const x of [18, 31, 44]) { b.ball([8.6, 2.6, 2.9], [x, deck + 2 * floor + 1.5, 15.1], '#ef6a2a', { gloss: 0.6 }); b.fine(() => { for (const dx of [-3.4, 3.4]) b.bar([x + dx, deck + 3 * floor + 0.6, 13.2], [x + dx, deck + 3 * floor + 0.3, 15.6], 0.3, white, steel); }); } });
  // Lamps along the floors, and the two at the sides: green at the right one, and red at the left one
  for (const x of [-6.6, 75]) for (const z of [-8, 8]) b.lamp([x, deck + 2 * floor, z], 2.4, '#fff1cf');
  b.ball([0.8, 0.8, 0.5], [63, y + 0.9, 15.6], '#27c36a', { gloss: 1, glow: '#2bff88', glowPower: 0.9 }).lamp([63, y + 0.9, 15.9], 1.6, '#2bff88');
  b.ball([0.8, 0.8, 0.5], [63, y + 0.9, -15.6], '#d8352a', { gloss: 1, glow: '#ff3a28', glowPower: 0.9 }).lamp([63, y + 0.9, -15.9], 1.6, '#ff3a28');
  b.ball([0.6, 0.6, 0.6], [56, roof + 9.3, 0], '#ffffff', { gloss: 1, glow: '#ffffff', glowPower: 0.9 }).lamp([56, roof + 9.3, 0], 2, '#ffffff');
}

/** So far apart are the lanes on the open deck, and so many of them there are. */
const [lane, lanes] = [3.9, 5];
function addDeck(b: Kit): void {
  for (let i = 0; i <= lanes; i++) b.box([78, 0.03, 0.16], [-49, deck + 0.02, (i - lanes / 2) * lane], '#e8ecec', plastic);
  // The ramp at the stern stands up while she is at sea.
  b.block([0.8, 8.4, 17], [-96.6, deck - 2, 0], '#dfe5e6', gloss, 0.15);
  for (const z of [-9.4, 9.4]) { b.block([3, 9.6, 1.6], [-95.6, deck, z], white, gloss, 0.15); b.lamp([-93.8, deck + 9, z], 3.4, '#ffe9bd'); }
  b.block([2.2, 1, 20.4], [-95.6, deck + 9.2, 0], white, gloss, 0.12);
  b.mirrored(() => { for (const x of [-72, -44, -18]) { b.pipe([[x, deck, half - 0.9], [x, deck + 9, half - 0.9]], 0.16, bright, chrome, 8); b.lamp([x, deck + 9, half - 1.2], 3, '#ffe9bd'); } });
  b.fine(() => b.mirrored(() => {
    for (const x of [-88, -60, -30, 84]) { b.rod(0.34, 1, [x, sheer(x) + 0.5, x > 0 ? 6 : 12.6], 'y', iron, steel, 10); b.rod(0.34, 1, [x + 1.5, sheer(x) + 0.5, x > 0 ? 5.6 : 12.6], 'y', iron, steel, 10); }
    for (let x = -90; x < -10; x += 11) b.place([x, deck + 0.75, half - 0.16], {}, () => b.turned([[0.36, -0.09], [0.56, -0.11], [0.62, 0], [0.56, 0.11], [0.36, 0.09]], [0, 0, 0], '#e2552f', plastic, 14));
  }));
}

/** Where a vehicle stands on the open deck. `x` is its middle. */
export interface Stand { x: number; z: number }
const stands: readonly Stand[] = [-22, -44, -66, -85].flatMap((x, row) => [0, 1, 2, 3, 4].map((i) => ({ x: x - (i % 2) * 1.3, z: (i - 2) * lane, row }))).filter(({ row, z }) => row < 3 || Math.abs(z) < 6);
/** At the left side, where one sees it over the rail from the first moment. */
export const ownStand: Stand = { x: -44, z: 2 * lane };

/** Others that cross the sea too, always the same ones on one crossing. Not all places are taken. */
export function othersOn(crossing: number, count: number): { at: Stand; vehicle: Vehicle; trailer: Vehicle }[] {
  const models = ['regional', 'longhaul', 'heavy', 'city', 'bozena'] as const;
  const colours = ['#c9402f', '#2f6fb0', '#3f8f5a', '#e6e9ea', '#d8b23a', '#7a4b8c', '#39444e'];
  const pick = <T,>(list: readonly T[], i: number, of: number): T => list[Math.floor(chance(crossing, i, of) * list.length)]!;
  return stands.filter((s) => s.x !== ownStand.x - 1.3 && (s.x !== ownStand.x || s.z !== ownStand.z))
    .map((at, i) => ({ at, luck: chance(crossing, i, 301) })).toSorted((a, b) => a.luck - b.luck).slice(0, count)
    .map(({ at }, i) => {
      const vehicle: Vehicle = { model: pick(models, i, 302), plate: inventedPlate(pick(['FI', 'DE', 'PL', 'CZ'] as const, i, 303) as never, Math.floor(chance(crossing, i, 304) * 9999)), paint: { main: pick(colours, i, 305) } };
      return { at, vehicle, trailer: trailerLike(pick(['curtain', 'reefer', 'container', 'curtain'] as const, i, 306), vehicle) };
    });
}

export function createFerry(name: string, line: string): Model {
  const b = new Kit();
  b.coats[0] = { main: white, second: gold, scheme: 'plain', rims: '#000000', area: [-98, 0, 196, 20] };
  b.part('body', () => addFerry(b, name, line));
  b.paintFaces();
  return new Model(b, [{ model: 'bozena' }]);
}

/** A lighthouse on its own rock. Nothing else of the land is ever in sight. */
export function createLighthouse(): Model {
  const b = new Kit();
  b.coats[0] = { main: white, second: '#c9402f', scheme: 'plain', rims: '#000000', area: [-20, 0, 40, 40] };
  b.part('body', () => {
    for (const [x, z, w, h, t] of [[0, 0, 34, 5, 12], [12, 6, 20, 3.4, 40], [-13, -5, 22, 3, 70], [4, -11, 16, 2.4, 25]] as const) b.ball([w, h * 2, w * 0.72], [x, -0.6, z], '#767b78', { gloss: 0.1 }, { y: t }, 7);
    for (let i = 0; i < 5; i++) b.rod(3.6 - i * 0.3, 5, [0, 6.2 + i * 5, 0], 'y', i % 2 ? '#c9402f' : white, gloss, 22, 3.3 - i * 0.3);
    b.rod(3.3, 0.5, [0, 29, 0], 'y', dark, steel, 22);
    b.rod(1.8, 3, [0, 30.8, 0], 'y', '#fff3cf', { gloss: 1, glow: '#ffe9a8', glowPower: 1 }, 16);
    b.rod(2.2, 1.7, [0, 33.1, 0], 'y', '#c9402f', gloss, 22, 0.3);
    b.fine(() => b.pipe(Array.from({ length: 13 }, (_, i): Vec => [Math.cos((i / 12) * Math.PI * 2) * 3.1, 30.2, Math.sin((i / 12) * Math.PI * 2) * 3.1]), 0.05, bright, chrome, 5));
    b.block([7, 4, 6], [-10, 3, -3], white, gloss, 0.1);
    b.place([-10, 7, -3], {}, () => b.profile([[-4, 0], [4, 0], [0, 3]], 6.6, '#a5483a', gloss));
    b.lamp([0, 30.8, 0], 11, '#fff0b8');
  });
  b.paintFaces();
  return new Model(b, [{ model: 'bozena' }]);
}
