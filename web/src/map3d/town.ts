import { chance } from '../ride/path';
import { isInside, type Points } from '../ride/tiles';
import { type FootKind, footprints, isBerth, isLand } from './footprints';
import { raise } from './bridges';
import type { Edge } from './bridges';
import { type Crossing, findCrossings } from './crossings';
import { type Airfield, createAirfield, lane, strip } from './airfields';
import { Grid } from './grid';
import { widthOf } from './widths';
import { areaOf, type Ground, grounds, type Tile, type Way, type WayKind } from './tile';

// Houses for the real streets of a town. The map has the streets, what the land is used for, and the outlines of large buildings.
// Every smaller house is made up, but always the same one at the same place.

export type Roof = 'gable' | 'hip' | 'flat';
export interface House { x: number; z: number; /** Of its width, against the clock as seen from above. */ turn: number; width: number; depth: number; high: number; roof: Roof; look: 'home' | 'row' | 'flats' | 'hall' | 'shed' | 'school' | 'church'; shade: number }

export const isRoad = (kind: WayKind) => kind !== 'river' && kind !== 'stream' && kind !== 'rail' && kind !== 'tram' && kind !== 'runway' && kind !== 'taxiway';

/** What is in the way: 0 is nothing. */
export const [road, built, wet] = [1, 2, 3] as const;
const allowed = (names: readonly Ground[]) => { const ids = new Set(names.map((g) => grounds.indexOf(g))); return (v: number) => ids.has(v); };
const forHomes = allowed(['homes']);
/** In a town, the map does not say everywhere what the land is used for. Where it is silent beside a street, there are houses. */
const forTown = allowed(['homes', 'none']);
const forRows = allowed(['homes', 'shops', 'none']);
const forWorks = allowed(['works', 'shops']);
const forFreight = allowed(['works', 'shops', 'rails', 'paved']);

/** How far the dense middle of a town reaches, in metres. A village has none. */
export const coreOf = (people: number) => (people < 1800 ? 0 : Math.min(3300, 4 * Math.sqrt(people)));

/** One wagon that stands on a side track. */
export interface Wagon { x: number; z: number; turn: number; luck: number }
export interface Town { houses: House[]; ground: Grid; taken: Grid; wagons: Wagon[]; /** Roads that go over others. */ raised: Map<Way, Edge[]>; crossings: Crossing[]; placed: Placed[]; airfield: Airfield | null }

/** A place of the game that needs ground: a yard, a place to load, or a stop. */
export interface Lot { id: string; kind: FootKind; x: number; z: number; /** The rails or the river from this stop on, for a terminal or a quay. */ along?: Points; /** The place of the game to which it belongs, which has a road. */ near?: { x: number; z: number } }
/** Where it stands: its origin near the gate, and its turn, which looks to the street along Z. */
export interface Placed { id: string; kind: FootKind; x: number; z: number; turn: number; ring: Points; drive: Points; /** From the front of a terminal or a quay to the line, in metres. */ out?: number }
/** The room between its front and the road, and that to everything else. */
const [toWall, margin] = [3.2, 2];
/** A house of the next tile can reach over by so much. */
const edge = 20;
const yardRoads: ReadonlySet<WayKind> = new Set<WayKind>(['street', 'tertiary', 'secondary', 'primary']);
const stopRoads: ReadonlySet<WayKind> = new Set<WayKind>(['ramp', 'motorway', 'trunk']);
/** How far something can stand behind its road, in metres. */
const setBack = [0, 9, 22];

/**
 * Finds the nearest place beside a road where a lot cuts into nothing. A yard looks for room for a large one, so that it
 * stays where it is when it grows. Only where there is none, it looks for less, and in the end for the least harm.
 */
function placeLot(tile: Tile, lot: Lot, taken: Grid, ground: Grid, isRaised: (way: Way) => boolean): (Placed & { isFree: boolean }) | null {
  if (isBerth(lot.kind)) return placeBerth(tile, lot, taken, ground);
  // Own land looks for room for a large one first, so that it stays where it is when it grows. What a company owns is always somewhere.
  if (isLand(lot.kind)) return placeBerth(tile, lot, taken, ground, true) ?? placeBerth(tile, lot, taken, ground) ?? placeBerth(tile, lot, taken, ground, false, Infinity);
  const { instead } = footprints[lot.kind];
  return findRoom(tile, lot, taken, isRaised) ?? (instead ? findRoom(tile, { ...lot, kind: instead }, taken, isRaised) : null);
}

/** So far from the rails, in metres, the cranes of a terminal still reach a train. */
const underCrane = 14;
/**
 * A strip of ground along the rails or along the bank. The made houses do not stand yet, so only what the map knows is in its way: every building
 * counts, and roads and other rails count much more. `hasGrown` asks for the room that it takes when it is large, and `most` is how much may be in its way.
 */
function placeBerth(tile: Tile, { id, kind, along, near }: Lot, taken: Grid, ground: Grid, hasGrown = false, most = 110): (Placed & { isFree: boolean }) | null {
  if (!along || along.length < 4) return null;
  const foot = footprints[kind];
  const { left, front, reach, grown } = foot;
  const [right, back] = hasGrown && grown ? [-grown.left, grown.back] : [foot.right, foot.back];
  // Where the middle of the strip is, seen from its origin
  const [long, deep, shift] = [right - left, front - back, (left + right) / 2];
  // Own land has its own track and its own apron, so it can lie further away.
  const [isQuay, isPlane, isSiding] = [kind === 'quay' || kind.startsWith('boat-'), kind.startsWith('plane-'), kind.startsWith('train-')];
  const isFree = isPlane || isSiding;
  // Its wall should stand in the water along its whole length, because a boat is repaired there.
  const isOwnQuay = kind.startsWith('boat-');
  // From the strip to the line: under a crane, to the middle of a river, or beside the wings of everybody on the taxiway
  const [nearest, farthest] = isQuay ? [8, 110] : isPlane ? [30, 170] : isSiding ? [6, 200] : [5, 45];
  // The way from the river to the port. The own quay has to be on that side.
  const port = isOwnQuay && near ? fromLine(along, near) : null;
  let best: { cost: number; harm: number; out: number; x: number; z: number; turn: number } | null = null;
  let gone = 0;
  for (let i = 2; i < along.length && gone < reach; i += 2) {
    const [ax, az, bx, bz] = [along[i - 2]!, along[i - 1]!, along[i]!, along[i + 1]!];
    const piece = Math.hypot(bx - ax, bz - az);
    if (piece < 1) continue;
    for (let at = (12 - (gone % 12)) % 12; at < piece && gone + at < reach; at += 12) {
      const [x, z] = [ax + ((bx - ax) * at) / piece, az + ((bz - az) * at) / piece];
      // Its direction over its whole length, because a river turns
      const [sx, sz] = spotAlong(along, gone + at - long / 2);
      const [ex, ez] = spotAlong(along, gone + at + long / 2);
      const far = Math.hypot(ex - sx, ez - sz);
      if (far < long * 0.5) continue;
      const [dx, dz] = [(ex - sx) / far, (ez - sz) / far];
      for (const side of [1, -1]) {
        // From the strip to the rails or to the water
        const [nx, nz] = [-dz * side, dx * side];
        const turn = Math.atan2(nx, nz);
        for (let out = nearest; out <= farthest; out += isFree ? 5 : isQuay || out < underCrane ? 2 : 4) {
          const [ox, oz] = [x - nx * out, z - nz * out];
          const ring = rectangle(ox - (nx * deep) / 2, oz - (nz * deep) / 2, turn, long, deep);
          if (ring.some((v) => v < edge || v > tile.size - edge)) continue;
          let [harm, water, odd, dry] = [0, 0, 0, 0];
          for (let u = -12; u <= 12; u++) {
            const [px, pz] = [ox + (dx * u * long) / 25, oz + (dz * u * long) / 25];
            if (isQuay && taken.at(px + nx * 7, pz + nz * 7) === wet) water++;
            if (isOwnQuay && taken.at(px + nx * 3.5, pz + nz * 3.5) !== wet) dry++;
            for (let v = 0; v <= 9; v++) {
              const [vx, vz] = [px - (nx * v * deep) / 9, pz - (nz * v * deep) / 9];
              const value = taken.at(vx, vz);
              const own = ground.at(vx, vz);
              if (forHomes(own)) odd += 7;
              else if (!forFreight(own)) odd++;
              harm += value === 0 ? 0 : value === wet ? (v ? 5 : 1) : value === built ? 1 : 6;
            }
          }
          if (isQuay && water < 17) continue;
          // It belongs to other works, to the side of its place, and not in front of a window. The cranes should reach the train.
          const away = near ? Math.hypot(ox - near.x, oz - near.z) * 0.12 + (port && -nx * port.x - nz * port.z < 0 ? 90 : 0) : 0;
          const cost = harm + odd * 0.15 + dry * 1.6 + away + out * (isQuay ? 0.5 : isFree ? 0.2 : 2.5) + (gone + at) * 0.05 + (isQuay || isFree || out < underCrane ? 0 : 70);
          if (!best || cost < best.cost) best = { cost, harm, out, x: ox, z: oz, turn };
        }
      }
    }
    gone += piece;
  }
  // Nearly half of it may be full of old sheds, which make room for it. Otherwise the place stays as it is.
  if (!best || best.harm > most) return null;
  const { turn, out } = best;
  // The ground that it takes today, seen from its origin
  const [wide, now] = [foot.right - left, front - foot.back];
  const [x, z] = [best.x - Math.cos(turn) * shift, best.z + Math.sin(turn) * shift];
  const middle = (left + foot.right) / 2;
  const ring = rectangle(x + Math.cos(turn) * middle - (Math.sin(turn) * now) / 2, z - Math.sin(turn) * middle - (Math.cos(turn) * now) / 2, turn, wide, now);
  // It needs no drive of its own.
  return { id, kind, x, z, turn, ring, drive: rectangle(x - Math.sin(turn) * now, z - Math.cos(turn) * now, turn, 7, 2), isFree: false, out };
}
/** From the nearest point of a line to a place, in metres. */
function fromLine(points: Points, { x, z }: { x: number; z: number }): { x: number; z: number } {
  let best = { x: 0, z: 0, far: Infinity };
  for (let i = 2; i < points.length; i += 2) {
    const [ax, az, bx, bz] = [points[i - 2]!, points[i - 1]!, points[i]!, points[i + 1]!];
    const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / ((bx - ax) ** 2 + (bz - az) ** 2 || 1)));
    const [dx, dz] = [x - ax - (bx - ax) * t, z - az - (bz - az) * t];
    const far = Math.hypot(dx, dz);
    if (far < best.far) best = { x: dx, z: dz, far };
  }
  return best;
}
/** The place after some metres of a line, or before its beginning in the same direction. */
function spotAlong(points: Points, metres: number): [x: number, z: number] {
  let rest = metres;
  for (let i = 2; ; i += 2) {
    const [ax, az, bx, bz] = [points[i - 2]!, points[i - 1]!, points[i]!, points[i + 1]!];
    const long = Math.hypot(bx - ax, bz - az) || 1;
    if (rest <= long || i + 2 >= points.length) return [ax + ((bx - ax) * rest) / long, az + ((bz - az) * rest) / long];
    rest -= long;
  }
}

function findRoom(tile: Tile, lot: Lot, taken: Grid, isRaised: (way: Way) => boolean): (Placed & { isFree: boolean }) | null {
  const { left, right, back, front, gate, reach, isNeeded, grown } = footprints[lot.kind];
  const isStop = lot.kind === 'services' || lot.kind === 'rest_area' || lot.kind === 'parking' || lot.kind === 'fuel';
  const spots: { far: number; ox: number; oz: number; turn: number; drive: () => Points }[] = [];
  for (const way of tile.ways) {
    const { box: b, points } = way;
    // A stop can lie at a slip road, or at the motorway itself where the map has no road to it.
    if (!(yardRoads.has(way.kind) || (isStop && stopRoads.has(way.kind))) || way.isBridge || way.isTunnel || isRaised(way)) continue;
    if (b[0] > lot.x + reach || b[2] < lot.x - reach || b[1] > lot.z + reach || b[3] < lot.z - reach) continue;
    for (let i = 2; i < points.length; i += 2) {
      const [ax, az, bx, bz] = [points[i - 2]!, points[i - 1]!, points[i]!, points[i + 1]!];
      const long = Math.hypot(bx - ax, bz - az);
      if (long < 1) continue;
      const [dx, dz] = [(bx - ax) / long, (bz - az) / long];
      const count = Math.max(1, Math.round(long / (isStop ? 4 : 10))); // stops are small and fit into small gaps
      for (let k = 0; k < count; k++) {
        const [x, z] = [ax + dx * long * ((k + 0.5) / count), az + dz * long * ((k + 0.5) / count)];
        const away = Math.hypot(x - lot.x, z - lot.z);
        if (away > reach) continue;
        for (const side of [1, -1]) for (const behind of setBack) {
          const [nx, nz] = [-dz * side, dx * side];
          const turn = Math.atan2(-nx, -nz);
          const gap = widthOf[way.kind] / 2 + toWall + behind;
          const out = gap + front;
          spots.push({
            far: away + behind * 1.5, turn, ox: x + nx * out - Math.cos(turn) * gate, oz: z + nz * out + Math.sin(turn) * gate,
            drive: () => rectangle(x + (nx * gap) / 2, z + (nz * gap) / 2, turn, 9, gap + 1),
          });
        }
      }
    }
  }
  spots.sort((a, b) => a.far - b.far);
  const middle = (toLeft: number, toBack: number, { ox, oz, turn }: (typeof spots)[number]): [x: number, z: number] => {
    const [cx, cz, cos, sin] = [(right + toLeft) / 2, (front + toBack) / 2, Math.cos(turn), Math.sin(turn)];
    return [ox + cx * cos + cz * sin, oz - cx * sin + cz * cos];
  };
  /** How much is in its way, up to a limit. Beyond the edge of the tile, nobody knows what is there. */
  const harmOf = (toLeft: number, toBack: number, spot: (typeof spots)[number], limit: number): number => {
    const [wide, deep] = [right - toLeft + 2 * margin, front - toBack + 2 * margin];
    const [mx, mz] = middle(toLeft, toBack, spot);
    if (rectangle(mx, mz, spot.turn, wide, deep).some((v) => v < edge || v > tile.size - edge)) return Infinity;
    const [cos, sin, nu, nv] = [Math.cos(spot.turn), Math.sin(spot.turn), Math.ceil(wide / 1.8), Math.ceil(deep / 1.8)];
    let harm = 0;
    for (let i = 0; i <= nu; i++) for (let k = 0; k <= nv; k++) {
      const [u, v] = [(i / nu - 0.5) * wide, (k / nv - 0.5) * deep];
      const value = taken.at(mx + u * cos + v * sin, mz - u * sin + v * cos);
      if (value && (harm += value === built ? 1 : 12) >= limit) return harm;
    }
    return harm;
  };
  /** Most places are full, and a few points say so already. */
  const isFull = (toLeft: number, toBack: number, spot: (typeof spots)[number]): boolean => {
    const [mx, mz] = middle(toLeft, toBack, spot);
    const [cos, sin, wide, deep] = [Math.cos(spot.turn), Math.sin(spot.turn), right - toLeft, front - toBack];
    for (let i = -2; i <= 2; i++) for (let k = -1; k <= 1; k++) if (taken.at(mx + (i / 4) * wide * cos + (k / 2) * deep * sin, mz - (i / 4) * wide * sin + (k / 2) * deep * cos)) return true;
    return false;
  };
  const hasRoom = (toLeft: number, toBack: number) => (spot: (typeof spots)[number]) => !isFull(toLeft, toBack, spot) && harmOf(toLeft, toBack, spot, 1) === 0;
  let found = (grown && spots.find(hasRoom(grown.left, grown.back))) ?? spots.find(hasRoom(left, back));
  const isFree = found !== undefined;
  if (!found && isNeeded) {
    let least = Infinity;
    for (const spot of spots) {
      const harm = harmOf(left, back, spot, least);
      if (harm < least) [least, found] = [harm, spot];
    }
  }
  if (!found) return null;
  const { ox, oz, turn } = found;
  return { id: lot.id, kind: lot.kind, x: ox, z: oz, turn, ring: rectangle(...middle(left, back, found), turn, right - left, front - back), drive: found.drive(), isFree };
}

/** Whether two shapes have some ground in common. */
export function doMeet(ring: Points, rings: readonly Points[]): boolean {
  const other = rings[0]!;
  for (let i = 0; i < other.length; i += 2) if (isInside([ring], other[i]!, other[i + 1]!)) return true;
  for (let i = 0; i < ring.length; i += 2) if (isInside(rings, ring[i]!, ring[i + 1]!)) return true;
  const sideOf = (ax: number, az: number, bx: number, bz: number, x: number, z: number) => (bx - ax) * (z - az) - (bz - az) * (x - ax) > 0;
  for (let i = 0, k = ring.length - 2; i < ring.length; k = i, i += 2) for (let m = 0, n = other.length - 2; m < other.length; n = m, m += 2) {
    const [ax, az, bx, bz, cx, cz, dx, dz] = [ring[k]!, ring[k + 1]!, ring[i]!, ring[i + 1]!, other[n]!, other[n + 1]!, other[m]!, other[m + 1]!];
    if (sideOf(ax, az, bx, bz, cx, cz) !== sideOf(ax, az, bx, bz, dx, dz) && sideOf(cx, cz, dx, dz, ax, az) !== sideOf(cx, cz, dx, dz, bx, bz)) return true;
  }
  return false;
}

export function createTown(tile: Tile, lots: readonly Lot[] = []): Town {
  const { size } = tile;
  const [ground, taken] = [new Grid(size, 3), new Grid(size, 1.5)];
  for (const { ground: kind, rings } of tile.areas) ground.fill(rings, grounds.indexOf(kind));
  // The direction of the nearest street, in large cells
  const directions = new Grid(size, 45);
  for (const way of tile.ways) {
    if (way.isTunnel) continue;
    const isWet = way.kind === 'river' || way.kind === 'stream';
    // Airports come later, when all roads are known.
    if (way.kind === 'runway' || way.kind === 'taxiway') continue;
    taken.line(way.points, widthOf[way.kind] / 2 + (isWet ? 2 : 1), isWet ? wet : road);
    if (!isRoad(way.kind) || way.kind === 'track') continue;
    for (let i = 2; i < way.points.length; i += 2) {
      const [ax, az, bx, bz] = [way.points[i - 2]!, way.points[i - 1]!, way.points[i]!, way.points[i + 1]!];
      const turn = ((Math.atan2(az - bz, bx - ax) % Math.PI) + Math.PI) % Math.PI;
      directions.line([ax, az, bx, bz], 40, 1 + Math.round((turn / Math.PI) * 250));
    }
  }
  // Banks need more room than the road on them.
  const raised = raise(tile);
  for (const [way, edges] of raised) for (const { ax, az, bx, bz, from, to } of edges) {
    if (way.isTunnel) continue;
    const lift = Math.max(from, to);
    if (lift > 0.2) taken.line([ax, az, bx, bz], widthOf[way.kind] / 2 + 1 + (way.isBridge ? 1 : lift * 1.5), road);
    else if (Math.min(from, to) < -0.2) taken.line([ax, az, bx, bz], widthOf[way.kind] / 2 + 3, road);
  }
  // Around a level crossing, one has to see the train.
  const crossings = findCrossings(tile, raised);
  for (const { ends: [a, b] } of crossings) taken.line([a.x, a.z, b.x, b.z], 8, road);
  // Nobody lives on the island of a roundabout.
  for (const { points, box, kind } of tile.ways) {
    if (!isRoad(kind) || Math.max(box[2] - box[0], box[3] - box[1]) > 75 || points.length < 8) continue;
    let bend = 0;
    for (let i = 4; i < points.length; i += 2) {
      const [ax, az, bx, bz] = [points[i - 2]! - points[i - 4]!, points[i - 1]! - points[i - 3]!, points[i]! - points[i - 2]!, points[i + 1]! - points[i - 1]!];
      bend += Math.atan2(ax * bz - az * bx, ax * bx + az * bz);
    }
    if (Math.abs(bend) > 2.6) taken.fill([points], road);
  }
  for (const { rings } of tile.buildings) taken.fill(rings, built);
  for (const { ground: kind, rings } of tile.areas) if (kind === 'water') taken.fill(rings, wet);
  for (const { kind, points, isTunnel } of tile.ways) if (!isTunnel && kind === 'taxiway') taken.line(points, widthOf.taxiway / 2, lane);
  for (const { kind, points, isTunnel } of tile.ways) if (!isTunnel && kind === 'runway') taken.line(points, widthOf.runway / 2 + 12, strip);
  const airfield = createAirfield(tile, ground, taken);
  // The places of the game come before everything that is made up, in the order of the list. So a new one at its end never moves the others.
  const placed: Placed[] = [];
  for (const lot of lots) {
    const found = placeLot(tile, lot, taken, ground, (way) => raised.has(way));
    if (!found) continue;
    const { isFree, ...spot } = found;
    placed.push(spot);
    const { ring, drive } = spot;
    tile.buildings = tile.buildings.filter(({ rings }) => !doMeet(drive, rings) && (isFree || !doMeet(ring, rings)));
    const [x, z] = [0, 1].map((k) => (ring[k]! + ring[k + 4]!) / 2) as [number, number];
    const long = Math.hypot(ring[0]! - x, ring[1]! - z);
    taken.fill([ring.map((v, i) => { const c = i % 2 ? z : x; return c + (v - c) * (1 + (2 * margin) / long); })], road);
    // Trees have wide crowns.
    const [ax, az, bx, bz, cx, cz, dx, dz] = drive as unknown as [number, number, number, number, number, number, number, number];
    taken.line([(ax + bx) / 2, (az + bz) / 2, (cx + dx) / 2, (cz + dz) / 2], 9, road);
  }
  const directionAt = (x: number, z: number) => {
    for (const far of [0, 45, 90, 150]) for (const [a, b] of far ? [[1, 0], [-1, 0], [0, 1], [0, -1]] : [[0, 0]]) {
      const v = directions.at(x + a! * far, z + b! * far);
      if (v) return ((v - 1) / 250) * Math.PI;
    }
    return 0;
  };

  const houses: House[] = [];
  const add = (house: House, isFine: (v: number) => boolean): boolean => {
    const { x, z, turn, width, depth } = house;
    if (x < 0 || z < 0 || x >= size || z >= size) return false;
    if (!ground.every(x, z, turn, width, depth, isFine) || !taken.every(x, z, turn, width - 0.6, depth - 0.6, (v) => v === 0)) return false;
    taken.fill([rectangle(x, z, turn, width, depth)], built);
    houses.push(house);
    return true;
  };

  const cities = tile.places.filter((p) => !p.isPart && p.people > 0);
  for (const { x, z, people } of cities) {
    if (people < 400) continue;
    // The church stands near the middle, at the first free place.
    const large = people > 60_000 ? 1.5 : people > 8000 ? 1.2 : 1;
    for (let k = 0; k < 60; k++) {
      const [far, at] = [k * 4, k * 2.4];
      if (add({ x: x + Math.cos(at) * far, z: z + Math.sin(at) * far, turn: directionAt(x, z), width: 26 * large, depth: 12 * large, high: 9 * large, roof: 'gable', look: 'church', shade: chance(x, z, 61) }, () => true)) break;
    }
  }
  /** From 0 at the edge of the dense part to 1 in the middle, and how large the town is. */
  const middleAt = (x: number, z: number) => {
    let [deep, people, beside, isTown] = [0, 0, 0, false];
    for (const c of cities) {
      const core = coreOf(c.people);
      if (!core) continue;
      const far = Math.hypot(c.x - x, c.z - z) / core;
      if (far < 1 && 1 - far > deep) [deep, people] = [1 - far, c.people];
      if (far < 2.4 && c.people > 15_000) beside = Math.max(beside, c.people);
      isTown ||= far < 1.7;
    }
    return { deep, people, beside, isTown };
  };

  const rank: Partial<Record<WayKind, number>> = { primary: 0, secondary: 1, tertiary: 2, street: 3, path: 4 };
  const streets = tile.ways.filter((w) => rank[w.kind] !== undefined && !w.isTunnel && !w.isBridge).sort((a, b) => rank[a.kind]! - rank[b.kind]!);
  for (const way of streets) for (const side of [1, -1] as const) alongWay(way, (at, long) => {
    const [px, pz, dx, dz] = at(0);
    const { deep, people, beside, isTown } = middleAt(px, pz);
    const isHome = isTown ? forTown : forHomes;
    const [luck, more] = [chance(px * 3, pz * 3, 42 + side), chance(px * 5, pz * 5, 47 + side)];
    const place = (width: number, depth: number, back: number): [number, number, number] => {
      const [mx, mz, ux, uz] = at(width / 2);
      const out = widthOf[way.kind] / 2 + back + depth / 2;
      return [mx - uz * side * out, mz + ux * side * out, Math.atan2(-uz, ux)];
    };
    void [dx, dz];
    if (deep > 0) {
      // Rows of houses that touch each other
      const [width, depth] = [11 + 8 * luck, 11 + 3 * more];
      if (width > long) return long + 1;
      const [x, z, turn] = place(width, depth, 2.4);
      const floors = (people > 400_000 ? 4 : people > 40_000 ? 3 : 2) + (deep > 0.5 ? 1 : 0) + (more > 0.7 ? 1 : 0) - (more < 0.2 ? 1 : 0);
      if (more > 0.18 + deep * 0.75 + 0.35 || !add({ x, z, turn, width, depth, high: floors * 3 + 0.5, roof: more > 0.9 ? 'flat' : 'gable', look: 'row', shade: luck }, forRows)) return 4;
      return width;
    }
    const patch = chance(Math.floor(px / 330), Math.floor(pz / 330), 46);
    if (beside && patch < 0.24 && way.kind !== 'path') {
      // Blocks of flats
      const isTall = chance(Math.floor(px / 330), Math.floor(pz / 330), 48) > 0.55;
      const [width, depth] = isTall && luck < 0.4 ? [22, 18] : [38 + 26 * luck, 12.5];
      const [x, z, turn] = place(width, depth, 11);
      return add({ x, z, turn, width, depth, high: (isTall ? 8 + Math.floor(more * 5) : 4 + Math.floor(more * 2)) * 3 + 0.7, roof: 'flat', look: 'flats', shade: more }, isHome) ? width + 20 : 9;
    }
    // Houses with a garden
    const [width, depth] = [9 + 3.5 * luck, 8.5 + 2.5 * more];
    const [x, z, turn] = place(width, depth, 4.5 + 3.5 * chance(px, pz, 44));
    // Some stand with their gable to the street.
    const isAcross = more > 0.62;
    if (!add({ x, z, turn: turn + (isAcross ? Math.PI / 2 : 0), width, depth, high: luck > 0.45 ? 6.3 : 3.3, roof: luck > 0.93 ? 'flat' : more < 0.2 ? 'hip' : 'gable', look: 'home', shade: chance(px * 7, pz * 7, 45) }, isHome)) return 5;
    if (luck < 0.55) {
      const [sx, sz, st] = place(5.5, 4, 22 + 6 * more);
      add({ x: sx, z: sz, turn: st, width: 5.5, depth: 4, high: 2.5, roof: luck < 0.25 ? 'flat' : 'gable', look: 'shed', shade: more }, isHome);
    }
    return width + 4.5 + 6 * more;
  });

  // A second row behind the first one in the middle of a town
  for (const { x, z, turn, look, shade } of [...houses]) {
    if (look !== 'row' || shade > 0.6) continue;
    for (const side of [1, -1]) {
      const [bx, bz] = [x + Math.sin(turn) * 17 * side, z + Math.cos(turn) * 17 * side];
      if (add({ x: bx, z: bz, turn, width: 9 + 6 * shade, depth: 8, high: shade < 0.3 ? 6.4 : 9.4, roof: shade < 0.3 ? 'flat' : 'gable', look: 'row', shade: (shade * 7) % 1 }, forRows)) break;
    }
  }
  // Schools and hospitals, where the map has no building of its own
  for (const { ground: kind, rings } of tile.areas) {
    if (kind !== 'school' || areaOf(rings[0]!) < 1500) continue;
    const ring = rings[0]!;
    const [x, z] = [0, 1].map((k) => ring.filter((_, i) => i % 2 === k).reduce((a, b) => a + b, 0) / (ring.length / 2)) as [number, number];
    const turn = directionAt(x, z);
    const isFine = allowed(['school']);
    if (add({ x, z, turn, width: 42, depth: 13, high: 9.6, roof: 'flat', look: 'school', shade: chance(x, z, 71) }, isFine)) {
      add({ x: x + Math.sin(turn) * 20 + Math.cos(turn) * 13, z: z + Math.cos(turn) * 20 - Math.sin(turn) * 13, turn, width: 13, depth: 26, high: 6.6, roof: 'flat', look: 'school', shade: chance(x, z, 71) }, isFine);
    }
  }
  // Smaller halls beside the large ones
  const apart = 31;
  for (let a = 0; a < size / apart; a++) for (let b = 0; b < size / apart; b++) {
    const [x, z] = [(a + 0.5) * apart, (b + 0.5) * apart];
    if (!forWorks(ground.at(x, z))) continue;
    const [luck, shade] = [chance(a, b, 51), chance(a, b, 52)];
    if (luck > 0.62) continue;
    add({ x, z, turn: directionAt(x, z), width: 14 + 16 * shade, depth: 11 + 9 * luck, high: 4.5 + 4.5 * shade, roof: luck < 0.16 ? 'gable' : 'flat', look: 'hall', shade }, forWorks);
  }
  // Side tracks lie beside those of the map, as many as the land of the railway has room for. On some of them stand wagons.
  const wagons: Wagon[] = [];
  const nearRoad = crossings.map(({ ends: [a, b] }) => [(a.x + b.x) / 2, (a.z + b.z) / 2] as const);
  const isRails = (x: number, z: number) => ground.at(x, z) === grounds.indexOf('rails') && !nearRoad.some(([px, pz]) => (px - x) ** 2 + (pz - z) ** 2 < 58 * 58);
  const full = new Grid(size, 3);
  for (const way of tile.ways) if (way.kind === 'rail' && !way.isTunnel) full.line(way.points, 3.4, 1);
  // No wagon stands on a terminal or on somebody's land.
  for (const { ring } of placed) full.fill([ring], 1);
  for (const way of tile.ways) {
    if (way.kind !== 'rail' || way.isTunnel || way.isBridge) continue;
    for (const track of sideTracks) {
      const line = shifted(way.points, track * trackApart);
      // Whole trains with some room between them
      const spots: { x: number; z: number; dx: number; dz: number; isFree: boolean }[] = [];
      let left = 0;
      for (let i = 2; i < line.length; i += 2) {
        const [ax, az, bx, bz] = [line[i - 2]!, line[i - 1]!, line[i]!, line[i + 1]!];
        const long = Math.hypot(bx - ax, bz - az);
        if (long < 0.01) continue;
        const [dx, dz] = [(bx - ax) / long, (bz - az) / long];
        let s = left;
        for (; s < long; s += 14.6) {
          const [x, z] = [ax + dx * s, az + dz * s];
          spots.push({ x, z, dx, dz, isFree: [-8, 0, 8].every((k) => isRails(x + dx * k - dz * 2, z + dz * k + dx * 2) && isRails(x + dx * k + dz * 2, z + dz * k - dx * 2) && !full.at(x + dx * k, z + dz * k) && taken.at(x + dx * k, z + dz * k) !== built) });
        }
        left = s - long;
      }
      for (let from = 0; from < spots.length;) {
        const { x, z, isFree } = spots[from]!;
        let until = from;
        while (until < spots.length && until - from < 22 && spots[until]!.isFree) until++;
        const [luck, more] = [chance(x, z, 77), chance(x, z, 79)];
        if (!isFree || until - from < 5) { from = until + 1; continue; }
        if (luck < 0.42) for (const { x: wx, z: wz, dx, dz } of spots.slice(from, from + Math.max(5, Math.round((until - from) * (0.5 + 0.5 * more))))) {
          wagons.push({ x: wx, z: wz, turn: Math.atan2(-dz, dx), luck: (more * 5 + (chance(wx, wz, 80) < 0.12 ? 0.4 : 0)) % 1 });
          full.line([wx - dx * 8, wz - dz * 8, wx + dx * 8, wz + dz * 8], 2.6, 1);
        }
        from = until + 2;
      }
    }
  }
  return { houses, ground, taken, wagons, raised, crossings, placed, airfield };
}

/** Metres from one track to the next, and the tracks beside one of the map. */
export const trackApart = 4.9;
export const sideTracks = [1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6, 7, -7];

/** The same line some metres to its right. */
export function shifted(points: Points, by: number): Points {
  return points.map((v, i) => {
    const k = i & ~1;
    const [a, b] = [Math.max(0, k - 2), Math.min(points.length - 2, k + 2)];
    const [dx, dz] = [points[b]! - points[a]!, points[b + 1]! - points[a + 1]!];
    const long = Math.hypot(dx, dz) || 1;
    return i % 2 ? v + (dx / long) * by : v - (dz / long) * by;
  });
}

/** The corners of a turned box, one after the other. */
export function rectangle(x: number, z: number, turn: number, width: number, depth: number): Points {
  const [cos, sin, u, v] = [Math.cos(turn), Math.sin(turn), width / 2, depth / 2];
  return [[-u, -v], [-u, v], [u, v], [u, -v]].flatMap(([a, b]) => [x + a! * cos + b! * sin, z - a! * sin + b! * cos]);
}

/** Walks along a street. What it is told says how many metres to go on. It gives the place and the direction some metres ahead. */
function alongWay({ points }: Way, see: (at: (ahead: number) => [x: number, z: number, dx: number, dz: number], left: number) => number): void {
  const along = [0];
  for (let i = 2; i < points.length; i += 2) along.push(along.at(-1)! + Math.hypot(points[i]! - points[i - 2]!, points[i + 1]! - points[i - 1]!));
  const total = along.at(-1)!;
  let k = 1;
  for (let s = 5; s < total - 5;) {
    while (k < along.length - 1 && along[k]! < s) k++;
    const start = s;
    const first = k;
    s += Math.max(2, see((ahead) => {
      let i = first;
      while (i < along.length - 1 && along[i]! < start + ahead) i++;
      const long = along[i]! - along[i - 1]! || 1;
      const [ax, az, bx, bz] = [points[i * 2 - 2]!, points[i * 2 - 1]!, points[i * 2]!, points[i * 2 + 1]!];
      const t = (start + ahead - along[i - 1]!) / long;
      return [ax + (bx - ax) * t, az + (bz - az) * t, (bx - ax) / long, (bz - az) / long];
    }, total - 5 - s));
  }
}
