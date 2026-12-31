import { parts, type SolidBuilder, hex, shaded } from './solid';
import type { Box } from '../ride/tiles';
import type { Tile, Way } from './tile';
import { widthOf } from './widths';

// Roads and railways that cross each other. The map knows which part of a line is a bridge, but not how high it is. So a bridge is high
// enough for what is below it, and the road goes up to it and down again on a bank.

/** Metres that a road needs for one metre up. Trains need more. */
const [slopeOfRoad, slopeOfRail] = [17, 34];
const isRail = ({ kind }: Way) => kind === 'rail';
const isWet = ({ kind }: Way) => kind === 'river' || kind === 'stream';
/** Near a bridge, a road has a corner at least every so many metres, so that it can go up softly. */
const fine = 11;
/** So near below a bridge, in metres along it, a road stays on the ground. */
const below = 26;

/** A part of a road that lies above the land, with its height at both ends. */
export interface Edge { ax: number; az: number; bx: number; bz: number; long: number; from: number; to: number }
interface Corner { x: number; z: number; way: Way; /** Metres above the land. */ lift: number; isBridge: boolean; /** A bridge goes over it. */ isBelow: boolean; dx: number; dz: number; next: [corner: number, long: number][] }

const cellOf = (x: number, z: number) => Math.floor(x / 24) * 100_003 + Math.floor(z / 24);

/** All roads and railways with a part above the land. */
export function raise(tile: Tile): Map<Way, Edge[]> {
  const lines = tile.ways.filter((w) => !w.isTunnel && !isWet(w) && w.kind !== 'track' && w.kind !== 'tram' && w.kind !== 'path');
  const heights = new Map<Way, number>();
  const crossings: { way: Way; x: number; z: number }[] = [];
  // Large ones come first. A bridge over a bridge is higher than that one.
  const bridges = lines.filter((w) => w.isBridge).sort((a, b) => widest(b.box) - widest(a.box));
  for (const bridge of bridges) {
    let high = 0;
    for (const other of tile.ways) {
      if (other === bridge || other.isTunnel || !touches(other.box, bridge.box)) continue;
      const under = other.isBridge ? heights.get(other) : 0;
      if (under === undefined) continue;
      const at = cross(bridge, other);
      if (!at) continue;
      high = Math.max(high, under + (isWet(other) ? 3.4 : isRail(other) ? 6.8 : 6));
      if (!other.isBridge && !isWet(other)) crossings.push({ way: other, ...at });
    }
    heights.set(bridge, Math.min(14, high || 3.4));
  }
  if (!bridges.length) return new Map();

  // Corners of all roads around the bridges
  const reach = 14 * slopeOfRail;
  const near = lines.filter((w) => bridges.some((b) => touches(w.box, [b.box[0] - reach, b.box[1] - reach, b.box[2] + reach, b.box[3] + reach])));
  const corners: Corner[] = [];
  const known = new Map<string, number[]>();
  const ofWay = new Map<Way, number[]>();
  for (const way of near) {
    const { points } = way;
    const list: number[] = [];
    const add = (x: number, z: number, dx: number, dz: number, long: number, isReal: boolean) => {
      const id = corners.push({ x, z, way, lift: heights.get(way) ?? 0, isBridge: heights.has(way), isBelow: false, dx, dz, next: [] }) - 1;
      const before = list.at(-1);
      if (before !== undefined) { corners[before]!.next.push([id, long]); corners[id]!.next.push([before, long]); }
      list.push(id);
      if (!isReal) return;
      // Roads that share a corner are joined there.
      const key = `${isRail(way) ? 'r' : ''}${Math.round(x * 2)} ${Math.round(z * 2)}`;
      const others = known.get(key);
      if (!others) return void known.set(key, [id]);
      for (const other of others) { corners[other]!.next.push([id, 0]); corners[id]!.next.push([other, 0]); }
      others.push(id);
    };
    for (let i = 0; i < points.length; i += 2) {
      const k = Math.max(2, i);
      const [ax, az, bx, bz] = [points[k - 2]!, points[k - 1]!, points[k]!, points[k + 1]!];
      const long = Math.hypot(bx - ax, bz - az) || 1;
      const [dx, dz] = [(bx - ax) / long, (bz - az) / long];
      if (!i) { add(ax, az, dx, dz, 0, true); continue; }
      const count = Math.max(1, Math.ceil(long / fine));
      for (let n = 1; n <= count; n++) add(ax + ((bx - ax) * n) / count, az + ((bz - az) * n) / count, dx, dz, long / count, n === count);
    }
    ofWay.set(way, list);
  }
  for (const { way, x, z } of crossings) for (const id of ofWay.get(way) ?? []) { const c = corners[id]!; if (!c.isBridge && Math.hypot(c.x - x, c.z - z) < below) c.isBelow = true; }
  const cells = new Map<number, number[]>();
  corners.forEach(({ x, z }, id) => { const key = cellOf(x, z); const list = cells.get(key); if (list) list.push(id); else cells.set(key, [id]); });

  // From the bridges down along all roads. What runs close beside a raised road is raised with it, or it would lie under its bank.
  const open = corners.flatMap((c, id) => (c.isBridge ? [id] : []));
  for (let k = 0; k < open.length; k++) {
    const c = corners[open[k]!]!;
    const slope = isRail(c.way) ? slopeOfRail : slopeOfRoad;
    const give = (id: number, lift: number) => { const to = corners[id]!; if (to.isBridge || to.isBelow || lift < to.lift + 0.05) return; to.lift = lift; open.push(id); };
    for (const [id, long] of c.next) give(id, c.lift - long / slope);
    if (c.isBridge || c.lift < 0.6 || isRail(c.way)) continue;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const id of cells.get(cellOf(c.x + a * 24, c.z + b * 24)) ?? []) {
      const to = corners[id]!;
      if (to.way === c.way || isRail(to.way) || Math.abs(to.dx * c.dx + to.dz * c.dz) < 0.88) continue;
      const free = Math.hypot(to.x - c.x, to.z - c.z) - (widthOf[to.way.kind] + widthOf[c.way.kind]) / 2;
      if (free < 5) give(id, c.lift - Math.max(0, free) * 0.12 - 0.1);
    }
  }
  const raised = new Map<Way, Edge[]>();
  for (const [way, list] of ofWay) {
    if (!list.some((id) => corners[id]!.lift > 0.3)) continue;
    // Without this, a road would have an edge where it begins to go up.
    const lifts = list.map((id) => corners[id]!.lift);
    const soft = heights.has(way) ? lifts : lifts.map((v, i) => (i === 0 || i === lifts.length - 1 ? v : (lifts[Math.max(0, i - 2)]! + 2 * lifts[i - 1]! + 2 * v + 2 * lifts[i + 1]! + lifts[Math.min(lifts.length - 1, i + 2)]!) / 8));
    raised.set(way, list.slice(1).map((id, i) => {
      const [a, b] = [corners[list[i]!]!, corners[id]!];
      return { ax: a.x, az: a.z, bx: b.x, bz: b.z, long: Math.hypot(b.x - a.x, b.z - a.z), from: soft[i]!, to: soft[i + 1]! };
    }));
  }
  return raised;
}

const widest = (b: Box) => Math.max(b[2] - b[0], b[3] - b[1]);
const touches = (a: Box, b: Box) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
/** Where two lines cross, or null. */
function cross(a: Way, b: Way): { x: number; z: number } | null {
  const [p, q] = [a.points, b.points];
  for (let i = 2; i < p.length; i += 2) for (let k = 2; k < q.length; k += 2) {
    const [ax, az, bx, bz, cx, cz, dx, dz] = [p[i - 2]!, p[i - 1]!, p[i]!, p[i + 1]!, q[k - 2]!, q[k - 1]!, q[k]!, q[k + 1]!];
    const side = (x: number, z: number, x0: number, z0: number, x1: number, z1: number) => (x1 - x0) * (z - z0) - (z1 - z0) * (x - x0);
    const [s, t, u, v] = [side(ax, az, cx, cz, dx, dz), side(bx, bz, cx, cz, dx, dz), side(cx, cz, ax, az, bx, bz), side(dx, dz, ax, az, bx, bz)];
    // Lines that only share an end do not cross.
    if (s * t < 0 && u * v < 0) { const k = s / (s - t); return { x: ax + (bx - ax) * k, z: az + (bz - az) * k }; }
  }
  return null;
}

/** The height of a road at the beginning of each of its parts of about ten metres, above the sea. A bridge goes straight from one end to the other. */
export function deckOf(way: Way, edges: readonly Edge[], landAt: (x: number, z: number) => number): { x: number; z: number; y: number; land: number; lift: number }[] {
  const points = [...edges.map(({ ax, az, from }) => ({ x: ax, z: az, lift: from })), ...edges.slice(-1).map(({ bx, bz, to }) => ({ x: bx, z: bz, lift: to }))]
    .map(({ x, z, lift }) => { const land = landAt(x, z); return { x, z, y: land + lift, land, lift }; });
  if (way.isBridge && points.length > 1) {
    const [first, last] = [points[0]!.y, points.at(-1)!.y];
    points.forEach((p, i) => { p.y = Math.max(p.land + 2, first + (last - first) * (i / (points.length - 1))); p.lift = p.y - p.land; });
  }
  return points;
}

const [asphalt, bank, concrete, edge, ballast, steel, line] = ['#74797e', '#8c9d66', '#b4b2a9', '#c9c7be', '#9b9083', '#5b5650', '#e6e8e8'].map(hex) as [ReturnType<typeof hex>, ReturnType<typeof hex>, ReturnType<typeof hex>, ReturnType<typeof hex>, ReturnType<typeof hex>, ReturnType<typeof hex>, ReturnType<typeof hex>];

/** Draws the parts of a raised road whose middle lies in a box. */
export function addRaised(to: SolidBuilder, way: Way, width: number, edges: readonly Edge[], box: Box, landAt: (x: number, z: number) => number, isNear: boolean, roomAt: (x: number, z: number, dx: number, dz: number, most: number) => number): void {
  const deck = deckOf(way, edges, landAt);
  const half = width / 2 + (isRail(way) ? 0.2 : 0.7);
  // To the right of the road at each point, so that its parts have no gaps in a bend
  const sides = deck.map((_, i) => {
    const [a, b] = [deck[Math.max(0, i - 1)]!, deck[Math.min(deck.length - 1, i + 1)]!];
    const long = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    return [-(b.z - a.z) / long, (b.x - a.x) / long] as const;
  });
  const top = isRail(way) ? ballast : asphalt;
  for (let i = 0; i + 1 < deck.length; i++) {
    const [p, q, [px, pz], [qx, qz]] = [deck[i]!, deck[i + 1]!, sides[i]!, sides[i + 1]!];
    const [mx, mz] = [(p.x + q.x) / 2, (p.z + q.z) / 2];
    if (mx < box[0] || mz < box[1] || mx >= box[2] || mz >= box[3] || (p.lift < 0.2 && q.lift < 0.2)) continue;
    const at = (end: 0 | 1, out: number, y: number) => (end ? [q.x + qx * out, y, q.z + qz * out] : [p.x + px * out, y, p.z + pz * out]);
    const [y0, y1] = [p.y + 0.22, q.y + 0.22];
    const strip = (from: number, until: number, up: number, colour: typeof asphalt) => to.face([...at(0, until, y0 + up), ...at(1, until, y1 + up), ...at(1, from, y1 + up), ...at(0, from, y0 + up)], colour, parts.plain);
    strip(-half, half, 0, top);
    if (isNear && isRail(way)) for (const s of [-0.75, 0.75]) strip(s - 0.09, s + 0.09, 0.12, steel);
    if (isNear && !isRail(way) && way.kind !== 'street') {
      for (const s of [-1, 1]) strip(s * (width / 2 - 0.5) - 0.12, s * (width / 2 - 0.5) + 0.12, 0.04, line);
      if (i % 2 && !way.isOneWay) strip(-0.12, 0.12, 0.04, line);
    }
    for (const side of [1, -1]) {
      const face = (corners: number[][], colour: typeof asphalt) => to.face((side > 0 ? corners : [...corners].reverse()).flat(), colour, parts.plain);
      if (way.isBridge) {
        face([at(0, side * half, y0 - 1.1), at(1, side * half, y1 - 1.1), at(1, side * half, y1 + 0.85), at(0, side * half, y0 + 0.85)], edge);
        // The inner side of the wall
        face([at(1, side * (half - 0.25), y1), at(0, side * (half - 0.25), y0), at(0, side * (half - 0.25), y0 + 0.85), at(1, side * (half - 0.25), y1 + 0.85)], shaded(edge, 0.94));
        face([at(0, side * half, y0 + 0.85), at(1, side * half, y1 + 0.85), at(1, side * (half - 0.25), y1 + 0.85), at(0, side * (half - 0.25), y0 + 0.85)], edge);
      } else {
        // The bank goes down softly, or it is a wall if another road lies there.
        const rooms = ([[p, px, pz], [q, qx, qz]] as const).map(([node, ox, oz]) => { const wish = Math.max(0.2, node.lift) * 1.5; return node.lift < 0.5 ? wish : roomAt(node.x + ox * side * (half + 0.4), node.z + oz * side * (half + 0.4), ox * side, oz * side, wish); }) as [number, number];
        const foot = (end: 0 | 1) => { const y = end ? y1 : y0; const [x, , z] = at(end, side * (half + rooms[end]), 0) as [number, number, number]; return [x, Math.min(y, landAt(x, z) - 0.25), z]; };
        const isWall = Math.max(p.lift, q.lift) > 1 && Math.min(...rooms) < Math.max(p.lift, q.lift) * 0.7;
        face([foot(0), foot(1), at(1, side * half, y1), at(0, side * half, y0)], isWall ? concrete : bank);
      }
    }
    if (!way.isBridge) continue;
    // Below the deck, and what it stands on
    to.face([...at(0, -half, y0 - 1.1), ...at(1, -half, y1 - 1.1), ...at(1, half, y1 - 1.1), ...at(0, half, y0 - 1.1)], shaded(concrete, 0.7), parts.plain);
    if (i % 3 === 2 && p.lift > 3) {
      const [dx, dz] = [pz, -px];
      const corner = (u: number, v: number, y: number) => [p.x + px * u + dx * v, y, p.z + pz * u + dz * v];
      const [wide, low, high] = [half * 0.7, p.land - 0.5, y0 - 1];
      const posts = [[-wide, 0.5], [wide, 0.5], [wide, -0.5], [-wide, -0.5]] as const;
      posts.forEach(([u, v], k) => {
        const [u2, v2] = posts[(k + 1) % 4]!;
        const wall = [corner(u, v, low), corner(u2, v2, low), corner(u2, v2, high), corner(u, v, high)];
        to.face(wall.flat(), concrete, parts.plain);
        to.face([...wall].reverse().flat(), concrete, parts.plain);
      });
    }
  }
}
