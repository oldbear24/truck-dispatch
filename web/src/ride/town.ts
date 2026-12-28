import { chance } from './path';
import type { Thing, Tone } from './pieces';
import type { Area, Box, Points, Town } from './tiles';

// Towns, industry and harbours. The map knows where people live and how many, and the larger streets. Everything else is made up: small
// streets in blocks around the middle of a town, with houses in rows along them, blocks of flats at the edge of a city, and loose
// houses in villages.

/** A place that one recognises, in metres on the screen. */
export interface Landmark { kind: 'port' | 'riverPort' | 'mine'; x: number; z: number; /** How far around it things look like that. */ reach: number }

interface Site {
  box: Box;
  towns: readonly Town[];
  marks: readonly Landmark[];
  /** Parts of other roads: both ends. */
  roads: readonly number[][];
  waters: readonly Points[];
  groundAt: (x: number, z: number) => Area | undefined;
  /** Whether nothing of the own road is there. */
  isFree: (x: number, z: number, more?: number) => boolean;
  isOnRoad: (x: number, z: number, reach: number) => boolean;
  spread: (apart: number, seed: number, see: (x: number, z: number, luck: number) => void) => void;
  /** Small things are only painted near the truck. */
  paint: (ring: Points, tone: Tone, isSmall?: boolean) => void;
  add: (thing: Thing, x: number, z: number, turn: number, width: number, height: number, depth: number, shade: number) => void;
}

/** How far the dense part of a town reaches, in metres on the screen. A village has none. */
export const coreOf = ({ people }: Pick<Town, 'people'>) => (people < 2500 ? 0 : Math.min(620, 0.8 * Math.sqrt(people)));
/** Only cities have blocks of flats around them. */
const flatsFrom = 25_000;

export interface Style { kind: 'core' | 'edge' | 'loose'; /** From 0 at the edge of its part to 1 in the middle. */ depth: number; town?: Town }

/** What a town looks like at a place. */
export function styleAt(towns: readonly Town[], x: number, z: number): Style {
  let best: Style = { kind: 'loose', depth: 0 };
  for (const town of towns) {
    const core = coreOf(town);
    const far = Math.hypot(town.x - x, town.z - z);
    if (far < core) {
      const depth = 1 - far / core;
      if (best.kind !== 'core' || depth > best.depth) best = { kind: 'core', depth, town };
    } else if (best.kind === 'loose' && town.people > flatsFrom && far < core * 1.9) best = { kind: 'edge', depth: 1 - (far - core) / (core * 0.9), town };
  }
  return best;
}

/** Metres that one floor is high. */
const floor = 3.1;
/** The blocks between the small streets, from the middle of one street to the next one. */
const pitch = { u: 62, v: 46 };
const lane = 5.4;
/** From the middle of a street to the front of the houses, and how deep they are. */
const front = 5.6;
const depthOf = 10;

export function addTown(site: Site): void {
  const { box, towns, marks, roads, groundAt, isFree, isOnRoad, spread, add } = site;
  const has = (x: number, z: number) => x >= box[0] && x < box[2] && z >= box[1] && z < box[3];
  const taken: [x: number, z: number, reach: number][] = [];
  const isTaken = (x: number, z: number, reach: number) => taken.some(([a, b, r]) => (a - x) ** 2 + (b - z) ** 2 < (r + reach) ** 2);
  const portAt = (x: number, z: number, part = 1) => marks.find((m) => m.kind !== 'mine' && Math.hypot(m.x - x, m.z - z) < m.reach * (m.kind === 'port' ? 1 : part));
  const isMine = (x: number, z: number) => marks.some((m) => m.kind === 'mine' && Math.hypot(m.x - x, m.z - z) < m.reach);

  /** Whether a town may build here. In the middle of a town, the map calls many streets with shops commercial. */
  const mayBuild = (x: number, z: number, isCore: boolean) => {
    const ground = groundAt(x, z)?.ground;
    return ground === 'town' || (isCore && (ground === undefined || ground === 'works' || ground === 'paved'));
  };
  /** A house in a row, with its front to a street. */
  const addRowHouse = (x: number, z: number, turn: number, width: number, { depth, town }: Style) => {
    const shade = chance(x * 10, z * 10, 42);
    const people = town!.people;
    const floors = (people > 300_000 ? 4 : people > 40_000 ? 3 : 2) + (depth > 0.55 ? 1 : 0) + (shade > 0.6 ? 1 : 0) - (shade < 0.18 ? 1 : 0);
    const hasShop = chance(x * 10, z * 10, 44) < 0.25 + depth * 0.5;
    add(hasShop ? 'shop' : shade > 0.9 && people > 100_000 ? 'block' : 'house', x, z, turn, width, floors * floor, depthOf, shade);
    taken.push([x, z, width / 2]);
  };

  addStreets(site, has);
  // Rows along the streets that the map knows
  for (const [ax, az, bx, bz] of roads as [number, number, number, number][]) {
    const long = Math.hypot(bx - ax, bz - az);
    const [dx, dz] = [(bx - ax) / long, (bz - az) / long];
    const count = Math.max(1, Math.round(long / 11));
    for (let i = 0; i < count; i++) {
      for (const side of [1, -1]) {
        const at = ((i + 0.5) / count) * long;
        const [x, z] = [ax + dx * at - dz * side * (front + 0.8 + depthOf / 2), az + dz * at + dx * side * (front + 0.8 + depthOf / 2)];
        const style = styleAt(towns, x, z);
        if (style.kind !== 'core' || !has(x, z) || isOnSquare(style.town!, x, z, 4) || !mayBuild(x, z, true) || !isFree(x, z, 1) || isOnRoad(x, z, front + 4.4) || isTaken(x, z, 4.6)) continue;
        addRowHouse(x, z, Math.atan2(-dz, dx), Math.min(11.4, long / count + 0.1), style);
      }
    }
  }
  // Rows around the blocks between the small streets
  for (const town of towns) {
    forEachBlock(town, box, (point, turn) => {
      const inner = [pitch.u - 2 * front, pitch.v - 2 * front] as const;
      const rows: [from: [number, number], along: [number, number], long: number][] = [
        [[-inner[0] / 2, -inner[1] / 2 + depthOf / 2], [1, 0], inner[0]], [[-inner[0] / 2, inner[1] / 2 - depthOf / 2], [1, 0], inner[0]],
        [[-inner[0] / 2 + depthOf / 2, -inner[1] / 2 + depthOf], [0, 1], inner[1] - 2 * depthOf], [[inner[0] / 2 - depthOf / 2, -inner[1] / 2 + depthOf], [0, 1], inner[1] - 2 * depthOf],
      ];
      rows.forEach(([[u0, v0], [au, av], long], row) => {
        const [mx, mz] = point(0, 0);
        // Far from the road, two houses are one.
        const count = Math.max(1, Math.round(long / (isFree(mx, mz, 130) ? 21 : 10.5)));
        for (let i = 0; i < count; i++) {
          const at = ((i + 0.5) / count) * long;
          const [x, z] = point(u0 + au * at, v0 + av * at);
          const style = styleAt(towns, x, z);
          // At its edge, a town has gaps.
          if (!has(x, z) || style.town !== town || chance(x * 10, z * 10, 73) > 0.55 + style.depth * 2 || !mayBuild(x, z, true) || !isFree(x, z, 5) || isOnRoad(x, z, 21) || isTaken(x, z, 4.6)) continue;
          addRowHouse(x, z, turn + (row > 1 ? Math.PI / 2 : 0), long / count + 0.05, style);
        }
      });
    });
  }

  /** The direction of the nearest road, or else the same as beside it. */
  const directionAt = (x: number, z: number) => {
    let [best, turn] = [60 * 60, chance(Math.floor(x / 60), Math.floor(z / 60), 31) * Math.PI];
    for (const [ax, az, bx, bz] of roads) {
      const d = ((ax! + bx!) / 2 - x) ** 2 + ((az! + bz!) / 2 - z) ** 2;
      if (d < best) [best, turn] = [d, Math.atan2(az! - bz!, bx! - ax!)];
    }
    return turn;
  };

  // Blocks of flats in groups, all in the same direction
  spread(30, 45, (x, z) => {
    const style = styleAt(towns, x, z);
    const [a, b] = [Math.floor(x / 130), Math.floor(z / 130)];
    if (style.kind !== 'edge' || chance(a, b, 46) > 0.42 || !mayBuild(x, z, false) || !isFree(x, z, 16) || isOnRoad(x, z, 14) || isTaken(x, z, 15)) return;
    const shade = chance(x * 10, z * 10, 47);
    add('block', x, z, chance(a, b, 48) * Math.PI, 30 + 8 * shade, (shade > 0.75 ? 11 : 5 + Math.floor(shade * 3)) * floor, 11.5, shade);
    taken.push([x, z, 17]);
  });
  // Loose houses everywhere else
  spread(17, 41, (x, z, luck) => {
    if (luck > 0.8 || styleAt(towns, x, z).kind === 'core' || !mayBuild(x, z, false) || !isFree(x, z, 5) || isOnRoad(x, z, 8) || isTaken(x, z, 8)) return;
    const shade = chance(x * 10, z * 10, 42);
    add('house', x, z, directionAt(x, z), 8.5 + 3 * shade, 5.8 + 2.4 * chance(x * 10, z * 10, 43), 8, shade);
  });

  for (const town of towns) {
    const { x, z, people } = town;
    const [px, pz] = people >= 2500 ? middleOf(town).point(-15, 0) : [x, z];
    const size = people > 90_000 ? 1.7 : people > 15_000 ? 1.35 : 1;
    if (has(px, pz) && isFree(px, pz, 8)) add('church', px, pz, middleOf(town).turn, 9 * size, 12 * size, 16 * size, chance(x, z, 61));
    if (people < 2500) continue;
    const [cx, cz] = middleOf(town).point(9, 0);
    if (has(cx, cz) && isFree(cx, cz)) add('column', cx, cz, 0, 3, 6, 3, 0);
    for (const [u, v] of [[22, 14], [22, -14], [4, 15], [4, -15]] as const) {
      const [tx, tz] = middleOf(town).point(u, v);
      if (has(tx, tz) && isFree(tx, tz)) add('leafy', tx, tz, u, 4.4, 6, 4.4, chance(tx, tz, 62));
    }
  }
  addWorks(site, { has, portAt, isMine, directionAt });
}

/** The streets of a town lie around its middle in its own direction. */
function middleOf({ name, x, z }: Town) {
  const turn = chance(name.length * 31 + name.charCodeAt(0), name.charCodeAt(name.length - 1), 70) * Math.PI;
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  return { turn, point: (u: number, v: number): [number, number] => [x + u * cos + v * sin, z - u * sin + v * cos], back: (px: number, pz: number): [number, number] => [(px - x) * cos - (pz - z) * sin, (px - x) * sin + (pz - z) * cos] };
}

/** The square is the block in the middle. */
function isOnSquare(town: Town, x: number, z: number, more = 0): boolean {
  const [u, v] = middleOf(town).back(x, z);
  return Math.abs(u) < pitch.u / 2 - front + more && Math.abs(v) < pitch.v / 2 - front + more;
}

/** All blocks of a town that a box can touch, besides the square. */
function forEachBlock(town: Town, box: Box, see: (point: (u: number, v: number) => [number, number], turn: number, iu: number, iv: number) => void): void {
  const core = coreOf(town);
  if (!core || town.x + core < box[0] || town.x - core > box[2] || town.z + core < box[1] || town.z - core > box[3]) return;
  const { turn, point, back } = middleOf(town);
  const corners = [[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]].map(([x, z]) => back(x!, z!));
  const range = (axis: 0 | 1, size: number) => [Math.floor(Math.min(...corners.map((c) => c[axis])) / size - 0.5), Math.ceil(Math.max(...corners.map((c) => c[axis])) / size + 0.5)] as const;
  const [[u0, u1], [v0, v1]] = [range(0, pitch.u), range(1, pitch.v)];
  for (let iu = u0; iu <= u1; iu++) {
    for (let iv = v0; iv <= v1; iv++) {
      if (Math.hypot(iu * pitch.u, iv * pitch.v) > core + 40 || (iu === 0 && iv === 0)) continue;
      see((u, v) => point(iu * pitch.u + u, iv * pitch.v + v), turn, iu, iv);
    }
  }
}

/** Paints the small streets, and the square in the middle. */
function addStreets({ box, towns, groundAt, isFree, isOnRoad, paint }: Site, has: (x: number, z: number) => boolean): void {
  const isBuilt = (x: number, z: number) => {
    const ground = groundAt(x, z)?.ground;
    return ground === undefined || ground === 'town' || ground === 'works' || ground === 'paved';
  };
  for (const town of towns) {
    // Between the houses are yards, and little grass.
    forEachBlock(town, box, (point) => {
      const [u, v] = [pitch.u / 2, pitch.v / 2];
      const corners = [point(-u, -v), point(-u, v), point(u, v), point(u, -v)];
      if (Math.hypot(point(0, 0)[0] - town.x, point(0, 0)[1] - town.z) < coreOf(town) && [point(0, 0), ...corners].every(([x, z]) => !has(x, z) || isBuilt(x, z))) paint(corners.flat(), 'court');
    });
    forEachBlock(town, box, (point, _, iu, iv) => {
      // Each block paints the two streets on its lower sides, if the street leads through the town and not through a park or a river.
      const { u, v } = { u: pitch.u / 2, v: pitch.v / 2 };
      for (const [[au, av], [bu, bv]] of [[[-u, -v], [u, -v]], [[-u, -v], [-u, v]]] as const) {
        const [ax, az] = point(au, av);
        const [bx, bz] = point(bu, bv);
        const [mx, mz] = [(ax + bx) / 2, (az + bz) / 2];
        const core = coreOf(town);
        if (Math.hypot(mx - town.x, mz - town.z) > core * (0.8 + 0.2 * chance(iu, iv, 74)) || ![[ax, az], [mx, mz], [bx, bz]].every(([x, z]) => isFree(x!, z!, 2) && (!has(x!, z!) || isBuilt(x!, z!)))) continue;
        const long = Math.hypot(bx - ax, bz - az);
        const [sx, sz] = [-(bz - az) / long, (bx - ax) / long];
        for (const [half, tone] of [[front, 'paved'], [lane / 2, 'lane']] as const) {
          paint([ax - sx * half, az - sz * half, ax + sx * half, az + sz * half, bx + sx * half, bz + sz * half, bx - sx * half, bz - sz * half], tone, true);
        }
      }
    });
    if (!coreOf(town)) continue;
    const { point } = middleOf(town);
    const [u, v] = [pitch.u / 2 - 2, pitch.v / 2 - 2];
    if (isFree(town.x, town.z, 20) && !isOnRoad(town.x, town.z, 4)) paint([...point(-u, -v), ...point(-u, v), ...point(u, v), ...point(u, -v)], 'paved');
  }
}

interface About {
  has: (x: number, z: number) => boolean;
  /** `part` makes the reach of a river port smaller. */
  portAt: (x: number, z: number, part?: number) => Landmark | undefined;
  isMine: (x: number, z: number) => boolean;
  directionAt: (x: number, z: number) => number;
}

/** Halls, chimneys and silos, cranes and containers in a harbour, and winding towers where people dig for coal. */
function addWorks({ box, towns, waters, groundAt, isFree, isOnRoad, spread, add }: Site, { has, portAt, isMine, directionAt }: About): void {
  const quays: [x: number, z: number][] = [];
  for (const ring of waters) {
    for (let i = 0; i < ring.length; i += 2) {
      const k = (i + 2) % ring.length;
      const [ax, az, bx, bz] = [ring[i]!, ring[i + 1]!, ring[k]!, ring[k + 1]!];
      const long = Math.hypot(bx - ax, bz - az);
      // Where the map cuts the water off is no quay.
      const isEdge = [box[0], box[2]].some((e) => Math.abs(ax - e) < 0.1 && Math.abs(bx - e) < 0.1) || [box[1], box[3]].some((e) => Math.abs(az - e) < 0.1 && Math.abs(bz - e) < 0.1);
      if (long < 34 || isEdge) continue;
      const [dx, dz] = [(bx - ax) / long, (bz - az) / long];
      for (let at = 17; at < long - 12; at += 48) {
        for (const side of [1, -1]) {
          const [x, z] = [ax + dx * at - dz * side * 8, az + dz * at + dx * side * 8];
          const ground = groundAt(x, z)?.ground;
          // A sea port has a row of cranes, and a river port only a few in the middle.
          const port = portAt(x, z, 0.385);
          const apart = port?.kind === 'riverPort' ? 110 : 34;
          if (!port || !has(x, z) || ground === 'water' || ground === 'forest' || !isFree(x, z, 20) || quays.some(([a, b]) => Math.hypot(a - x, b - z) < apart)) continue;
          // The arm of a crane reaches out over the water.
          add('crane', x, z, Math.atan2(dx * side, -dz * side) + Math.PI, 1, 1, 1, chance(x, z, 81));
          quays.push([x, z]);
        }
      }
    }
  }
  const isWorks = (x: number, z: number) => groundAt(x, z)?.ground === 'works' && styleAt(towns, x, z).kind !== 'core';
  spread(44, 51, (x, z, luck) => {
    if (luck > 0.86 || !isWorks(x, z) || !isFree(x, z, 14) || isOnRoad(x, z, 16) || quays.some(([a, b]) => Math.hypot(a - x, b - z) < 26)) return;
    const [shade, turn] = [chance(x * 10, z * 10, 52), directionAt(x, z)];
    if (portAt(x, z) && luck < 0.55) {
      for (const [u, v] of [[-7.5, -8], [7.5, -8], [-7.5, 2], [7.5, 2], [-7.5, 12], [7.5, 12]] as const) {
        const [px, pz] = [x + u * Math.cos(turn) + v * Math.sin(turn), z - u * Math.sin(turn) + v * Math.cos(turn)];
        const stack = chance(px * 10, pz * 10, 53);
        if (stack > 0.12) add('containers', px, pz, turn + (stack > 0.6 ? Math.PI : 0), 1, 1, 1, stack);
      }
      return;
    }
    if (isMine(x, z) && luck < 0.16) return add('winding', x, z, turn, 1, 1, 1, shade);
    const isHeavy = isMine(x, z) || chance(Math.floor(x / 260), Math.floor(z / 260), 54) < 0.4;
    if (isHeavy && luck < 0.3) add('chimney', x + 16, z, 0, 3.6, 30 + 26 * shade, 3.6, shade);
    if (isHeavy && luck > 0.7) return add('silo', x, z, turn, 1, 0.8 + 0.5 * shade, 1, shade);
    add('hall', x, z, turn, 26 + 10 * shade, 7 + 4 * luck, 18, shade);
  });
}
