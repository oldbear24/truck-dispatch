import { chance } from '../ride/path';
import { type Points, thin } from '../ride/tiles';
import { Grid } from './grid';
import { type Colour, hex, parts, shaded, type SolidBuilder } from './solid';
import { type Building, type Ground, grounds, type Tile } from './tile';

// Airports from what the map knows: runways with their names, taxiways, terminals, hangars and towers. All the rest is made up around them:
// concrete beside the buildings, planes that are parked there, and markings.

export interface Runway { points: Points; wide: number; /** Without asphalt, for small planes. */ isGrass: boolean; /** Where it really begins: the place, the direction along the runway, and the number that is painted there. */ ends: { x: number; z: number; dx: number; dz: number; name: string }[] }
export interface Jet { x: number; z: number; /** Where its nose points, against the clock as seen from above, from X. */ turn: number; isSmall: boolean; luck: number }
export interface Airfield { runways: Runway[]; taxiways: Points[]; /** Buildings with concrete around them. */ halls: Building[]; jets: Jet[]; towers: { x: number; z: number }[]; /** 1 where no tree grows, and 2 where there are only small woods and parks, but no single trees in the grass. */ quiet: Grid }

/** What a runway and a taxiway are in the list of what is in the way. Planes may stand on the second one. */
export const [strip, lane] = [4, 5] as const;
const apron = 58;
const mostJets = 48;
const sizes = { large: { long: 38, wide: 35.5 }, small: { long: 23, wide: 24 } } as const;

/** The way from a place to a line, in metres. */
export function farFrom(points: Points, x: number, z: number): number {
  let best = Infinity;
  for (let i = 2; i < points.length; i += 2) {
    const [ax, az, bx, bz] = [points[i - 2]!, points[i - 1]!, points[i]!, points[i + 1]!];
    const [dx, dz] = [bx - ax, bz - az];
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    best = Math.min(best, Math.hypot(ax + dx * t - x, az + dz * t - z));
  }
  return best;
}

/** Of "06/24", the number for somebody who rolls into this direction: in tens of degrees from the north. */
export function nameAt(ref: string, dx: number, dz: number): string {
  const course = ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360;
  const off = (name: string) => { const d = Math.abs(Number.parseInt(name, 10) * 10 - course) % 360; return Math.min(d, 360 - d); };
  const names = ref.split('/').map((n) => n.trim()).filter((n) => /^\d{1,2}[LRC]?$/.test(n));
  if (!names.length) return '';
  const best = names.reduce((a, b) => (off(b) < off(a) ? b : a));
  return off(best) < 40 ? best : '';
}

/** `null` where the tile has no runway. `taken` gets everything that is new here. */
export function createAirfield(tile: Tile, ground: Grid, taken: Grid): Airfield | null {
  const strips = tile.ways.filter((w) => w.kind === 'runway' && !w.isTunnel);
  if (!strips.length) return null;
  const { size } = tile;
  const groundAt = (x: number, z: number): Ground => grounds[ground.at(x, z)]!;
  const taxiways = tile.ways.filter((w) => w.kind === 'taxiway' && !w.isTunnel).map((w) => w.points);
  const tips = strips.flatMap(({ points: p }) => [[p[0]!, p[1]!], [p.at(-2)!, p.at(-1)!]] as const);
  const runways = strips.map(({ points, name = '' }): Runway => {
    const last = points.length - 2;
    const long = lengthOf(points);
    // Some are also an area in the map, which shows how wide they are.
    const spans: number[] = [];
    for (let k = 1; k < 8; k++) {
      const { x, z, dx, dz } = alongAt(points, (long * k) / 8);
      let wide = 0;
      for (const side of [1, -1]) for (let out = 0; out < 45 && groundAt(x - dz * out * side, z + dx * out * side) === 'paved'; out += 1.5) wide += 1.5;
      spans.push(wide);
    }
    const found = spans.toSorted((a, b) => a - b)[3]!;
    const isCut = [0, last].some((i) => points[i]! < 2 || points[i + 1]! < 2 || points[i]! > size - 2 || points[i + 1]! > size - 2);
    // A short one beside a long one is for small planes, and the same is true for a small airfield.
    const isLarge = long > 1300 || isCut || (taxiways.length > 5 && strips.every((other) => lengthOf(other.points) < long * 1.6));
    const wide = found >= 14 ? Math.min(60, Math.max(18, found)) : isLarge ? 45 : 24;
    const ends = [0, last].flatMap((i) => {
      const [x, z] = [points[i]!, points[i + 1]!];
      const near = i ? i - 2 : i + 2;
      const [vx, vz] = [points[near]! - x, points[near + 1]! - z];
      const far = Math.hypot(vx, vz) || 1;
      // It goes on in the next tile, or as another piece in this one.
      if (x < 2 || z < 2 || x > size - 2 || z > size - 2 || tips.filter(([a, b]) => Math.hypot(a - x, b - z) < 25).length > 1) return [];
      return [{ x, z, dx: vx / far, dz: vz / far, name: nameAt(name, vx, vz) }];
    });
    return { points, wide, isGrass: found < 14 && !isLarge, ends };
  });

  const quiet = new Grid(size, 12);
  for (const { ground: kind, rings } of tile.areas) if (kind === 'airfield') quiet.fill(rings, 2);
  for (const { points } of runways) quiet.line(points, 95, 1);
  for (const points of taxiways) quiet.line(points, 34, 1);
  // Most of a tile is far from any taxiway, and the grid knows that at once.
  const around = new Grid(size, 40);
  for (const points of taxiways) around.line(points, 460, 1);
  const toTaxi = (x: number, z: number) => (around.at(x, z) ? taxiways.reduce((best, points) => Math.min(best, farFrom(points, x, z)), Infinity) : Infinity);
  const halls = tile.buildings.filter(({ area, box }) => area > 900 && toTaxi((box[0] + box[2]) / 2, (box[1] + box[3]) / 2) < 190 + Math.hypot(box[2] - box[0], box[3] - box[1]) / 2);
  const jets: Jet[] = [];
  // Planes stand with their noses to a hall, where a taxiway is not far.
  for (const { rings: [real], area } of halls) {
    if (!real) continue;
    // Some piers look like a saw, and planes stand along the whole of it.
    const simple = thin(real, 13);
    const ring = simple.length >= 6 ? simple : real;
    let turns = 0;
    for (let i = 0; i < ring.length; i += 2) { const k = (i + 2) % ring.length; turns += ring[i]! * ring[k + 1]! - ring[k]! * ring[i + 1]!; }
    const out = turns > 0 ? 1 : -1;
    for (let i = 0; i < ring.length && jets.length < mostJets; i += 2) {
      const k = (i + 2) % ring.length;
      const [ax, az, bx, bz] = [ring[i]!, ring[i + 1]!, ring[k]!, ring[k + 1]!];
      const long = Math.hypot(bx - ax, bz - az);
      if (long < 22) continue;
      const [dx, dz] = [(bx - ax) / long, (bz - az) / long];
      const [nx, nz] = [dz * out, -dx * out];
      const isSmall = long < 42 || area < 4000;
      const { long: body, wide } = sizes[isSmall ? 'small' : 'large'];
      const room = wide + 7;
      const count = Math.floor(long / room);
      for (let n = 0; n < Math.max(1, count) && jets.length < mostJets; n++) {
        const along = count ? (long - count * room) / 2 + (n + 0.5) * room : long / 2;
        const turn = Math.atan2(nz, -nx);
        // As near to the wall as it fits
        const spot = [6, 13, 20, 27].map((gap) => [ax + dx * along + nx * (body / 2 + gap), az + dz * along + nz * (body / 2 + gap)] as const).find(([x, z]) => x >= 0 && z >= 0 && x < size && z < size && toTaxi(x, z) < 240
          && taken.every(x, z, turn, body + 3, wide + 3, (v) => v === 0 || v === lane) && ground.every(x, z, turn, body, wide, (v) => v === airfield || v === paved));
        if (!spot) continue;
        const [x, z] = spot;
        const luck = chance(x * 2, z * 2, 131);
        if (luck > 0.72) continue;
        taken.fill([turned(x, z, turn, body + 2, wide + 2)], strip);
        jets.push({ x, z, turn, isSmall, luck: luck / 0.72 });
      }
    }
  }
  const towers = tile.towers.filter(({ x, z }) => runways.some(({ points }) => farFrom(points, x, z) < 1600) && taken.at(x, z) !== strip && halls.every(({ box }) => x < box[0] - 9 || x > box[2] + 9 || z < box[1] - 9 || z > box[3] + 9 || toTaxi(x, z) < 400)).slice(0, 2);
  return { runways, taxiways, halls, jets, towers, quiet };
}

const [airfield, paved] = [grounds.indexOf('airfield'), grounds.indexOf('paved')];
const lengthOf = (points: Points) => { let sum = 0; for (let i = 2; i < points.length; i += 2) sum += Math.hypot(points[i]! - points[i - 2]!, points[i + 1]! - points[i - 1]!); return sum; };
function alongAt(points: Points, metres: number): { x: number; z: number; dx: number; dz: number } {
  let rest = metres;
  for (let i = 2; ; i += 2) {
    const [ax, az, bx, bz] = [points[i - 2]!, points[i - 1]!, points[i]!, points[i + 1]!];
    const long = Math.hypot(bx - ax, bz - az) || 1;
    if (rest <= long || i + 2 >= points.length) return { x: ax + ((bx - ax) * rest) / long, z: az + ((bz - az) * rest) / long, dx: (bx - ax) / long, dz: (bz - az) / long };
    rest -= long;
  }
}
/** A box that is turned, as in `rectangle`. */
function turned(x: number, z: number, turn: number, long: number, wide: number): Points {
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].flatMap(([a, b]) => [x + (a! * long * cos) / 2 + (b! * wide * sin) / 2, z - (a! * long * sin) / 2 + (b! * wide * cos) / 2]);
}

/** Everything on the ground. `rings` are the areas of the airport, and concrete stays inside of them. */
export function paintAirfield(c: OffscreenCanvasRenderingContext2D, { runways, taxiways, halls }: Airfield, areas: readonly (readonly Points[])[], isFine: boolean): void {
  const trace = (points: Points) => { for (let i = 0; i < points.length; i += 2) c[i ? 'lineTo' : 'moveTo'](points[i]!, points[i + 1]!); };
  const stroke = (points: Points, width: number, colour: string, dash: number[] = []) => { c.lineWidth = width; c.strokeStyle = colour; c.setLineDash(dash); c.beginPath(); trace(points); c.stroke(); };
  c.save();
  c.lineJoin = 'round';
  c.lineCap = 'butt';
  // Short grass beside the runway, in two greens
  for (const { points, wide } of runways) { stroke(points, wide + 130, 'rgba(176,192,112,0.28)'); stroke(points, wide + 60, 'rgba(120,150,80,0.22)'); }
  c.save();
  c.beginPath();
  for (const rings of areas) for (const ring of rings) { trace(ring); c.closePath(); }
  c.clip('evenodd');
  for (const { rings, area } of halls) for (const ring of rings.slice(0, 1)) { c.beginPath(); trace(ring); c.closePath(); c.lineWidth = (area > 8000 ? 2.1 : 1) * apron * 2; c.strokeStyle = '#a9aba6'; c.setLineDash([]); c.stroke(); }
  c.restore();
  c.lineCap = 'round';
  for (const points of taxiways) stroke(points, 27, '#8e9391');
  for (const points of taxiways) stroke(points, 21, '#7b8184');
  c.lineCap = 'butt';
  if (isFine) for (const points of taxiways) stroke(points, 0.7, '#e3bd3d');
  for (const { points, wide, isGrass } of runways) {
    if (isGrass) { stroke(points, wide, 'rgba(150,175,92,0.9)'); continue; }
    stroke(points, wide + 9, '#868b8a');
    stroke(points, wide, '#565c62');
  }
  for (const { points, wide, isGrass, ends } of runways) {
    if (isGrass) continue;
    const white = 'rgba(244,246,246,0.92)';
    if (isFine) for (const side of [1, -1]) stroke(beside(points, side * (wide / 2 - 1.4)), 1, white);
    stroke(points, 1.1, white, [32, 22]);
    for (const { x, z, dx, dz, name } of ends) {
      c.save();
      c.setLineDash([]);
      // From here, X goes along the runway and Y to the right of somebody who begins to roll.
      c.transform(dx, dz, -dz, dx, x, z);
      c.fillStyle = '#565c62';
      c.fillRect(0, -wide / 2 + 3, 64, wide - 6);
      c.fillStyle = white;
      // Like the keys of a piano, then the number, and far behind it two blocks where one touches down
      const keys = wide > 40 ? 6 : wide > 28 ? 4 : 3;
      for (const side of [1, -1]) for (let i = 0; i < keys; i++) c.fillRect(6, side * (2.4 + i * ((wide / 2 - 5) / keys)) - (side > 0 ? 0 : 1.9), 28, 1.9);
      if (wide > 28) for (const side of [1, -1]) { c.fillRect(300, side > 0 ? 9 : -17, 45, 8); for (const at of [150, 450]) for (const k of [0, 1]) c.fillRect(at, side > 0 ? 9 + k * 4.5 : -12 - k * 4.5, 23, 3); }
      if (name) {
        c.translate(40, 0);
        c.rotate(Math.PI / 2);
        c.textAlign = 'center';
        c.textBaseline = 'bottom';
        // Real ones are long and narrow, because a pilot sees them from a flat angle.
        c.scale(0.62, 1);
        c.font = '700 20px sans-serif';
        c.fillText(name, 0, 3.5);
      }
      c.restore();
    }
  }
  c.setLineDash([]);
  c.restore();
}

/** A line beside another one. */
function beside(points: Points, out: number): Points {
  return points.map((v, i) => {
    const k = i & ~1;
    const [a, b] = [Math.max(0, k - 2), Math.min(points.length - 2, k + 2)];
    const [dx, dz] = [points[b]! - points[a]!, points[b + 1]! - points[a + 1]!];
    const long = Math.hypot(dx, dz) || 1;
    return i % 2 ? v + (dx / long) * out : v - (dz / long) * out;
  });
}

const tails = ['#c9402f', '#2f6fb0', '#1f3f73', '#e08a2c', '#3f8f5a', '#7a4b8c', '#d8b23a', '#2a9aa0'].map(hex);
const [white, dark, silver] = [hex('#f2f4f6'), hex('#2b3640'), hex('#c3cad0')];

/** A parked plane. Its rings are round enough for a look from above. */
export function addJet(to: SolidBuilder, { x, z, turn, isSmall, luck }: Jet, y: number): void {
  const s = isSmall ? 0.62 : 1;
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  // U goes to the nose, V to the right, and H up
  const at = (u: number, v: number, h: number): [number, number, number] => [x + (u * cos + v * sin) * s, y + h * s, z + (-u * sin + v * cos) * s];
  const face = (corners: readonly (readonly [number, number, number])[], colour: Colour) => to.face(corners.flatMap(([u, v, h]) => at(u, v, h)), colour, parts.plain);
  const paint = tails[Math.floor(luck * 997) % tails.length]!;
  const isBright = Math.floor(luck * 313) % 3 > 0;
  const middle = 3.4;
  const body: readonly (readonly [u: number, r: number, lift: number])[] = [[-19, 0.25, 1.3], [-12.5, 1.5, 0.45], [-8, 1.95, 0], [12.5, 1.95, 0], [16, 1.45, -0.2], [18.6, 0.35, -0.5]];
  const sides = 8;
  const ring = ([u, r, lift]: readonly [number, number, number], k: number): [number, number, number] => { const a = (k / sides) * Math.PI * 2; return [u, Math.cos(a) * r, middle + lift + Math.sin(a) * r]; };
  for (let i = 1; i < body.length; i++) for (let k = 0; k < sides; k++) {
    const [p, q] = [body[i - 1]!, body[i]!];
    face([ring(p, k), ring(q, k), ring(q, k + 1), ring(p, k + 1)], i === 1 || (i === 2 && !isBright) ? paint : shaded(white, k >= sides / 2 ? 0.86 : 1));
  }
  // The window of the pilots, and a row of small ones
  face([[15.9, 0.9, 4.05], [15.9, -0.9, 4.05], [14.2, -1.0, 5.05], [14.2, 1.0, 5.05]], dark);
  for (const side of [1, -1]) {
    const row: [number, number, number][] = [[-9, side * 1.97, 3.75], [11.5, side * 1.97, 3.75], [11.5, side * 1.95, 4.1], [-9, side * 1.95, 4.1]];
    face(side > 0 ? row : row.toReversed(), dark);
    const flip = (corners: [number, number, number][]) => (side > 0 ? corners : corners.toReversed());
    // Wings with a top and a bottom, and their tips in the colour of the tail
    const wing = (h: number): [number, number, number][] => [[4.6, side * 1.6, h], [-1.6, side * 1.6, h], [-5.1, side * 16.2, h + 0.9], [-3.3, side * 16.2, h + 0.9]];
    face(flip(wing(2.75)).toReversed(), silver);
    face(flip(wing(2.35)), shaded(silver, 0.7));
    face(flip([[-3.3, side * 16.2, 3.65], [-5.1, side * 16.2, 3.65], [-5.9, side * 16.9, 5.3], [-4.9, side * 16.9, 5.3]]).toReversed(), paint);
    face(flip([[-3.3, side * 16.2, 3.65], [-5.1, side * 16.2, 3.65], [-5.9, side * 16.9, 5.3], [-4.9, side * 16.9, 5.3]]), paint);
    const tail = (h: number): [number, number, number][] => [[-14.6, side * 0.5, h], [-17.4, side * 0.5, h], [-19, side * 6, h + 0.4], [-17.6, side * 6, h + 0.4]];
    face(flip(tail(4.95)).toReversed(), silver);
    face(flip(tail(4.75)), shaded(silver, 0.7));
    // The engine below the wing
    const [e, w] = [side * 5.4, 1.05];
    const box = [[e - w, 0.7], [e + w, 0.7], [e + w, 2.5], [e - w, 2.5]] as const;
    box.forEach(([v, h], k) => { const [v2, h2] = box[(k + 1) % 4]!; face([[1.2, v, h], [1.2, v2, h2], [5.4, v2, h2], [5.4, v, h]], k === 2 ? white : shaded(paint, 0.95)); });
    face([[5.4, e + w, 0.7], [5.4, e - w, 0.7], [5.4, e - w, 2.5], [5.4, e + w, 2.5]], dark);
    face([[1.2, e - w, 0.7], [1.2, e + w, 0.7], [1.2, e + w, 2.5], [1.2, e - w, 2.5]], shaded(silver, 0.6));
    // The fin
    face(flip([[-12.6, side * 0.12, 5.1], [-17.6, side * 0.12, 5.0], [-19.4, side * 0.1, 11.2], [-17.0, side * 0.1, 11.2]]).toReversed(), paint);
    // Wheels below the wing
    face([[0.5, side * 2.6, 0], [-1.3, side * 2.6, 0], [-1.3, side * 2.6, 1.9], [0.5, side * 2.6, 1.9]], dark);
    face([[-1.3, side * 2.6, 0], [0.5, side * 2.6, 0], [0.5, side * 2.6, 1.9], [-1.3, side * 2.6, 1.9]], dark);
  }
  face([[13.6, 0.1, 0], [12.6, 0.1, 0], [12.6, 0.1, 1.9], [13.6, 0.1, 1.9]], dark);
  face([[12.6, -0.1, 0], [13.6, -0.1, 0], [13.6, -0.1, 1.9], [12.6, -0.1, 1.9]], dark);
}

/** The tower of an airport: a high shaft with a room of glass on top. */
export function addTower(to: SolidBuilder, x: number, z: number, y: number): void {
  const sides = 8;
  const ring = (r: number, h: number, k: number) => { const a = ((k + 0.5) / sides) * Math.PI * 2; return [x + Math.cos(a) * r, y + h, z - Math.sin(a) * r]; };
  const wall = (r0: number, h0: number, r1: number, h1: number, colour: Colour) => { for (let k = 0; k < sides; k++) to.face([...ring(r0, h0, k), ...ring(r0, h0, k + 1), ...ring(r1, h1, k + 1), ...ring(r1, h1, k)], shaded(colour, 0.92 + 0.08 * Math.cos(k)), parts.plain); };
  wall(5, -2, 3.6, 33, hex('#dcdfe0'));
  wall(3.6, 33, 7.4, 36.5, hex('#c5cbd0'));
  wall(7.4, 36.5, 8.3, 41, hex('#23313c'));
  wall(8.9, 41, 8.9, 41.8, hex('#eef1f2'));
  for (let k = 1; k + 1 < sides; k++) to.face([...ring(8.9, 41.8, 0), ...ring(8.9, 41.8, k), ...ring(8.9, 41.8, k + 1)], hex('#b9c1c6'), parts.plain);
  for (let k = 0; k < 4; k++) { const a = (k / 4) * Math.PI * 2; const [p, q] = [[Math.cos(a) * 0.25, Math.sin(a) * 0.25], [Math.cos(a + Math.PI / 2) * 0.25, Math.sin(a + Math.PI / 2) * 0.25]]; to.face([x + p![0]!, y + 41.8, z - p![1]!, x + q![0]!, y + 41.8, z - q![1]!, x + q![0]!, y + 50, z - q![1]!, x + p![0]!, y + 50, z - p![1]!], k % 2 ? hex('#c9402f') : hex('#f2f4f6'), parts.plain); }
}
