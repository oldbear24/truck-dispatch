import { parts, type SolidBuilder, hex, shaded } from './solid';
import { type Box, boxOf, type Points } from '../ride/tiles';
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

/** How deep a tunnel lies, and how long the way down to it is. */
const [deep, wayDown, wayDownOfRail] = [5.6, 72, 130];
const soft = (t: number) => { const v = Math.max(0, Math.min(1, t)); return v * v * (3 - 2 * v); };
/** Only these are never crossed at the same height. */
const isLarge = ({ kind }: Way) => kind === 'motorway' || kind === 'trunk';

/** A part of a road that lies above the land or below it, with its height at both ends. At a portal, it goes into a tunnel. */
export interface Edge { ax: number; az: number; bx: number; bz: number; long: number; from: number; to: number; portal?: 'from' | 'to' }

/**
 * In some places the map has forgotten that a slip road goes over a motorway: both cross, and neither is a bridge. There, the smaller one
 * gets a bridge. Where a road only joins a motorway, its line ends close behind it, and nothing changes.
 */
export function mend(tile: Tile): void {
  const large = tile.ways.filter((w) => w.kind === 'motorway' && !w.isBridge && !w.isTunnel);
  if (!large.length) return;
  tile.ways = tile.ways.flatMap((way) => {
    if (way.isBridge || way.isTunnel || isLarge(way) || isWet(way) || way.kind === 'track' || way.kind === 'path' || way.kind === 'runway' || way.kind === 'taxiway') return [way];
    const { points } = way;
    const along = [0];
    for (let i = 2; i < points.length; i += 2) along.push(along.at(-1)! + Math.hypot(points[i]! - points[i - 2]!, points[i + 1]! - points[i - 1]!));
    const total = along.at(-1)!;
    const hits: number[] = [];
    for (const other of large) if (touches(other.box, way.box)) for (const { i, share } of crossingsOf(points, other.points)) {
      const at = along[i - 1]! + (along[i]! - along[i - 1]!) * share;
      if (at > 24 && at < total - 24) hits.push(at);
    }
    if (!hits.length) return [way];
    hits.sort((a, b) => a - b);
    // Both halves of a motorway have one bridge together.
    const spans: [from: number, to: number][] = [];
    for (const at of hits) { const last = spans.at(-1); if (last && at - last[1] < 95) last[1] = at + 17; else spans.push([at - 17, at + 17]); }
    const cut = (from: number, to: number): Points => {
      const place = (at: number) => { let k = 1; while (k < along.length - 1 && along[k]! < at) k++; const t = (at - along[k - 1]!) / (along[k]! - along[k - 1]! || 1); return [points[k * 2 - 2]! + (points[k * 2]! - points[k * 2 - 2]!) * t, points[k * 2 - 1]! + (points[k * 2 + 1]! - points[k * 2 - 1]!) * t]; };
      return [...(from <= 0 ? points.slice(0, 2) : place(from)), ...points.filter((_, i) => { const a = along[i >> 1]!; return a > from + 0.5 && a < to - 0.5; }), ...(to >= total ? points.slice(-2) : place(to))];
    };
    const parts: Way[] = [];
    let at = 0;
    for (const [from, to] of [...spans, [total, total] as [number, number]]) {
      if (from - at > 1) { const line = cut(at, from); parts.push({ ...way, points: line, box: boxOf(line) }); }
      if (to > from) { const line = cut(Math.max(at, from), Math.min(total, to)); parts.push({ ...way, points: line, box: boxOf(line), isBridge: true }); }
      at = to;
    }
    return parts;
  });
}
interface Corner { id: number; x: number; z: number; way: Way; /** Metres above the land. */ lift: number; isBridge: boolean; /** A bridge goes over it. */ isBelow: boolean; dx: number; dz: number; next: [corner: number, long: number][] }

const cellOf = (x: number, z: number) => Math.floor(x / 24) * 100_003 + Math.floor(z / 24);

/** All roads and railways with a part above the land. */
export function raise(tile: Tile): Map<Way, Edge[]> {
  const lines = tile.ways.filter((w) => !isWet(w) && w.kind !== 'track' && w.kind !== 'tram' && w.kind !== 'path' && w.kind !== 'raceway' && w.kind !== 'runway' && w.kind !== 'taxiway');
  const heights = new Map<Way, number>();
  const crossings: { way: Way; x: number; z: number }[] = [];
  // Large ones come first. A bridge over a bridge is higher than that one.
  const bridges = lines.filter((w) => w.isBridge && !w.isTunnel).sort((a, b) => widest(b.box) - widest(a.box));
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
  const tunnels = lines.filter((w) => w.isTunnel);
  if (!bridges.length && !tunnels.length) return new Map();

  // Corners of all roads around the bridges
  const reach = 14 * slopeOfRail;
  const near = lines.filter((w) => w.isTunnel || [...bridges, ...tunnels].some((b) => touches(w.box, [b.box[0] - reach, b.box[1] - reach, b.box[2] + reach, b.box[3] + reach])));
  const corners: Corner[] = [];
  const known = new Map<string, number[]>();
  const ofWay = new Map<Way, number[]>();
  for (const way of near) {
    const { points } = way;
    const list: number[] = [];
    const add = (x: number, z: number, dx: number, dz: number, long: number, isReal: boolean) => {
      const id = corners.push({ id: corners.length, x, z, way, lift: heights.get(way) ?? 0, isBridge: heights.has(way), isBelow: false, dx, dz, next: [] }) - 1;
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
    const give = (id: number, lift: number) => { const to = corners[id]!; if (to.isBridge || to.isBelow || to.way.isTunnel || lift < to.lift + 0.05) return; to.lift = lift; open.push(id); };
    for (const [id, long] of c.next) give(id, c.lift - long / slope);
    if (c.isBridge || c.lift < 0.6 || isRail(c.way)) continue;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const id of cells.get(cellOf(c.x + a * 24, c.z + b * 24)) ?? []) {
      const to = corners[id]!;
      if (to.way === c.way || isRail(to.way) || Math.abs(to.dx * c.dx + to.dz * c.dz) < 0.88) continue;
      const free = Math.hypot(to.x - c.x, to.z - c.z) - (widthOf[to.way.kind] + widthOf[c.way.kind]) / 2;
      if (free < 5) give(id, c.lift - Math.max(0, free) * 0.12 - 0.1);
    }
  }
  // Down into the tunnels, but only as far as there is no other road, or that one would go down, too.
  const armsAt = (c: Corner) => [c, ...c.next.filter(([, long]) => long === 0).map(([id]) => corners[id]!)];
  const portals = new Map<number, 'from' | 'to'>();
  for (const way of tunnels) {
    const list = ofWay.get(way)!;
    const depths = [list[0]!, list.at(-1)!].map((id) => {
      const path: { c: Corner; at: number }[] = [];
      const seen = new Set<number>();
      let [here, at] = [corners[id]!, 0];
      const most = isRail(way) ? wayDownOfRail : wayDown;
      for (;;) {
        const all = armsAt(here);
        for (const c of all) seen.add(c.id);
        const ways = all.flatMap((c) => c.next.filter(([, long]) => long > 0).map(([next, long]) => ({ from: c, next: corners[next]!, long })));
        for (const c of all) if (!c.way.isTunnel) path.push({ c, at });
        if (at >= most || (at > 0 && ways.length > 2) || all.some((c) => c.lift > 0.3)) break;
        const on = ways.filter(({ next }) => !next.way.isTunnel && !seen.has(next.id));
        if (on.length !== 1) break;
        [here, at] = [on[0]!.next, at + on[0]!.long];
      }
      const long = path.at(-1)?.at ?? 0;
      if (long < 16) return 0;
      const depth = Math.min(deep, long * 0.12);
      for (const { c, at: far } of path) c.lift = Math.min(c.lift, -depth * (1 - soft(far / long)));
      for (const { c, at: far } of path) if (far === 0) portals.set(c.id, 'from');
      return depth;
    }) as [number, number];
    // Nobody sees what is in between, but cars drive there.
    list.forEach((id, i) => { corners[id]!.lift = -(depths[0] + ((depths[1] - depths[0]) * i) / Math.max(1, list.length - 1)); });
  }
  const raised = new Map<Way, Edge[]>();
  for (const [way, list] of ofWay) {
    if (!list.some((id) => Math.abs(corners[id]!.lift) > 0.25)) continue;
    // Without this, a road would have an edge where it begins to go up.
    const lifts = list.map((id) => corners[id]!.lift);
    const even = heights.has(way) || lifts.some((v) => v < 0) ? lifts : lifts.map((v, i) => (i === 0 || i === lifts.length - 1 ? v : (lifts[Math.max(0, i - 2)]! + 2 * lifts[i - 1]! + 2 * v + 2 * lifts[i + 1]! + lifts[Math.min(lifts.length - 1, i + 2)]!) / 8));
    raised.set(way, list.slice(1).map((id, i) => {
      const [a, b] = [corners[list[i]!]!, corners[id]!];
      return { ax: a.x, az: a.z, bx: b.x, bz: b.z, long: Math.hypot(b.x - a.x, b.z - a.z), from: even[i]!, to: even[i + 1]!, ...(portals.has(a.id) && i === 0 ? { portal: 'from' as const } : portals.has(b.id) && i === list.length - 2 ? { portal: 'to' as const } : {}) };
    }));
  }
  return raised;
}

const widest = (b: Box) => Math.max(b[2] - b[0], b[3] - b[1]);
const touches = (a: Box, b: Box) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
/** Where the line `p` crosses `q`: in its part that ends at corner `i`, and at which share of it. In `q`, that part ends at corner `k`. */
export function* crossingsOf(p: Points, q: Points): Generator<{ i: number; k: number; share: number; x: number; z: number }> {
  const side = (x: number, z: number, x0: number, z0: number, x1: number, z1: number) => (x1 - x0) * (z - z0) - (z1 - z0) * (x - x0);
  for (let i = 2; i < p.length; i += 2) for (let k = 2; k < q.length; k += 2) {
    const [ax, az, bx, bz, cx, cz, dx, dz] = [p[i - 2]!, p[i - 1]!, p[i]!, p[i + 1]!, q[k - 2]!, q[k - 1]!, q[k]!, q[k + 1]!];
    const [s, t, u, v] = [side(ax, az, cx, cz, dx, dz), side(bx, bz, cx, cz, dx, dz), side(cx, cz, ax, az, bx, bz), side(dx, dz, ax, az, bx, bz)];
    // Lines that only share an end do not cross.
    if (s * t < 0 && u * v < 0) { const share = s / (s - t); yield { i: i / 2, k: k / 2, share, x: ax + (bx - ax) * share, z: az + (bz - az) * share }; }
  }
}
const cross = (a: Way, b: Way): { x: number; z: number } | null => crossingsOf(a.points, b.points).next().value ?? null;

/** The height of a road at the beginning of each of its parts of about ten metres, above the sea. A bridge goes straight from one end to the other. */
export function deckOf(way: Way, edges: readonly Edge[], landAt: (x: number, z: number) => number): { x: number; z: number; y: number; land: number; lift: number }[] {
  const points = [...edges.map(({ ax, az, from }) => ({ x: ax, z: az, lift: from })), ...edges.slice(-1).map(({ bx, bz, to }) => ({ x: bx, z: bz, lift: to }))]
    .map(({ x, z, lift }) => { const land = landAt(x, z); return { x, z, y: land + lift, land, lift }; });
  if (way.isTunnel && points.length > 1) {
    const [first, last] = [points[0]!.y, points.at(-1)!.y];
    points.forEach((p, i) => { p.y = first + (last - first) * (i / (points.length - 1)); p.lift = -9; });
  } else if (way.isBridge && points.length > 1) {
    const [first, last] = [points[0]!.y, points.at(-1)!.y];
    points.forEach((p, i) => { p.y = Math.max(p.land + 2, first + (last - first) * (i / (points.length - 1))); p.lift = p.y - p.land; });
  }
  return points;
}

const [asphalt, bank, concrete, edge, ballast, steel, line] = ['#74797e', '#8c9d66', '#b4b2a9', '#c9c7be', '#9b9083', '#5b5650', '#e6e8e8'].map(hex) as [ReturnType<typeof hex>, ReturnType<typeof hex>, ReturnType<typeof hex>, ReturnType<typeof hex>, ReturnType<typeof hex>, ReturnType<typeof hex>, ReturnType<typeof hex>];

/** Draws the parts of a raised road whose middle lies in a box. */
export function addRaised(to: SolidBuilder, way: Way, width: number, edges: readonly Edge[], box: Box, landAt: (x: number, z: number) => number, isNear: boolean, roomAt: (x: number, z: number, dx: number, dz: number, most: number) => number): void {
  if (way.isTunnel) return;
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
    if (mx < box[0] || mz < box[1] || mx >= box[2] || mz >= box[3]) continue;
    if (p.lift < -0.2 || q.lift < -0.2) { addTrench(to, [p, q], [sides[i]!, sides[i + 1]!], half, top, edges[i]!.portal); continue; }
    if (p.lift < 0.2 && q.lift < 0.2) continue;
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

/** How wide the hole in the land is for a way down, from the middle of the road to one side. */
export const holeOf = (way: Way): number => widthOf[way.kind] / 2 + (isRail(way) ? 0.2 : 0.7);
const [inside, coping] = ['#15181b', '#c6c4bb'].map(hex) as [ReturnType<typeof hex>, ReturnType<typeof hex>];
type Spot = ReturnType<typeof deckOf>[number];

/** A road that goes down between two walls, and at its end the mouth of the tunnel. */
function addTrench(to: SolidBuilder, [p, q]: readonly [Spot, Spot], [[px, pz], [qx, qz]]: readonly [readonly [number, number], readonly [number, number]], half: number, floor: typeof asphalt, portal?: 'from' | 'to'): void {
  const at = (end: 0 | 1, out: number, y: number) => (end ? [q.x + qx * out, y, q.z + qz * out] : [p.x + px * out, y, p.z + pz * out]);
  const [y0, y1] = [p.y + 0.08, q.y + 0.08];
  to.face([...at(0, half, y0), ...at(1, half, y1), ...at(1, -half, y1), ...at(0, -half, y0)], floor, parts.plain);
  // A low wall around it, which also hides the edge of the hole
  const rail = (s: Spot) => s.land + Math.min(0.75, Math.max(0.08, -s.lift * 0.4));
  for (const side of [1, -1]) {
    const face = (corners: number[][], colour: typeof asphalt) => to.face((side > 0 ? corners : [...corners].reverse()).flat(), colour, parts.plain);
    const [near, far] = [side * half, side * (half + 0.55)];
    face([at(1, near, y1), at(0, near, y0), at(0, near, rail(p)), at(1, near, rail(q))], concrete);
    face([at(0, far, rail(p)), at(1, far, rail(q)), at(1, near, rail(q)), at(0, near, rail(p))], coping);
    face([at(0, far, p.land - 0.4), at(1, far, q.land - 0.4), at(1, far, rail(q)), at(0, far, rail(p))], shaded(concrete, 0.95));
  }
  if (!portal) return;
  const [end, spot, y] = portal === 'from' ? [0 as const, p, y0] : [1 as const, q, y1];
  const open = y + Math.min(4.5, Math.max(1.4, -spot.lift - 0.5));
  const wall = (low: number, high: number, wide: number, colour: typeof asphalt) => {
    const corners = [at(end, -wide, low), at(end, wide, low), at(end, wide, high), at(end, -wide, high)];
    to.face(corners.flat(), colour, parts.plain);
    to.face([...corners].reverse().flat(), colour, parts.plain);
  };
  wall(y - 0.2, open, half, inside);
  wall(open, rail(spot) + 0.35, half + 0.55, coping);
}
