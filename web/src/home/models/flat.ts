import { Color, type Group } from 'three';
import { Builder, type Point, type Vec } from '../../yard/models/kit';
import { matt } from '../../yard/models/props';
import { flat } from '../size';
import { firstLook, type HomeLook, type HomeSlot, type Memories, type ThingId } from '../decor/catalogue';
import { type Sky, usualSky } from '../daylight';

// The small flat of the player: a living room with a kitchen corner, and a bedroom. It is open at the front and above, as a doll's house is.
// X goes from left to right, the front is at 0 along Z, and the rooms lie behind it. All in metres.

export { flat };
const right = flat.living + flat.wall + flat.bedroom;
const back = -flat.deep;
/** From left to right and from below to above. */
const windows = { living: [4.3, 5.6], bedroom: [7.6, 9.0], low: 0.95, high: 2.2 } as const;

const wood = { gloss: 0.25 };
const silk = { gloss: 0.4 };
const shiny = { gloss: 0.7, metal: 0.4 };
const cloth = { gloss: 0.05 };
const glow = (colour: string, power = 0.9) => ({ gloss: 0.5, glow: colour, glowPower: power });
const [oak, pine, dark, cream] = ['#a9713f', '#d9b57e', '#2f3943', '#efe6d3'];

const wallPaint: Record<string, string> = { 'walls-white': '#ece7dc', 'walls-yellow': '#ecd394', 'walls-blue': '#a9c3d1', 'walls-green': '#b3c3a2', 'walls-stripes': '#e9dcc3' };

function addFloor(b: Builder, id: ThingId): void {
  b.block([right + 0.5, 0.24, flat.deep + 0.42], [right / 2, -0.26, back / 2 - 0.02], '#8a8f8c', matt, 0.03);
  const base = { 'floor-lino': '#9fa892', 'floor-boards': '#c79a62', 'floor-oak': '#7d5232' }[id as 'floor-lino'] ?? '#9fa892';
  b.box([right, 0.03, flat.deep], [right / 2, -0.03, back / 2], base, wood);
  if (id === 'floor-lino') for (let x = 0.6, i = 0; x < right; x += 0.6, i++) for (let z = -0.3 - (i % 2) * 0.6; z > back; z -= 1.2) b.box([0.58, 0.004, 0.58], [x - 0.3, 0, z], '#8d977f', wood);
  if (id === 'floor-boards') for (let z = -0.2, i = 0; z > back; z -= 0.2, i++) { b.box([right, 0.004, 0.012], [right / 2, 0, z], '#93693c', wood); for (let x = 1 + (i % 3) * 0.7; x < right; x += 2.1) b.box([0.012, 0.004, 0.2], [x, 0, z + 0.1], '#93693c', wood); }
  if (id === 'floor-oak') for (let x = 0.25, i = 0; x < right + 0.2; x += 0.34, i++) for (let z = -0.1; z > back - 0.1; z -= 0.17) if (x > 0.16 && x < right - 0.16 && z > back + 0.16 && z < -0.16) b.box([0.36, 0.005, 0.085], [x, 0, z], (i + Math.round(z * 6)) % 3 ? '#8f6140' : '#6c4629', wood, { y: i % 2 ? 45 : -45 });
}

/** A wall along X with an opening for a window. */
function addBackWall(b: Builder, [from, to]: Point, [a, c]: readonly [number, number], id: ThingId, sky: Sky): void {
  const [paint, t, z] = [wallPaint[id] ?? cream, flat.wall, back - flat.wall / 2];
  const piece = (x0: number, x1: number, y0: number, y1: number) => b.box([x1 - x0, y1 - y0, t], [(x0 + x1) / 2, y0, z], paint, matt);
  piece(from, a, 0, flat.high); piece(c, to, 0, flat.high); piece(a, c, 0, windows.low); piece(a, c, windows.high, flat.high);
  if (id === 'walls-stripes') for (let x = from + 0.14; x < to; x += 0.28) for (const [y0, y1] of x > a - 0.05 && x < c + 0.05 ? [[0, windows.low], [windows.high, flat.high]] as const : [[0, flat.high]] as const) b.box([0.09, y1 - y0, 0.006], [x, y0, back + 0.003], '#c9a779', matt);
  b.box([to - from, 0.09, 0.02], [(from + to) / 2, 0, back + 0.01], '#f6f1e6', silk);
  // The window, with the light of the day behind it
  const [w, h, x] = [c - a, windows.high - windows.low, (a + c) / 2];
  const [low, high] = sky.map((c) => new Color(c)) as [Color, Color];
  for (let i = 0; i < 6; i++) { const colour = `#${low.clone().lerp(high, i / 5).getHexString()}`; b.box([w, h / 6, 0.02], [x, windows.low + (h * i) / 6, z - 0.03], colour, glow(colour, 0.55)); }
  for (const [sx, sy, px, py] of [[w + 0.1, 0.07, x, windows.low - 0.04], [w + 0.1, 0.07, x, windows.high - 0.03], [0.07, h, a, windows.low], [0.07, h, c, windows.low], [0.05, h, x, windows.low], [w, 0.04, x, windows.low + h * 0.68]] as const) b.box([sx, sy, 0.1], [px, py, back + 0.0], '#fbf8f0', silk);
}

/** What belongs to the flat and stands in its rooms: the heating, the window boards and the door. */
function addFixtures(b: Builder): void {
  for (const [a, c] of [windows.living, windows.bedroom]) { const [w, x] = [c - a, (a + c) / 2];
  b.block([w + 0.24, 0.05, 0.14], [x, windows.low - 0.07, back + 0.07], '#fbf8f0', silk, 0.015);
  b.block([w * 0.72, 0.52, 0.09], [x, 0.16, back + 0.1], '#f4f1e9', silk, 0.02);
  for (let i = -4; i <= 4; i++) b.box([0.03, 0.46, 0.1], [x + i * w * 0.08, 0.19, back + 0.11], '#dedad0', silk);
  }
  // The door lies open at the wall of the bedroom, where it hides nothing.
  b.place([flat.living + flat.wall + 0.05, 0, -1.56], { y: -4 }, () => { b.block([0.04, 2.0, 0.92], [0, 0.02, -0.46], '#e6dcc6', silk, 0.01); for (const y of [0.25, 1.15]) b.block([0.055, 0.68, 0.6], [0, y, -0.46], '#d8ccb2', silk, 0.02); b.rod(0.025, 0.14, [0, 1.02, -0.82], 'x', '#c9a24a', shiny, 8); });
}

function addWalls(b: Builder, living: ThingId, bedroom: ThingId, sky: Sky): void {
  const [inner, t] = [flat.living + flat.wall / 2, flat.wall];
  addBackWall(b, [-t, inner], windows.living, living, sky);
  addBackWall(b, [inner, right + t], windows.bedroom, bedroom, sky);
  b.box([t, flat.high, flat.deep], [-t / 2, 0, back / 2], wallPaint[living] ?? cream, matt);
  // Only low at the right, so that one sees the bedroom
  b.box([t, 1.0, flat.deep], [right + t / 2, 0, back / 2], wallPaint[bedroom] ?? cream, matt); b.box([t + 0.04, 0.04, flat.deep], [right + t / 2, 1.0, back / 2], '#fbf8f0', silk);
  // Between the rooms, with the door near the front
  for (const [side, id] of [[-1, living], [1, bedroom]] as const) { b.box([t / 2, flat.high, 3.05], [inner + (side * t) / 4, 0, back + 1.525], wallPaint[id] ?? cream, matt); b.box([t / 2, flat.high - 2.05, flat.deep - 3.05], [inner + (side * t) / 4, 2.05, back + 3.05 + (flat.deep - 3.05) / 2], wallPaint[id] ?? cream, matt); }
  for (const [side, id] of [[-1, living], [1, bedroom]] as const) b.box([t / 2, 2.05, 0.5], [inner + (side * t) / 4, 0, -0.25], wallPaint[id] ?? cream, matt);
  // The wallpaper goes round the corner, above the door, too.
  const stripes = (x: number, high: number, from: number) => { for (let z = back + 0.14; z < -0.05; z += 0.28) { const low = z > -1.6 && z < -0.45 ? from : 0; if (high > low) b.box([0.006, high - low, 0.09], [x, low, z], '#c9a779', matt); } };
  if (living === 'walls-stripes') { stripes(0.003, flat.high, 0); stripes(flat.living - 0.003, flat.high, 2.14); }
  if (bedroom === 'walls-stripes') { stripes(flat.living + t + 0.003, flat.high, 2.14); stripes(right - 0.003, 1.0, 0); }
  b.box([t + 0.05, 2.08, 0.07], [inner, 0, back + 3.08], '#fbf8f0', silk); b.box([t + 0.05, 2.08, 0.07], [inner, 0, -0.5], '#fbf8f0', silk); b.box([t + 0.05, 0.07, 1.06], [inner, 2.05, -1.02], '#fbf8f0', silk);
  for (const [w, d, x, z] of [[right + 2 * t, t, right / 2, back - t / 2], [t, flat.deep, -t / 2, back / 2]] as const) b.box([w + 0.02, 0.03, d + 0.02], [x, flat.high, z], '#5b646b', matt);
}

const chair = (b: Builder, x: number, z: number, turn: number, colour = oak) => b.place([x, 0, z], { y: turn }, () => {
  b.block([0.42, 0.04, 0.42], [0, 0.44, 0], colour, wood, 0.012); b.block([0.4, 0.3, 0.035], [0, 0.62, -0.19], colour, wood, 0.012);
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) b.box([0.035, sz < 0 ? 0.9 : 0.44, 0.035], [sx * 0.18, 0, sz * 0.18], colour, wood);
});
const book = (b: Builder, [x, y, z]: Vec, i: number, tall = 0.22) => b.box([0.035, tall - (i % 3) * 0.025, 0.15], [x, y, z], ['#b0413e', '#2f6f8f', '#d9a441', '#5f7d4f', '#6b5b95', '#c9c2b0'][i % 6]!, cloth);
/** Something green in a pot. */
const leaves = (b: Builder, [x, y, z]: Vec, r: number, colour: string, count = 7) => { for (let i = 0; i < count; i++) { const a = i * 2.4; b.ball([r, r * 0.85, r], [x + Math.cos(a) * r * 0.55 * (i ? 1 : 0), y + (i / count) * r * 1.2, z + Math.sin(a) * r * 0.55 * (i ? 1 : 0)], colour, cloth, i * 40); } };

/** Each thing stands at its own place. Its middle is the origin, and its front looks along Z. */
const things: Partial<Record<ThingId, (b: Builder, memories: Memories) => void>> = {
  'kitchen-plate': (b) => { b.block([0.62, 0.86, 0.58], [-0.55, 0, 0.02], '#eceff0', silk, 0.04); b.box([0.03, 0.3, 0.03], [-0.3, 0.45, 0.32], '#9aa4aa', shiny); b.block([0.9, 0.05, 0.56], [0.3, 0.82, 0], pine, wood, 0.01); for (const [x, z] of [[-0.1, 0.22], [0.7, 0.22], [-0.1, -0.22], [0.7, -0.22]] as const) b.box([0.05, 0.82, 0.05], [x, 0, z], pine, wood); b.block([0.5, 0.07, 0.34], [0.34, 0.87, 0.02], '#dfe3e4', silk, 0.02); for (const x of [0.22, 0.46]) b.rod(0.085, 0.02, [x, 0.95, 0.02], 'y', '#2b3137', matt, 16); b.rod(0.09, 0.13, [0.46, 1.02, 0.02], 'y', '#c9402f', silk, 16); b.block([0.5, 0.3, 0.3], [0.3, 0.05, 0], '#b98146', matt, 0.02); },
  'kitchen-simple': (b) => kitchen(b, 1.9, '#f1eee6', '#8b9298', 1), 'kitchen-wood': (b) => kitchen(b, 1.9, '#b98a55', '#39444e', 2), 'kitchen-large': (b) => { kitchen(b, 1.9, '#3f5d57', '#e8dfca', 3); b.rod(0.035, 1.5, [0.1, 1.72, 0.02], 'x', '#c9a24a', shiny, 8); for (let i = 0; i < 5; i++) { b.box([0.01, 0.12, 0.01], [-0.5 + i * 0.28, 1.6, 0.02], '#c9a24a', shiny); b.rod(0.07 + (i % 2) * 0.025, 0.05, [-0.5 + i * 0.28, 1.55, 0.02], 'y', i % 2 ? '#b5673a' : '#c98a4a', shiny, 14); } },
  'table-crate': (b) => { b.block([0.8, 0.5, 0.6], [0, 0, 0], '#b98146', matt, 0.02); for (const y of [0.04, 0.22, 0.4]) b.box([0.82, 0.07, 0.62], [0, y, 0], '#cf9a5c', matt); b.block([0.34, 0.4, 0.34], [-0.75, 0, 0.1], '#3f7f8f', silk, 0.03); b.block([0.34, 0.4, 0.34], [0.72, 0, 0.16], '#c98a3a', silk, 0.03); cup(b, [0.12, 0.5, 0.06], '#c9402f'); },
  'table-round': (b) => { b.rod(0.48, 0.04, [0, 0.74, 0], 'y', pine, wood, 26); b.rod(0.05, 0.72, [0, 0.36, 0], 'y', dark, silk, 10); b.rod(0.26, 0.03, [0, 0.02, 0], 'y', dark, silk, 20); chair(b, -0.72, 0.05, 90); chair(b, 0.72, 0.05, -90); cup(b, [0.14, 0.76, 0.12], '#2f6f8f'); cup(b, [-0.18, 0.76, 0.02], '#d9a441'); },
  'table-oak': (b) => { b.block([1.5, 0.06, 0.82], [0, 0.72, 0], oak, wood, 0.02); for (const [x, z] of [[-0.66, 0.33], [0.66, 0.33], [-0.66, -0.33], [0.66, -0.33]] as const) b.block([0.08, 0.72, 0.08], [x, 0, z], '#8a5930', wood, 0.01); for (const [x, z, t] of [[-0.4, 0.62, 180], [0.4, 0.62, 180], [-0.4, -0.6, 0], [0.4, -0.6, 0]] as const) chair(b, x, z, t, '#8a5930'); b.rod(0.15, 0.05, [0, 0.81, 0], 'y', '#dfe7ea', silk, 18); for (const [x, c] of [[-0.05, '#d9542f'], [0.05, '#e0b02e'], [0, '#8fae3f']] as const) b.ball([0.08, 0.08, 0.08], [x, 0.87, x ? 0.03 : -0.05], c, silk); cup(b, [0.45, 0.78, 0.1], '#c9402f'); cup(b, [-0.45, 0.78, -0.1], '#2f6f8f'); },
  'sofa-chair': (b) => { b.block([0.86, 0.3, 0.8], [0, 0.12, 0], '#7b4a34', cloth, 0.06); b.block([0.6, 0.16, 0.6], [0, 0.38, 0.08], '#93593d', cloth, 0.06); b.block([0.84, 0.66, 0.2], [0, 0.36, -0.32], '#7b4a34', cloth, 0.08, { x: -8 }); for (const s of [-1, 1]) { b.block([0.17, 0.34, 0.74], [s * 0.38, 0.34, 0.03], '#7b4a34', cloth, 0.07); b.ball([0.5, 0.34, 0.1], [s * 0.38, 0.95, -0.36], '#7b4a34', cloth); } b.block([0.44, 0.03, 0.3], [0.05, 0.55, 0.1], '#d8b25a', cloth, 0.01, { y: 12 }); },
  'sofa-two': (b) => sofa(b, 1.66, '#4f7387', '#5f879c'), 'sofa-corner': (b) => { sofa(b, 2.2, '#8a8f86', '#a3a89e'); b.place([-0.71, 0, 0.78], {}, () => { b.block([0.78, 0.28, 0.9], [0, 0.1, 0], '#8a8f86', cloth, 0.05); b.block([0.72, 0.16, 0.86], [0, 0.36, 0], '#a3a89e', cloth, 0.06); }); b.block([0.38, 0.34, 0.14], [0.7, 0.5, 0.0], '#d9a441', cloth, 0.06, { x: -14, z: 8 }); b.block([0.38, 0.34, 0.14], [-0.15, 0.5, 0.0], '#b0413e', cloth, 0.06, { x: -14, z: -6 }); },
  'music-radio': (b) => { stand(b); b.block([0.44, 0.27, 0.2], [0, 0.52, 0], '#8a5a34', wood, 0.05); b.box([0.24, 0.18, 0.01], [-0.06, 0.56, 0.104], '#d8c69a', cloth); b.rod(0.03, 0.02, [0.14, 0.7, 0.108], 'z', '#e6c66a', shiny, 12); b.rod(0.03, 0.02, [0.14, 0.6, 0.108], 'z', '#e6c66a', shiny, 12); b.bar([0.18, 0.78, -0.05], [0.34, 1.16, -0.1], 0.01, '#c9d1d6', shiny); },
  'music-records': (b) => { b.block([0.9, 0.56, 0.42], [0, 0, 0], oak, wood, 0.02); for (let i = 0; i < 16; i++) b.box([0.022, 0.3, 0.3], [-0.36 + i * 0.03, 0.06, 0.07], ['#b0413e', '#e0b02e', '#2f6f8f', '#ece7dc', '#5f7d4f'][i % 5]!, cloth); b.block([0.44, 0.09, 0.34], [-0.16, 0.56, 0], dark, silk, 0.02); b.rod(0.145, 0.015, [-0.19, 0.66, 0], 'y', '#101316', silk, 24); b.rod(0.05, 0.02, [-0.19, 0.667, 0], 'y', '#c9402f', silk, 14); b.bar([0.02, 0.68, -0.12], [-0.1, 0.675, 0.03], 0.012, '#c9d1d6', shiny); b.block([0.22, 0.34, 0.24], [0.3, 0.56, 0], '#5b3b26', wood, 0.02); b.rod(0.07, 0.01, [0.3, 0.68, 0.122], 'z', '#20262c', matt, 16); b.rod(0.035, 0.01, [0.3, 0.82, 0.122], 'z', '#20262c', matt, 12); },
  'music-stove': (b) => { b.block([0.56, 0.74, 0.44], [0, 0.12, 0], '#2b3137', silk, 0.04); b.box([0.36, 0.34, 0.02], [0, 0.34, 0.225], '#ff9a3c', glow('#ff8a2a', 1.3)); for (const x of [-0.1, 0.03, 0.12]) b.ball([0.09, 0.16, 0.03], [x, 0.44, 0.24], '#ffd36a', glow('#ffcf5a', 1.5)); b.box([0.4, 0.03, 0.03], [0, 0.33, 0.24], '#171b1f', silk); for (const [x, z] of [[-0.2, 0.15], [0.2, 0.15], [-0.2, -0.15], [0.2, -0.15]] as const) b.box([0.05, 0.12, 0.05], [x, 0, z], '#171b1f', silk); b.rod(0.06, 0.42, [0, 1.05, -0.06], 'y', '#20262c', silk, 14); b.rod(0.06, 0.34, [0, 1.22, -0.17], 'z', '#20262c', silk, 14); b.rod(0.1, 0.02, [0, 1.22, -0.33], 'z', '#39424c', silk, 16); b.lamp([0, 0.5, 0.4], 1.3, '#ffae5a'); b.lightOnGround([0, 0.7], [1.9, 1.5], '#ffae5a', 0.9, 0.012); for (let i = 0; i < 6; i++) b.rod(0.055, 0.34, [0.4 + (i % 3) * 0.1, 0.06 + Math.floor(i / 3) * 0.1, 0], 'z', '#a5733f', matt, 8); },
  'desk-board': (b, m) => { b.block([1.3, 0.035, 0.6], [0, 0.73, 0], pine, wood, 0.01); for (const s of [-1, 1]) for (const z of [-1, 1]) b.bar([s * 0.5, 0.73, 0], [s * 0.5, 0.012, z * 0.24], 0.04, '#b98a55', wood); chair(b, 0.05, 0.62, 180); papers(b, m.letters); },
  'desk-wood': (b, m) => { b.block([1.3, 0.05, 0.64], [0, 0.73, 0], oak, wood, 0.015); b.block([0.4, 0.68, 0.58], [0.42, 0.04, 0], '#8a5930', wood, 0.015); for (const y of [0.1, 0.32, 0.53]) { b.block([0.34, 0.18, 0.02], [0.42, y, 0.3], oak, wood, 0.01); b.rod(0.018, 0.03, [0.42, y + 0.09, 0.32], 'z', '#c9a24a', shiny, 8); } for (const z of [-0.26, 0.26]) b.box([0.06, 0.73, 0.06], [-0.58, 0, z], '#8a5930', wood); chair(b, -0.16, 0.66, 180, '#8a5930'); papers(b, m.letters); for (let i = 0; i < 5; i++) book(b, [0.06 + i * 0.038, 0.78, -0.2], i); deskLamp(b, [0.5, 0.78, -0.16]); },
  'desk-office': (b, m) => { b.block([1.42, 0.05, 0.68], [0, 0.73, 0], '#e9e4d8', silk, 0.015); for (const s of [-1, 1]) { b.block([0.06, 0.73, 0.6], [s * 0.62, 0, 0], dark, silk, 0.01); } for (const [x, t] of [[-0.3, 10], [0.28, -10]] as const) b.place([x, 0.78, -0.16], { y: t }, () => { b.box([0.04, 0.14, 0.04], [0, 0, 0], dark, silk); b.block([0.54, 0.34, 0.025], [0, 0.12, 0], '#171b1f', silk, 0.01); b.box([0.5, 0.3, 0.006], [0, 0.14, 0.015], '#23405a', glow('#2f6f9f', 0.9)); for (let i = 0; i < 3; i++) b.box([0.26 - i * 0.06, 0.02, 0.008], [-0.08, 0.38 - i * 0.07, 0.018], '#ffd36a', glow('#ffd36a', 0.8)); }); b.block([0.42, 0.02, 0.14], [0, 0.78, 0.12], dark, silk, 0.005); b.rod(0.26, 0.05, [0, 0.06, 0.66], 'y', dark, silk, 14); b.rod(0.03, 0.4, [0, 0.25, 0.66], 'y', '#8b959d', shiny, 8); b.block([0.48, 0.1, 0.46], [0, 0.43, 0.66], '#c9402f', cloth, 0.04); b.block([0.44, 0.56, 0.09], [0, 0.58, 0.9], '#c9402f', cloth, 0.04, { x: 8 }); papers(b, m.letters); deskLamp(b, [0.6, 0.78, 0.1]); },
  'rug-round': (b) => { b.rod(1.02, 0.014, [0, 0.01, 0], 'y', '#c9762f', cloth, 32); b.rod(0.82, 0.016, [0, 0.012, 0], 'y', '#eadbb8', cloth, 32); b.rod(0.5, 0.018, [0, 0.014, 0], 'y', '#8c4a36', cloth, 28); },
  'rug-stripes': (b) => { b.box([2.1, 0.014, 1.36], [0, 0.003, 0], '#e6dcc4', cloth); for (let i = -4; i <= 4; i++) b.box([0.09, 0.016, 1.36], [i * 0.23, 0.004, 0], i % 2 ? '#3f6f78' : '#b0553a', cloth); for (const s of [-1, 1]) for (let i = 0; i < 12; i++) b.box([0.08, 0.008, 0.014], [s * 1.08, 0.003, -0.62 + i * 0.113], '#e6dcc4', cloth); },
  'rug-road': (b) => { b.box([2.1, 0.014, 1.36], [0, 0.003, 0], '#7fa35c', cloth); b.box([2.1, 0.016, 0.24], [0, 0.004, 0.24], '#5a6268', cloth); b.box([0.24, 0.016, 1.36], [-0.5, 0.0045, 0], '#5a6268', cloth); for (let x = -0.96; x < 1; x += 0.24) b.box([0.11, 0.018, 0.02], [x, 0.0045, 0.24], '#f4f1e6', cloth); for (let z = -0.6; z < 0.7; z += 0.24) b.box([0.02, 0.018, 0.11], [-0.5, 0.005, z], '#f4f1e6', cloth); b.rod(0.22, 0.016, [0.5, 0.012, -0.28], 'y', '#5b9bb8', cloth, 20); for (const [x, z, c] of [[0.1, -0.4, '#c9402f'], [0.9, -0.1, '#e0b02e'], [-0.85, -0.4, '#c9402f']] as const) b.box([0.16, 0.018, 0.13], [x, 0.004, z], c, cloth); },
  'picture-mountain': (b) => frame(b, 0.92, 0.62, () => { b.box([0.84, 0.54, 0.008], [0, 0, 0], '#e8a468', cloth); b.profile([[-0.42, 0], [-0.16, 0.34], [-0.02, 0.2], [0.14, 0.42], [0.42, 0]], 0.012, '#4f5d78', cloth, 0, 0.004); b.profile([[0.05, 0.3], [0.14, 0.42], [0.22, 0.3], [0.14, 0.33]], 0.014, '#f6efe4', cloth, 0, 0.005); b.box([0.84, 0.1, 0.014], [0, 0, 0.005], '#35563f', cloth); b.rod(0.05, 0.012, [-0.24, 0.43, 0.004], 'z', '#fbe3a0', cloth, 16); }),
  'picture-clock': (b) => { b.rod(0.33, 0.07, [0, 0.3, 0.03], 'z', dark, silk, 30); b.rod(0.29, 0.02, [0, 0.3, 0.07], 'z', '#f8f6ee', silk, 30); for (let i = 0; i < 12; i++) { const a = (i * Math.PI) / 6; b.box([0.018, i % 3 ? 0.04 : 0.07, 0.006], [Math.sin(a) * 0.24, 0.3 + Math.cos(a) * 0.24 - (i % 3 ? 0.02 : 0.035), 0.083], dark, matt, { z: (-i * 30) }); } b.bar([0, 0.3, 0.088], [0.1, 0.42, 0.088], 0.02, dark, matt); b.bar([0, 0.3, 0.09], [-0.03, 0.52, 0.09], 0.014, dark, matt); b.bar([0, 0.3, 0.092], [-0.17, 0.2, 0.092], 0.007, '#c9402f', matt); },
  'picture-postcards': (b, { postcards }) => frame(b, 1.2, 0.72, () => { b.box([1.12, 0.64, 0.01], [0, 0, 0], '#c79a62', cloth); const tones = [['#8fc3dd', '#5f8f4f'], ['#e8a468', '#4f5d78'], ['#a9d0e0', '#d9c48a'], ['#c9dbe6', '#b0413e'], ['#f0cf8a', '#3f6f78']] as const; for (let i = 0; i < Math.min(12, postcards); i++) b.place([-0.42 + (i % 4) * 0.28, 0.44 - Math.floor(i / 4) * 0.2, 0.012], { z: ((i * 37) % 13) - 6 }, () => { const [sky, land] = tones[i % 5]!; b.box([0.2, 0.14, 0.004], [0, 0, 0], '#fbf8ef', cloth); b.box([0.18, 0.12, 0.006], [0, 0.01, 0], sky, cloth); b.box([0.18, 0.045, 0.008], [0, 0.01, 0], land, cloth); b.rod(0.009, 0.014, [0, 0.13, 0.004], 'z', '#c9402f', silk, 8); }); }),
  'plant-cactus': (b) => { stand(b, 0.3); b.rod(0.09, 0.13, [0, 0.58, 0], 'y', '#b5673a', matt, 12, 0.11); b.rod(0.06, 0.28, [0, 0.77, 0], 'y', '#4f8a55', cloth, 10, 0.05); b.bar([0.05, 0.74, 0], [0.13, 0.76, 0], 0.05, '#4f8a55', cloth); b.bar([0.13, 0.75, 0], [0.13, 0.86, 0], 0.05, '#4f8a55', cloth); b.ball([0.06, 0.05, 0.06], [0, 0.93, 0], '#e58aa0', cloth); },
  'plant-fig': (b) => { b.rod(0.17, 0.32, [0, 0.16, 0], 'y', '#e3ded2', silk, 16, 0.21); b.rod(0.025, 0.8, [0, 0.66, 0], 'y', '#7a5a3a', matt, 8); leaves(b, [0, 1.02, 0], 0.5, '#3f7a45', 9); },
  'plant-lemon': (b) => { b.rod(0.17, 0.32, [0, 0.16, 0], 'y', '#b5673a', matt, 16, 0.21); b.rod(0.025, 0.7, [0, 0.62, 0], 'y', '#7a5a3a', matt, 8); leaves(b, [0, 0.98, 0], 0.46, '#4f8f4a', 9); for (const [x, y, z] of [[0.24, 1.05, 0.16], [-0.22, 1.2, 0.18], [0.02, 1.36, 0.24], [0.2, 1.38, -0.05], [-0.1, 0.98, 0.26]] as const) b.ball([0.08, 0.09, 0.08], [x, y, z], '#f2c92e', silk); },
  'bed-pallets': (b) => { for (const x of [-0.42, 0.42]) for (let i = 0; i < 6; i++) b.box([0.8, 0.14, 0.24], [x, 0, -0.85 + i * 0.34], i % 2 ? '#c79a62' : '#b98a55', matt); b.block([1.0, 0.18, 1.96], [0, 0.14, 0], '#eceae2', cloth, 0.05); b.block([0.96, 0.09, 1.2], [0, 0.3, 0.36], '#6f8c6a', cloth, 0.04); b.block([0.6, 0.1, 0.34], [0, 0.32, -0.74], '#fbf8ef', cloth, 0.05); },
  'bed-simple': (b) => bed(b, 1.06, pine, '#4f7387', 1), 'bed-wide': (b) => bed(b, 1.46, oak, '#b0553a', 2), 'bed-good': (b) => { bed(b, 1.86, '#5b3b26', '#31506b', 2); for (const s of [-1, 1]) { b.block([0.42, 0.42, 0.38], [s * 1.18, 0, -0.84], '#5b3b26', wood, 0.02); b.rod(0.09, 0.14, [s * 1.18, 0.66, -0.84], 'y', '#f6e6bf', glow('#ffdf9a', 1), 14, 0.06); b.rod(0.02, 0.18, [s * 1.18, 0.5, -0.84], 'y', '#c9a24a', shiny, 8); b.lamp([s * 1.18, 0.66, -0.7], 0.7, '#ffdf9a'); } b.block([1.5, 0.4, 0.34], [0, 0, 1.24], '#8a6a4a', cloth, 0.06); },
  'wardrobe-rack': (b) => { for (const s of [-1, 1]) { b.bar([s * 0.5, 0, -0.2], [s * 0.5, 1.6, 0], 0.03, '#8b959d', shiny); b.bar([s * 0.5, 0, 0.2], [s * 0.5, 1.6, 0], 0.03, '#8b959d', shiny); } b.rod(0.015, 1.06, [0, 1.6, 0], 'x', '#8b959d', shiny, 8); for (const [i, c] of ['#3f6f78', '#e6dcc4', '#c98a3a', '#39444e', '#b0413e'].entries()) { const x = -0.36 + i * 0.17; b.block([0.05, 0.62 + (i % 2) * 0.16, 0.4], [x, 0.92 - (i % 2) * 0.16, 0], c, cloth, 0.02); b.bar([x, 1.54, -0.12], [x, 1.58, 0], 0.012, '#c9a24a', shiny); } for (const x of [-0.25, 0.05]) b.block([0.12, 0.1, 0.28], [x, 0, 0.02], '#5b3b26', silk, 0.03); },
  'wardrobe-wood': (b) => wardrobe(b, oak, '#8a5930'), 'wardrobe-painted': (b) => { wardrobe(b, '#7f9f9a', '#5f807b'); for (const s of [-1, 1]) for (const y of [0.52, 1.3]) { b.rod(0.05, 0.012, [s * 0.29, y, 0.29], 'z', '#e0b02e', silk, 12); for (let i = 0; i < 6; i++) { const a = (i * Math.PI) / 3; b.ball([0.07, 0.07, 0.02], [s * 0.29 + Math.cos(a) * 0.08, y + Math.sin(a) * 0.08, 0.288], '#f3ead6', cloth); } } },
  'shelf-board': (b, m) => { for (const y of [0, 0.42]) { b.block([1.4, 0.03, 0.22], [0, y, 0.11], pine, wood, 0.008); for (const s of [-0.55, 0.55]) b.box([0.02, 0.1, 0.16], [s, y - 0.1, 0.08], dark, silk); } models(b, m, 1.3, [0.03, 0.45]); },
  'shelf-case': (b, m) => { b.block([1.5, 1.08, 0.3], [0, -0.1, 0.15], '#5b3b26', wood, 0.02); b.box([1.4, 0.98, 0.02], [0, -0.05, 0.29], '#3f4a50', matt); for (const y of [-0.05, 0.28, 0.61]) b.box([1.4, 0.02, 0.26], [0, y, 0.17], '#8a5930', wood); b.box([1.42, 0.015, 0.02], [0, 0.94, 0.31], '#fff0c8', glow('#ffe7b0', 1.1)); models(b, m, 1.3, [-0.03, 0.3, 0.63], 0.31); },
  'curtains-plain': (b) => curtains(b, '#efe6d0'), 'curtains-red': (b) => curtains(b, '#b0413e'),
  'basket-plain': (b) => { b.rod(0.36, 0.14, [0, 0.07, 0], 'y', '#a9713f', matt, 20, 0.4); b.rod(0.31, 0.1, [0, 0.11, 0], 'y', '#8c4a36', cloth, 20); b.ball([0.13, 0.13, 0.13], [0.52, 0.065, 0.2], '#c9402f', silk); },
};

function cup(b: Builder, [x, y, z]: Vec, colour: string): void { b.rod(0.04, 0.08, [x, y + 0.04, z], 'y', colour, silk, 12); b.box([0.03, 0.045, 0.012], [x + 0.05, y + 0.02, z], colour, silk); }
function stand(b: Builder, wide = 0.5): void { b.block([wide, 0.03, 0.34], [0, 0.49, 0], oak, wood, 0.008); for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) b.bar([x * wide * 0.36, 0.49, z * 0.11], [x * wide * 0.44, 0, z * 0.15], 0.03, '#8a5930', wood); }
function frame(b: Builder, w: number, h: number, inside: () => void): void { b.box([w, h, 0.03], [0, 0, 0.015], '#6b4a30', wood); b.place([0, 0.04, 0.034], {}, inside); }
function papers(b: Builder, letters: number): void {
  for (let i = 0; i < Math.min(5, letters); i++) b.place([-0.42 + i * 0.035, 0.785 + i * 0.006, 0.08 - i * 0.02], { y: i * 17 - 20 }, () => { b.box([0.22, 0.006, 0.15], [0, 0, 0], '#f3ead2', cloth); b.rod(0.016, 0.008, [0, 0.007, 0], 'y', '#b0413e', silk, 10); });
}
function deskLamp(b: Builder, [x, y, z]: Vec): void { b.rod(0.08, 0.02, [x, y + 0.01, z], 'y', '#3f7f6a', silk, 14); b.bar([x, y, z], [x + 0.04, y + 0.3, z - 0.06], 0.018, '#c9a24a', shiny); b.bar([x + 0.04, y + 0.3, z - 0.06], [x - 0.12, y + 0.42, z + 0.02], 0.018, '#c9a24a', shiny); b.rod(0.09, 0.09, [x - 0.14, y + 0.38, z + 0.03], 'y', '#3f7f6a', silk, 14, 0.04); b.rod(0.06, 0.01, [x - 0.14, y + 0.335, z + 0.03], 'y', '#fff0c8', glow('#ffe7b0', 1.3), 12); b.lamp([x - 0.14, y + 0.3, z + 0.05], 0.6, '#ffe2a8'); }
function kitchen(b: Builder, wide: number, front: string, top: string, level: 1 | 2 | 3): void {
  b.block([wide, 0.84, 0.58], [0, 0.04, 0], front, silk, 0.012); b.block([wide + 0.04, 0.05, 0.64], [0, 0.88, 0.01], top, silk, 0.012);
  const doors = 4; const w = wide / doors;
  for (let i = 0; i < doors; i++) { const x = -wide / 2 + w * (i + 0.5); if (i === 2) { b.block([w - 0.03, 0.5, 0.02], [x, 0.22, 0.295], '#20262c', silk, 0.01); b.box([w - 0.12, 0.28, 0.008], [x, 0.3, 0.308], '#3a2a1c', glow('#ff9a3c', level > 1 ? 0.35 : 0.1)); b.rod(0.012, w - 0.1, [x, 0.68, 0.32], 'x', '#c9d1d6', shiny, 8); } else { b.block([w - 0.03, 0.72, 0.018], [x, 0.1, 0.296], front, silk, 0.012); b.rod(0.012, 0.12, [x + (i % 2 ? -1 : 1) * (w / 2 - 0.07), 0.66, 0.315], 'y', level === 1 ? '#8b959d' : '#c9a24a', shiny, 8); } }
  for (const [x, z] of [[-0.1, -0.12], [0.1, -0.12], [-0.1, 0.11], [0.1, 0.11]] as const) b.rod(0.075, 0.012, [-wide / 2 + w * 2.5 + x, 0.936, z], 'y', '#171b1f', silk, 16);
  b.block([0.38, 0.02, 0.34], [-wide / 2 + w, 0.925, 0.02], '#aab4ba', shiny, 0.01); b.bar([-wide / 2 + w, 0.93, -0.2], [-wide / 2 + w, 1.16, -0.2], 0.022, '#c9d1d6', shiny); b.bar([-wide / 2 + w, 1.15, -0.2], [-wide / 2 + w, 1.12, -0.03], 0.02, '#c9d1d6', shiny);
  b.rod(0.1, 0.13, [-wide / 2 + w * 2.6, 1.0, 0.1], 'y', level === 3 ? '#c98a4a' : '#c9402f', shiny, 18); b.block([0.66, level > 1 ? 1.86 : 1.5, 0.62], [wide / 2 + 0.36, 0, 0], level === 1 ? '#f4f6f6' : level === 2 ? '#dfe4e4' : front, silk, 0.03); b.rod(0.014, 0.5, [wide / 2 + 0.1, 1.05, 0.33], 'y', '#8b959d', shiny, 8);
  if (level > 1) { b.block([wide * 0.5, 0.56, 0.32], [-wide * 0.25 - 0.02, 1.52, -0.14], front, silk, 0.012); b.box([0.012, 0.5, 0.01], [-wide * 0.25 - 0.02, 1.55, 0.024], dark, matt); for (let i = 0; i < 5; i++) b.rod(0.035, 0.11, [0.16 + i * 0.1, 1.0, -0.2], 'y', ['#d9a441', '#b0413e', '#5f7d4f', '#ece7dc', '#8a5a34'][i]!, silk, 10); }
}
function sofa(b: Builder, wide: number, body: string, pillow: string): void {
  b.block([wide, 0.28, 0.86], [0, 0.1, 0], body, cloth, 0.05); b.block([wide, 0.52, 0.22], [0, 0.34, -0.34], body, cloth, 0.07);
  const n = wide > 2 ? 3 : 2; for (let i = 0; i < n; i++) { const w = (wide - 0.32) / n; const x = -wide / 2 + 0.16 + w * (i + 0.5); b.block([w - 0.02, 0.17, 0.66], [x, 0.36, 0.08], pillow, cloth, 0.06); b.block([w - 0.03, 0.36, 0.16], [x, 0.5, -0.2], pillow, cloth, 0.07, { x: -10 }); }
  for (const s of [-1, 1]) b.block([0.18, 0.46, 0.84], [s * (wide / 2 - 0.08), 0.1, 0], body, cloth, 0.07);
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) b.rod(0.025, 0.1, [x * (wide / 2 - 0.1), 0.05, z * 0.34], 'y', '#8a5930', wood, 8);
}
function bed(b: Builder, wide: number, frameColour: string, cover: string, pillows: 1 | 2): void {
  b.block([wide + 0.1, 0.26, 2.1], [0, 0.08, 0], frameColour, wood, 0.03); b.block([wide + 0.12, 0.92, 0.07], [0, 0.08, -1.05], frameColour, wood, 0.03); b.block([wide, 0.22, 2.0], [0, 0.3, 0], '#f3f0e6', cloth, 0.06);
  b.block([wide + 0.06, 0.1, 1.36], [0, 0.46, 0.32], cover, cloth, 0.05); b.block([wide + 0.07, 0.11, 0.22], [0, 0.465, -0.3], '#f3f0e6', cloth, 0.05);
  for (let i = 0; i < pillows; i++) b.block([pillows === 2 ? wide / 2 - 0.1 : 0.66, 0.13, 0.4], [pillows === 2 ? (i - 0.5) * (wide / 2) : 0, 0.5, -0.74], '#fdfbf4', cloth, 0.06, { x: 8 });
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) b.box([0.07, 0.1, 0.07], [x * (wide / 2), 0, z * 0.98], frameColour, wood);
}
function wardrobe(b: Builder, paint: string, line: string): void {
  b.block([1.2, 1.9, 0.56], [0, 0.06, 0], paint, wood, 0.02); b.block([1.3, 0.07, 0.62], [0, 1.94, 0], line, wood, 0.02); b.block([1.24, 0.1, 0.58], [0, 0, 0], line, wood, 0.01);
  for (const s of [-1, 1]) { b.block([0.56, 1.72, 0.02], [s * 0.29, 0.16, 0.28], paint, wood, 0.01); for (const y of [0.24, 1.02]) b.block([0.42, 0.7, 0.012], [s * 0.29, y, 0.292], line, wood, 0.02); b.rod(0.022, 0.035, [s * 0.05, 0.98, 0.31], 'z', '#c9a24a', shiny, 10); }
  b.block([0.6, 0.24, 0.4], [-0.1, 2.01, 0], '#8a4b34', silk, 0.03); for (const x of [-0.26, 0.06]) b.box([0.04, 0.25, 0.41], [x, 2.008, 0], '#d9b98a', silk);
}
/** One on each side of both windows. They are made where the windows are, and not at a place of their own. */
function curtains(b: Builder, colour: string): void {
  for (const [a, c] of [windows.living, windows.bedroom]) { b.rod(0.018, c - a + 0.7, [(a + c) / 2, windows.high + 0.14, back + 0.1], 'x', '#8a5930', wood, 8); for (const [x, s] of [[a - 0.14, 1], [c + 0.14, -1]] as const) for (let i = 0; i < 5; i++) b.block([0.085, 1.38, 0.07], [x + s * (i - 1.5) * 0.07, windows.high - 1.26, back + 0.1 + (i % 2) * 0.03], colour, cloth, 0.03); }
}
/** Small models of what the company has had. */
function models(b: Builder, { models: list }: Memories, wide: number, rows: readonly number[], front = 0.13): void {
  const perRow = 5;
  list.slice(0, rows.length * perRow).forEach(({ kind, main }, i) => b.place([-wide / 2 + (wide / perRow) * ((i % perRow) + 0.5), rows[rows.length - 1 - Math.floor(i / perRow)]!, front], {}, () => {
    const wheel = (x: number) => { for (const z of [-0.035, 0.035]) b.rod(0.014, 0.014, [x, 0.014, z], 'z', '#171b1f', matt, 8); };
    if (kind === 'truck') { b.block([0.045, 0.075, 0.07], [0.075, 0.018, 0], main, silk, 0.008); b.block([0.13, 0.08, 0.07], [-0.025, 0.022, 0], '#eceae2', silk, 0.006); b.box([0.13, 0.015, 0.072], [-0.025, 0.05, 0], main, silk); [-0.07, -0.04, 0.07].forEach(wheel); }
    if (kind === 'van') { b.block([0.12, 0.075, 0.07], [0, 0.016, 0], main, silk, 0.016); b.box([0.03, 0.025, 0.072], [0.036, 0.055, 0], '#1b2a39', shiny); [-0.036, 0.038].forEach(wheel); }
    if (kind === 'car') { b.block([0.11, 0.035, 0.055], [0, 0.014, 0], main, silk, 0.01); b.block([0.06, 0.03, 0.048], [-0.008, 0.046, 0], '#1b2a39', shiny, 0.01); [-0.032, 0.034].forEach(wheel); }
    if (kind === 'train') { b.block([0.2, 0.065, 0.058], [0, 0.022, 0], main, silk, 0.014); b.box([0.2, 0.012, 0.06], [0, 0.045, 0], '#eadfbd', silk); b.box([0.2, 0.01, 0.066], [0, 0, 0], '#6b5a4c', matt); [-0.07, -0.04, 0.04, 0.07].forEach(wheel); }
    if (kind === 'plane') { b.rod(0.006, 0.07, [0, 0.035, 0], 'y', '#8b959d', shiny, 6); b.rod(0.017, 0.19, [0, 0.085, 0], 'x', '#f4f6f6', silk, 12, 0.008); b.box([0.04, 0.006, 0.2], [0.01, 0.095, 0], main, silk); b.box([0.03, 0.045, 0.006], [-0.085, 0.09, 0], main, silk); }
    if (kind === 'boat') { b.profile([[-0.1, 0.035], [0.1, 0.035], [0.078, 0], [-0.09, 0]], 0.05, main, silk, 0.004); b.block([0.035, 0.035, 0.042], [-0.07, 0.035, 0], '#f4f6f6', silk, 0.005); b.box([0.11, 0.014, 0.036], [0.015, 0.034, 0], '#39444e', matt); }
    if (kind === 'ship') {
      b.profile([[-0.1, 0.045], [0.088, 0.045], [0.104, 0.056], [0.08, 0], [-0.09, 0]], 0.056, main, silk, 0.004);
      b.block([0.028, 0.075, 0.05], [-0.076, 0.044, 0], '#f4f6f6', silk, 0.005);
      ['#b3402f', '#3f7d6a', '#c99a2e', '#2f5f93'].forEach((colour, k) => b.box([0.033, 0.02 + (k % 2) * 0.014, 0.046], [-0.038 + k * 0.035, 0.045, 0], colour, silk));
    }
  }));
}

/** Where the letters lie on a table, beside the cups. */
const tableTop: Partial<Record<ThingId, Vec>> = { 'table-crate': [0.2, 0.5, -0.15], 'table-round': [0.25, 0.76, -0.25], 'table-oak': [0.62, 0.78, -0.28] };

/** Where each thing stands, and how it is turned. What hangs on a wall has its own height. */
const spots = {
  kitchen: [1.02, 0, back + 0.34, 0], table: [1.3, 0, -2.0, 0], sofa: [5.05, 0, back + 0.62, 0], music: [3.25, 0, back + 0.34, 0], desk: [flat.living - 0.37, 0, -2.45, -90], 'rug-living': [3.6, 0, -1.9, 0], 'picture-living': [3.3, 1.42, back + 0.01, 0], 'plant-living': [0.58, 0, -0.58, 0], shelf: [0.01, 1.32, -2.1, 90], basket: [2.15, 0, -0.55, 0],
  bed: [8.3, 0, back + 1.28, 0], wardrobe: [right - 0.33, 0, -1.85, -90], 'rug-bedroom': [7.95, 0, -1.06, 0], 'plant-bedroom': [right - 0.58, 0, -0.56, 0],
} as const;
type Spot = keyof typeof spots;
const isSpot = (slot: string): slot is Spot => slot in spots;

function addThing(b: Builder, slot: HomeSlot, id: ThingId, memories: Memories): void {
  const [x, y, z, turn] = isSpot(slot) ? spots[slot] : [0, 0, 0, 0];
  b.place([x, y, z], { y: turn }, () => things[id]?.(b, memories));
}
/** One thing alone at its place, or what belongs to the flat. The tests look with it whether two things go into each other. */
export function createPart(slot: HomeSlot | 'fixtures', id?: ThingId, memories: Memories = { letters: 0, postcards: 0, models: [] }): Group {
  const b = new Builder();
  if (slot === 'fixtures') addFixtures(b); else if (id) addThing(b, slot, id, memories);
  return b.build();
}

/** The whole flat with everything in it. What moves, such as the dog, is not in here. */
export function createFlat(look: HomeLook, memories: Memories, sky: Sky = usualSky): Group {
  const b = new Builder();
  const all: HomeLook = { ...firstLook, ...look };
  addFloor(b, all.floor!);
  addWalls(b, all['walls-living']!, all['walls-bedroom']!, sky);
  addFixtures(b);
  for (const [slot, id] of Object.entries(all) as [HomeSlot, ThingId][]) addThing(b, slot, id, memories);
  // Without a desk, the letters lie on the table.
  const [x, y, z] = tableTop[all.table!] ?? [0, 0, 0];
  if (!all.desk) b.place([spots.table[0] + x, y - 0.782, spots.table[2] + z], {}, () => papers(b, memories.letters));
  for (const x of [2.6, 8.3]) addLamp(b, all.lamp!, x);
  return b.build();
}
function addLamp(b: Builder, id: ThingId, x: number): void {
  // There is no ceiling, so it hangs on a thin line from nowhere, and far behind, where it hides nothing.
  const [z, y] = [-2.3, 2.34];
  b.box([0.01, flat.high + 0.1 - y, 0.01], [x, y, z], '#39424c', matt);
  if (id === 'lamp-bulb') b.ball([0.08, 0.1, 0.08], [x, y - 0.05, z], '#fff3cf', glow('#ffe9b0', 1.5));
  if (id === 'lamp-shade') b.ball([0.4, 0.34, 0.4], [x, y - 0.12, z], '#fbf2dc', glow('#ffeec2', 0.9));
  if (id === 'lamp-headlight') { b.rod(0.19, 0.16, [x, y - 0.06, z], 'y', '#c9d1d6', shiny, 20, 0.09); b.rod(0.165, 0.02, [x, y - 0.145, z], 'y', '#fff3cf', glow('#ffe9b0', 1.4), 20); }
  b.lamp([x, y - 0.15, z], 1.1, '#ffe6ad'); b.lightOnGround([x, z + 0.1], [3.4, 3], '#ffe0a0', 0.5, 0.02);
}
