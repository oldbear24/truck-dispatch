import { parts, type SolidBuilder, hex, shaded } from './solid';
import type { Box } from '../ride/tiles';
import type { Tile, Way } from './tile';

// Roads and railways that cross each other. The map knows which part of a line is a bridge, but not how high it is. So a bridge is high
// enough for what is below it, and the road goes up to it and down again on a bank.

/** Metres that a road needs for one metre up. Trains need more. */
const [slopeOfRoad, slopeOfRail] = [17, 34];
const soft = (t: number) => { const v = Math.max(0, Math.min(1, t)); return v * v * (3 - 2 * v); };
const isRail = ({ kind }: Way) => kind === 'rail';
const isWet = ({ kind }: Way) => kind === 'river' || kind === 'stream';

/** What a corner of a line knows about the nearest bridge. */
interface Node { high: number; far: number }
export interface Edge { ax: number; az: number; bx: number; bz: number; long: number; /** How high the road lies above the land some metres after its beginning. */ at: (metres: number) => number }

const keyOf = (x: number, z: number, way: Way) => `${isRail(way) ? 'r' : ''}${Math.round(x * 2)} ${Math.round(z * 2)}`;

/** All roads and railways with a part above the land. */
export function raise(tile: Tile): Map<Way, Edge[]> {
  const lines = tile.ways.filter((w) => !w.isTunnel && !isWet(w) && w.kind !== 'track' && w.kind !== 'tram');
  const nodes = new Map<string, Node>();
  const heights = new Map<Way, number>();
  // Large ones come first. A bridge over a bridge is higher than that one.
  const bridges = lines.filter((w) => w.isBridge && w.kind !== 'path').sort((a, b) => widest(b.box) - widest(a.box));
  for (const bridge of bridges) {
    let high = 0;
    for (const other of tile.ways) {
      if (other === bridge || other.isTunnel || !touches(other.box, bridge.box)) continue;
      const below = other.isBridge ? heights.get(other) : 0;
      if (below === undefined) continue;
      const need = below + (isWet(other) ? 3.4 : isRail(other) ? 6.8 : 6);
      if (need > high && cross(bridge, other)) high = need;
    }
    heights.set(bridge, Math.min(14, high || 3.4));
  }
  const open: [far: number, key: string, high: number][] = [];
  const next = new Map<string, [key: string, long: number][]>();
  for (const way of lines) {
    const { points } = way;
    const high = heights.get(way);
    for (let i = 0; i < points.length; i += 2) {
      const key = keyOf(points[i]!, points[i + 1]!, way);
      if (high !== undefined) {
        const node = nodes.get(key);
        if (!node || node.high < high) nodes.set(key, { high, far: 0 });
        if (i === 0 || i === points.length - 2) open.push([0, key, high]);
      } else if (i) {
        const [before, long] = [keyOf(points[i - 2]!, points[i - 1]!, way), Math.hypot(points[i]! - points[i - 2]!, points[i + 1]! - points[i - 1]!)];
        for (const [a, b] of [[before, key], [key, before]] as const) { const list = next.get(a); if (list) list.push([b, long]); else next.set(a, [[b, long]]); }
      }
    }
  }
  const valueOf = (high: number, far: number, slope: number) => high * (1 - soft(far / (high * slope)));
  // From each end of a bridge along all roads that begin there, as far as they have to go down
  while (open.length) {
    open.sort((a, b) => b[0] - a[0]);
    const [far, key, high] = open.pop()!;
    const slope = key.startsWith('r') ? slopeOfRail : slopeOfRoad;
    for (const [to, long] of next.get(key) ?? []) {
      const there = far + long;
      if (there > high * slope) continue;
      const node = nodes.get(to);
      if (node && valueOf(node.high, node.far, slope) >= valueOf(high, there, slope) - 0.01) continue;
      nodes.set(to, { high, far: there });
      open.push([there, to, high]);
    }
  }
  const raised = new Map<Way, Edge[]>();
  for (const way of lines) {
    const { points } = way;
    const slope = isRail(way) ? slopeOfRail : slopeOfRoad;
    const own = heights.get(way);
    const edges: Edge[] = [];
    let isUp = false;
    for (let i = 2; i < points.length; i += 2) {
      const [ax, az, bx, bz] = [points[i - 2]!, points[i - 1]!, points[i]!, points[i + 1]!];
      const long = Math.hypot(bx - ax, bz - az);
      const [a, b] = [nodes.get(keyOf(ax, az, way)), nodes.get(keyOf(bx, bz, way))];
      const at = own !== undefined ? () => own : (s: number) => Math.max(a ? valueOf(a.high, a.far + s, slope) : 0, b ? valueOf(b.high, b.far + long - s, slope) : 0);
      isUp ||= own !== undefined || at(0) > 0.3 || at(long) > 0.3 || at(long / 2) > 0.3;
      edges.push({ ax, az, bx, bz, long, at });
    }
    if (isUp) raised.set(way, edges);
  }
  return raised;
}

const widest = (b: Box) => Math.max(b[2] - b[0], b[3] - b[1]);
const touches = (a: Box, b: Box) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
function cross(a: Way, b: Way): boolean {
  const [p, q] = [a.points, b.points];
  for (let i = 2; i < p.length; i += 2) for (let k = 2; k < q.length; k += 2) {
    const [ax, az, bx, bz, cx, cz, dx, dz] = [p[i - 2]!, p[i - 1]!, p[i]!, p[i + 1]!, q[k - 2]!, q[k - 1]!, q[k]!, q[k + 1]!];
    const side = (x: number, z: number, x0: number, z0: number, x1: number, z1: number) => (x1 - x0) * (z - z0) - (z1 - z0) * (x - x0);
    const [s, t, u, v] = [side(ax, az, cx, cz, dx, dz), side(bx, bz, cx, cz, dx, dz), side(cx, cz, ax, az, bx, bz), side(dx, dz, ax, az, bx, bz)];
    // Lines that only share an end do not cross.
    if (s * t < 0 && u * v < 0) return true;
  }
  return false;
}

/** The height of a road at the beginning of each of its parts of about ten metres, above the sea. A bridge goes straight from one end to the other. */
export function deckOf(way: Way, edges: readonly Edge[], landAt: (x: number, z: number) => number): { x: number; z: number; y: number; land: number; lift: number }[] {
  const points = edges.flatMap(({ ax, az, bx, bz, long, at }, i) => {
    const count = Math.max(1, Math.ceil(long / 10));
    return Array.from({ length: count + (i === edges.length - 1 ? 1 : 0) }, (_, k) => {
      const t = k / count;
      const [x, z] = [ax + (bx - ax) * t, az + (bz - az) * t];
      const land = landAt(x, z);
      return { x, z, y: land + at(long * t), land, lift: at(long * t) };
    });
  });
  if (way.isBridge && points.length > 1) {
    const [first, last] = [points[0]!.y, points.at(-1)!.y];
    points.forEach((p, i) => { p.y = Math.max(p.land + 2, first + (last - first) * (i / (points.length - 1))); p.lift = p.y - p.land; });
  }
  return points;
}

const [asphalt, bank, concrete, edge, ballast, steel, line] = ['#74797e', '#8c9d66', '#b4b2a9', '#c9c7be', '#9b9083', '#5b5650', '#e6e8e8'].map(hex) as [ReturnType<typeof hex>, ReturnType<typeof hex>, ReturnType<typeof hex>, ReturnType<typeof hex>, ReturnType<typeof hex>, ReturnType<typeof hex>, ReturnType<typeof hex>];

/** Draws the parts of a raised road whose middle lies in a box. */
export function addRaised(to: SolidBuilder, way: Way, width: number, edges: readonly Edge[], box: Box, landAt: (x: number, z: number) => number, isNear: boolean): void {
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
        const foot = (end: 0 | 1) => { const [node, y] = end ? [q, y1] : [p, y0]; const out = side * (half + Math.max(0.2, node.lift) * 1.5); const [x, , z] = at(end, out, 0) as [number, number, number]; return [x, Math.min(y, landAt(x, z) - 0.25), z]; };
        face([foot(0), foot(1), at(1, side * half, y1), at(0, side * half, y0)], bank);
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
