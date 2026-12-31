import earcut from 'three/src/extras/lib/earcut.js';
import { addAlps } from './alps';
import { grounds } from './finds';
import { treeLineOn, upright } from './mountains';
import type { Net, Raised, Strand } from './net';
import { chance, type Frame, type Path } from './path';
import { besideWay, MeshBuilder, type Near, type Piece, ThingsBuilder, type Tone } from './pieces';
import { isPaved, linesOf, type Run, runsOf, shoulderOf, sideTone, stopsOf, stripAt, toneOfWay } from './strips';
import { type Area, type Box, isInside, type Land, type Line, type LineKind, type Points, type Town } from './tiles';
import type { Surface } from './surface';
import { addTown, type Landmark } from './town';

// The land beside the road, in squares: fields, forests, water, towns and other roads, and what stands on them.

/** Squares along each side of a tile. */
export const squares = 8;
export const squareSize = ({ size }: Frame) => size / squares;

/** Free room beside the lane of the truck: for the road, its banks, and the camera, which looks from the left. */
export const free = { right: 13, left: 27 };

const fields: Tone[] = ['grain', 'green', 'straw', 'fresh', 'soil', 'green', 'grain', 'fresh', 'rape'];
const toneOf = ({ ground, shade }: Area): Tone => {
  switch (ground) {
    case 'field': return fields[Math.floor(shade * fields.length)]!;
    case 'meadow': return shade < 0.7 ? 'meadow' : 'hay';
    default: return ground;
  }
};

const waters = { stream: 2, river: 7 } as const;
/** Metres from one street lamp to the next. */
const lampApart = 34;
/** Spots for the album along each side of a tile, and metres from one wagon to the next. */
const [spotsInTile, wagonLong] = [40, 13.6];
/** What lies on top of what. */
/** Metres beside the way of the truck up to which streets have kerbs and lines. */
const linesSeen = 90;
const order: LineKind[] = ['track', 'rail', 'street', 'ramp', 'road', 'dual', 'motorway'];

/** Cuts off everything outside of a box. What remains can have edges on top of each other, which nobody sees. */
export function clip(ring: Points, box: Box): Points {
  let points = ring;
  for (const side of [0, 1, 2, 3] as const) {
    const [axis, limit, sign] = [side % 2, box[side], side < 2 ? 1 : -1];
    const next: Points = [];
    for (let i = 0; i < points.length; i += 2) {
      const k = (i + 2) % points.length;
      const [a, b] = [(points[i + axis]! - limit) * sign, (points[k + axis]! - limit) * sign];
      if (a >= 0) next.push(points[i]!, points[i + 1]!);
      if (a >= 0 !== b >= 0) {
        const t = a / (a - b);
        next.push(points[i]! + (points[k]! - points[i]!) * t, points[i + 1]! + (points[k + 1]! - points[i + 1]!) * t);
      }
    }
    points = next;
  }
  return points;
}

const touches = (a: Box, b: Box) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

/** What a square has to know about its surroundings: the other roads, their parts that are not on the land, which the own road draws, towns on other tiles, and harbours and mines. */
export interface Around { net: Net | null; raised: readonly Raised[]; towns: readonly Town[]; marks: readonly Landmark[] }

/** Triangles for a shape without dents, which goes against the clock as seen from above. */
const fan = (points: Points) => Array.from({ length: points.length / 2 - 2 }, (_, i) => [0, i + 1, i + 2]).flat();

/** The land of one square. */
export function createSquare(land: Land, path: Path, near: Near, surface: Surface, column: number, row: number, around: Around = { net: null, raised: [], towns: [], marks: [] }): Piece {
  const size = squareSize(path.frame);
  const [x0, z0] = [column * size, row * size];
  const box: Box = [x0, z0, x0 + size, z0 + size];
  const [base, mesh, detail, streets, lines] = [new MeshBuilder(), new MeshBuilder(), new MeshBuilder(), new MeshBuilder(), new MeshBuilder()];
  surface.lay(base, box, [x0, z0], 'earth');
  const things = new ThingsBuilder();
  const samples = near.within(box, 150);

  const areas: { area: Area; rings: Points[] }[] = [];
  for (const area of land.areas) {
    if (!touches(area.box, box)) continue;
    const isWhole = area.box[0] >= box[0] && area.box[1] >= box[1] && area.box[2] <= box[2] && area.box[3] <= box[3];
    const rings = area.rings.map((ring) => (isWhole ? ring : clip(ring, box))).filter((ring) => ring.length >= 6);
    if (!rings.length || (!isWhole && clip(area.rings[0]!, box).length < 6)) continue;
    areas.push({ area, rings });
    const points = rings.flat();
    const holes = rings.slice(0, -1).reduce<number[]>((starts, ring) => [...starts, (starts.at(-1) ?? 0) + ring.length / 2], []);
    // The map counts its corners with the clock as seen from above, and faces look up only the other way round.
    const triangles = earcut(points, holes.length ? holes : undefined, 2);
    for (let i = 0; i < triangles.length; i += 3) {
      const [a, b, c] = [triangles[i]!, triangles[i + 1]!, triangles[i + 2]!];
      const up = (points[b * 2]! - points[a * 2]!) * (points[c * 2 + 1]! - points[a * 2 + 1]!) - (points[b * 2 + 1]! - points[a * 2 + 1]!) * (points[c * 2]! - points[a * 2]!);
      if (up > 0) [triangles[i + 1], triangles[i + 2]] = [c, b];
    }
    const isSmall = area.ground !== 'water' && ((area.box[2] - area.box[0]) * (area.box[3] - area.box[1]) < 2500 || area.ground === 'paved');
    surface.drape(isSmall ? detail : mesh, points, triangles, [x0, z0], toneOf(area));
  }

  /** Paints a shape without dents on the land. */
  const paint = (ring: Points, tone: Tone, to: MeshBuilder = streets) => {
    const points = clip(ring, box);
    if (points.length >= 6) surface.drape(to, points, fan(points), [x0, z0], tone);
  };

  for (const line of land.lines) {
    if ((line.kind !== 'river' && line.kind !== 'stream') || line.isTunnel || !touches(line.box, [box[0] - 10, box[1] - 10, box[2] + 10, box[3] + 10])) continue;
    const width = waters[line.kind];
    forEachPart(line, box, 24, (ax, az, bx, bz, part) => {
      const long = Math.hypot(bx - ax, bz - az);
      // Where water would hang on a hill like a ribbon, there is none.
      if (line.kind === 'river' ? surface.isTooSteep(line, part) : Math.abs(surface.heightAt(bx, bz) - surface.heightAt(ax, az)) > 0.25 * Math.max(4, long)) return;
      const [dx, dz] = [(bx - ax) / long, (bz - az) / long];
      // A little longer than it is, so that bends have no gaps.
      const [ex, ez, sx, sz] = [dx * width * 0.2, dz * width * 0.2, (-dz * width) / 2, (dx * width) / 2];
      paint([ax - ex - sx, az - ez - sz, ax - ex + sx, az - ez + sz, bx + ex + sx, bz + ez + sz, bx + ex - sx, bz + ez - sz], 'water', line.kind === 'stream' ? detail : mesh);
    });
  }

  // Other roads. Smaller ones come first, so that a large one goes on through a junction.
  const roads: number[][] = [];
  const wide: Box = [box[0] - 12, box[1] - 12, box[2] + 12, box[3] + 12];
  const isRaised = new Map<Strand, Set<number>>();
  for (const { way, at } of around.raised) isRaised.set(way, (isRaised.get(way) ?? new Set()).add(at));
  const ways = (around.net?.ways ?? []).filter((w) => w.x.some((_, i) => i > 0 && touches(boxOfPart(w, i), wide)));
  /** Kerbs and lines are only there close to the way of the truck. */
  const isClose = (way: Strand, i: number) => way.sample[i]! >= 0 && Math.abs(way.side[i]!) < linesSeen;
  const flat = ways.map((way) => {
    const ats: number[] = [];
    for (let i = 0; i + 1 < way.x.length; i++) if (touches(boxOfPart(way, i + 1), wide) && !isRaised.get(way)?.has(i) && !way.hidden[i]) ats.push(i);
    return { way, ats, runs: runsOf(way, ats, (p, q) => isClose(way, p) === isClose(way, q) && (!isClose(way, p) || way.bare[p] === way.bare[q])) };
  });
  const each = (kind: LineKind, see: (way: Strand, run: Run) => void) => { for (const { way, runs } of flat) if (way.kind === kind) for (const run of runs) see(way, run); };
  for (const kind of order) each(kind, (way, { at, until }) => {
    const half = way.width / 2;
    roads.push([way.x[at]!, way.z[at]!, way.x[until]!, way.z[until]!]);
    if (!isPaved(kind) || !isClose(way, at)) return;
    const isTown = way.isTown[at] === 1;
    const wide = half + shoulderOf(isTown);
    paint(stripAt(way, at, -wide, wide, 0, 1, until), sideTone(isTown), detail);
  });
  for (const kind of order) each(kind, (way, { at, until }) => paint(stripAt(way, at, -way.width / 2, way.width / 2, 0, 1, until), toneOfWay(kind), isPaved(kind) ? streets : detail));
  for (const { x, z, way, at } of around.net?.bends ?? []) {
    if (x < wide[0] || z < wide[1] || x > wide[2] || z > wide[3] || isRaised.get(way)?.has(at) || isRaised.get(way)?.has(at - 1)) continue;
    const round = (reach: number): Points => Array.from({ length: 8 }, (_, k) => [x + Math.sin((k * Math.PI) / 4) * reach, z + Math.cos((k * Math.PI) / 4) * reach]).flat();
    const isTown = way.isTown[at] === 1;
    if (isClose(way, at)) paint(round(way.width / 2 + shoulderOf(isTown)), sideTone(isTown), detail);
    paint(round(way.width / 2), toneOfWay(way.kind), streets);
  }
  for (const { way, ats, runs } of flat) {
    if (!isPaved(way.kind)) continue;
    const { edges, dashed } = linesOf(way.kind, way.width);
    for (const { at, until } of runs) if (isClose(way, at)) edges.forEach((side, k) => { if (!(way.bare[at]! & (1 << k))) paint(stripAt(way, at, side - 0.1, side + 0.1, 0, 1, until), 'line', lines); });
    const stops = stopsOf(way);
    for (const i of ats) {
      if (!isClose(way, i)) continue;
      for (const stop of stops) if (stop.at === i) {
        const share = 0.5 / Math.max(1, Math.hypot(way.x[i + 1]! - way.x[i]!, way.z[i + 1]! - way.z[i]!));
        const a = Math.min(1 - share, stop.share);
        const half = way.width / 2 - 0.1;
        paint(stripAt(way, i, stop.way > 0 ? 0 : -half, stop.way > 0 ? half : 0, a, a + share), 'line', lines);
      }
      if (i % 2 === 0 && !(way.bare[i]! & 4)) for (const side of dashed) paint(stripAt(way, i, side - 0.09, side + 0.09, 0.1, 0.8), 'line', lines);
    }
  }
  /** Free spots where something for the album can stand. Trees and houses leave some room there. */
  const spots: { x: number; z: number; room: number }[] = [];
  /** Banks and bridges, with the room that they need. */
  const banks = around.raised.map(({ way, at, from, low, isDeck }) => [way.x[at]!, way.z[at]!, way.x[at + 1]!, way.z[at + 1]!, way.width / 2 + (isDeck ? 3 : 2 + 1.5 * Math.max(0, from - low))]);

  const isFree = (x: number, z: number, more = 0) => {
    if (spots.some((s) => Math.hypot(s.x - x, s.z - z) < s.room + more)) return false;
    const beside = besideWay(path, samples, x, z);
    // Nothing stands in the banks of a bridge, either.
    return (beside > free.right + more || beside < -free.left - more) && !banks.some(([ax, az, bx, bz, reach]) => away(ax!, az!, bx!, bz!, x, z) < (reach! + more) ** 2);
  };
  const isOnRoad = (x: number, z: number, reach: number) => roads.some(([ax, az, bx, bz]) => away(ax!, az!, bx!, bz!, x, z) < reach * reach);
  /** The land on top at a place. */
  const groundAt = (x: number, z: number) => areas.findLast(({ rings }) => isInside(rings, x, z))?.area;

  /** Goes over the square in steps, a little beside them each time. */
  const spread = (apart: number, seed: number, see: (x: number, z: number, luck: number) => void) => {
    for (let a = Math.floor(box[0] / apart); a <= box[2] / apart; a++) {
      for (let b = Math.floor(box[1] / apart); b <= box[3] / apart; b++) {
        const [x, z] = [(a + 0.15 + 0.7 * chance(a, b, seed)) * apart, (b + 0.15 + 0.7 * chance(a, b, seed + 1)) * apart];
        if (x >= box[0] && x < box[2] && z >= box[1] && z < box[3]) see(x, z, chance(a, b, seed + 2));
      }
    }
  };

  // The grid of the spots belongs to the map and not to this way, so everybody finds them at the same places.
  const { left, top, size: tile } = path.frame;
  // There are more of them close to the road, because one only sees a small animal there.
  for (const [grid, share, most, seed] of [[spotsInTile, 0.5, 88, 0], [spotsInTile * 2, 0.13, 36, 7]] as const) {
    const cell = (v: number, from: number) => Math.floor((from + v / tile) * grid);
    for (let a = cell(box[0], left); a <= cell(box[2], left); a++) for (let b = cell(box[1], top); b <= cell(box[3], top); b++) {
      const luck = chance(a, b, 212 + seed);
      if (chance(a, b, 213 + seed) > share) continue;
      const [x, z] = [((a + 0.2 + 0.6 * chance(a, b, 214 + seed)) / grid - left) * tile, ((b + 0.2 + 0.6 * chance(a, b, 215 + seed)) / grid - top) * tile];
      if (x < box[0] + 3 || z < box[1] + 3 || x > box[2] - 3 || z > box[3] - 3) continue;
      const away = Math.abs(besideWay(path, samples, x, z));
      if (away > most) continue;
      const room = away > 34 ? 13 : 5;
      const ground = groundAt(x, z)?.ground;
      if (ground === 'water' || ground === 'town' || ground === 'works' || ground === 'paved' || !isFree(x, z, room - 2) || isOnRoad(x, z, room + 4)) continue;
      const slope = Math.hypot(surface.heightAt(x + 4, z) - surface.heightAt(x - 4, z), surface.heightAt(x, z + 4) - surface.heightAt(x, z - 4)) / 8;
      if (slope > (room > 10 ? 0.22 : 0.4)) continue;
      spots.push({ x, z, room });
      things.add('spot', x - x0, surface.heightAt(x, z), z - z0, chance(a, b, 216) * 6.28, room, grounds.indexOf(ground === 'field' || ground === 'meadow' || ground === 'forest' ? ground : 'other') + (surface.heightAt(x, z) > treeLineOn(path.frame, x, z) - 250 * upright ? 0.5 : 0), away, luck);
    }
  }

  // Trains on a railway. The page knows on which days they are there.
  const wagons: { way: object; x: number; z: number }[] = [];
  for (const { way, ats } of flat) {
    if (way.kind !== 'rail') continue;
    for (const i of ats) {
      if (Math.abs(way.side[i]!) > 190 || Math.abs(way.side[i]!) < 16) continue;
      const [long, ax, az] = [way.along[i + 1]! - way.along[i]!, way.x[i]!, way.z[i]!];
      if (long < 0.5) continue;
      const [dx, dz] = [(way.x[i + 1]! - ax) / long, (way.z[i + 1]! - az) / long];
      for (let n = Math.ceil(way.along[i]! / wagonLong); n * wagonLong < way.along[i + 1]!; n++) {
        const train = Math.floor(n / 11);
        if (n % 11 > 5) continue;
        const [x, z] = [ax + dx * (n * wagonLong - way.along[i]!), az + dz * (n * wagonLong - way.along[i]!)];
        if (x < box[0] || z < box[1] || x >= box[2] || z >= box[3]) continue;
        // On this small land, two tracks can lie one metre apart. Only one of them has a train then.
        if (wagons.some((w) => w.way !== way && Math.hypot(w.x - x, w.z - z) < 16 && Math.abs((w.x - x) * dz - (w.z - z) * dx) < 3.6)) continue;
        wagons.push({ way, x, z });
        things.add('wagon', x - x0, surface.heightAt(x, z) + 0.1, z - z0, Math.atan2(-dz, dx), 1, 1, n % 11 === 0 ? 2 : 1, chance(train, Math.round(way.x[0]!), 217));
      }
    }
  }

  const woods = areas.some(({ area }) => area.ground === 'forest' || area.ground === 'scrub' || area.ground === 'park');
  const treeApart = 5.6;
  const treeLine = treeLineOn(path.frame, x0, z0);
  if (woods) spread(treeApart, 11, (x, z, luck) => {
    const ground = groundAt(x, z)?.ground;
    if (ground !== 'forest' && ground !== 'scrub' && ground !== 'park') return;
    const beside = Math.abs(besideWay(path, samples, x, z));
    // Trees far from the road stand further apart, and are larger instead.
    const apart = (beside < 55 ? treeApart : beside < 110 ? 9.5 : 19) * (ground === 'forest' ? 1 : 3);
    if (luck > (treeApart / apart) ** 2 || !isFree(x, z) || isOnRoad(x, z, 6)) return;
    const shade = chance(x * 10, z * 10, 5);
    // Below the end of the forest, there are fewer and smaller trees, and almost all are firs.
    const high = (surface.heightAt(x, z) - treeLine) / upright + 160 * (shade - 0.5);
    if (high > 60 || chance(x * 10, z * 10, 9) < (high + 320) / 420) return;
    const more = (0.85 + 0.45 * chance(x * 10, z * 10, 6)) * Math.min(1, Math.max(0.5, 0.6 - high / 900)) * (ground === 'forest' && beside >= 55 ? (beside < 110 ? 1.15 : 1.5) : 1);
    if (ground === 'scrub') return things.add('bush', x - x0, surface.heightAt(x, z), z - z0, shade * 6, 2.4 * more, 1.9 * more, 2.4 * more, shade);
    // Firs and other trees keep to themselves in large patches.
    const isFir = ground === 'forest' && (high > -550 ? 0.5 : 0) + chance(Math.floor(x / 70), Math.floor(z / 70), 8) + 0.5 * (shade - 0.5) > 0.45;
    if (isFir) things.add('fir', x - x0, surface.heightAt(x, z), z - z0, shade * 6, 4.4 * more, 10.5 * more, 4.4 * more, shade);
    else things.add('leafy', x - x0, surface.heightAt(x, z), z - z0, shade * 6, 5.6 * more, 8 * more, 5.6 * more, shade);
  });

  // Single trees and bushes along the edges of fields
  for (const { area, rings } of areas) {
    if (area.ground !== 'field' && area.ground !== 'meadow') continue;
    const [ring] = rings;
    for (let i = 0; i < ring!.length; i += 2) {
      const [x, z] = [ring![i]!, ring![i + 1]!];
      const luck = chance(x * 10, z * 10, 21);
      if (luck > 0.22 || x < box[0] + 1 || z < box[1] + 1 || x > box[2] - 1 || z > box[3] - 1 || !isFree(x, z) || isOnRoad(x, z, 5)) continue;
      const more = 0.8 + luck * 2.4;
      if (surface.heightAt(x, z) > treeLine - 100 * upright) continue;
      if (luck < 0.12) things.add('leafy', x - x0, surface.heightAt(x, z), z - z0, luck * 50, 5 * more, 7 * more, 5 * more, luck * 8);
      else things.add('bush', x - x0, surface.heightAt(x, z), z - z0, luck * 50, 2.8 * more, 2.1 * more, 2.8 * more, (luck * 8) % 1);
    }
  }

  addTown({
    box, towns: [...land.towns, ...around.towns], marks: around.marks, roads, groundAt, isFree, isOnRoad, spread,
    waters: areas.flatMap(({ area, rings }) => (area.ground === 'water' ? [rings[0]!] : [])),
    paint: (ring, tone, isSmall = false) => paint(ring, tone, isSmall ? detail : mesh),
    add: (thing, x, z, turn, width, height, depth, shade) => {
      // On a slope, a building begins at its lowest corner.
      const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
      const [u, v] = width > 5 ? [width / 2, depth / 2] : [0, 0];
      const corners = u ? [[u, v], [u, -v], [-u, v], [-u, -v]].map(([a, b]) => surface.heightAt(x + a! * cos + b! * sin, z - a! * sin + b! * cos)) : [surface.heightAt(x, z)];
      const [low, high] = [Math.min(...corners), Math.max(...corners)];
      things.add(thing, x - x0, low, z - z0, turn, width, height + high - low, depth, shade);
    },
  });
  // Street lamps in towns and villages, on the right side of each street
  for (const { way, ats } of flat) {
    if (way.kind !== 'street' && way.kind !== 'road') continue;
    for (const i of ats) {
      if (way.isTown[i] !== 1 || Math.abs(way.side[i]!) > 170) continue;
      const [ax, az, long] = [way.x[i]!, way.z[i]!, way.along[i + 1]! - way.along[i]!];
      const [dx, dz] = [(way.x[i + 1]! - ax) / (long || 1), (way.z[i + 1]! - az) / (long || 1)];
      for (let at = Math.ceil(way.along[i]! / lampApart) * lampApart; at < way.along[i + 1]!; at += lampApart) {
        const [t, out] = [at - way.along[i]!, way.width / 2 + 0.9];
        const [x, z] = [ax + dx * t - dz * out, az + dz * t + dx * out];
        if (x < box[0] || z < box[1] || x >= box[2] || z >= box[3] || !isFree(x, z) || isOnRoad(x, z, 2.6)) continue;
        things.add('lamp', x - x0, surface.heightAt(x, z), z - z0, Math.atan2(-dz, dx), 1, 1, 1, chance(x, z, 41));
      }
    }
  }

  const built = things.placesOf(['house', 'shop', 'block', 'church', 'hall', 'silo', 'chimney']);
  addAlps({
    box, trees: treeLine, groundAt, spread, natural: (x, z) => surface.natural(x, z), heightAt: (x, z) => surface.heightAt(x, z), beside: (x, z) => besideWay(path, samples, x, z),
    isFree: (x, z, room) => isFree(x, z, room) && !isOnRoad(x, z, 5 + room) && !built.some(([a, b]) => Math.hypot(a + x0 - x, b + z0 - z) < 16 + room),
    // It stands on the lowest place below it, so that nothing floats.
    add: (thing, x, z, turn, width, height, depth, shade) => things.add(thing, x - x0, Math.min(...[[0, 0], [0.4, 0.4], [0.4, -0.4], [-0.4, 0.4], [-0.4, -0.4]].map(([a, b]) => surface.heightAt(x + a! * width, z + b! * depth))), z - z0, turn, width, height, depth, shade),
  });
  return { x: x0, z: z0, base: base.build(), mesh: mesh.build(), detail: detail.build(), roads: streets.build(), lines: lines.build(), things: things.build() };
}

const boxOfPart = ({ x, z }: Strand, i: number): Box => [Math.min(x[i - 1]!, x[i]!), Math.min(z[i - 1]!, z[i]!), Math.max(x[i - 1]!, x[i]!), Math.max(z[i - 1]!, z[i]!)];

/** The square of the metres from a place to a line between two points. */
function away(ax: number, az: number, bx: number, bz: number, x: number, z: number): number {
  const [dx, dz] = [bx - ax, bz - az];
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
  return (ax + dx * t - x) ** 2 + (az + dz * t - z) ** 2;
}

/** Cuts a line into parts that lie in a box and are not longer than told. */
function forEachPart({ points }: Line, box: Box, most: number, see: (ax: number, az: number, bx: number, bz: number, part: number) => void): void {
  for (let i = 2; i < points.length; i += 2) {
    const [ax, az, bx, bz] = [points[i - 2]!, points[i - 1]!, points[i]!, points[i + 1]!];
    let [from, to] = [0, 1];
    for (const [start, way, low, high] of [[ax, bx - ax, box[0], box[2]], [az, bz - az, box[1], box[3]]] as const) {
      if (Math.abs(way) < 1e-9) {
        if (start < low || start > high) to = -1;
        continue;
      }
      const [a, b] = [(low - start) / way, (high - start) / way];
      from = Math.max(from, Math.min(a, b));
      to = Math.min(to, Math.max(a, b));
    }
    const long = Math.hypot(bx - ax, bz - az) * (to - from);
    if (to <= from || long < 0.05) continue;
    const parts = Math.ceil(long / most);
    const at = (k: number): [number, number] => {
      const t = from + ((to - from) * k) / parts;
      return [ax + (bx - ax) * t, az + (bz - az) * t];
    };
    for (let k = 0; k < parts; k++) see(...at(k), ...at(k + 1), i / 2 - 1);
  }
}
