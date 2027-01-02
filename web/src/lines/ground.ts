import type { LngLat } from '../map/style';
import { cornerAt, placeAt, type Way, wayOf } from './way';

// What happens beside a line: taxiways, side tracks, the tracks of a terminal, and the places where a boat makes room.
// The server only names a way and the metres on it. Its points come from the real map, see places.json.

interface Place {
  id: string;
  line: string;
  /** A way of a plane to the runway or back to its stand, a side track, a track in a terminal, or a place at the side of a river. */
  kind: 'out' | 'in' | 'side' | 'track' | 'wait' | 'anchor' | 'runway' | 'lock' | 'shallow';
  stop?: string;
  /** Of a runway: its name, such as "06/24", and whether planes normally use it. */
  name?: string;
  isUsual?: boolean;
  /** A track at the beginning of its line, and not at its end. */
  isFirst?: boolean;
  /** The metres on the line: where a way begins or ends there, or where it leaves the line and comes back. */
  at?: number;
  from?: number;
  to?: number;
  /** So many metres a plane is pushed back from its stand. */
  push?: number;
  /** How far it is beside the line, in metres. */
  beside?: number;
  /** For a runway that is not the usual one: so many metres of the line its curve takes the place of. */
  joins?: number;
  meters: number;
  points?: readonly LngLat[];
}

let places: ReadonlyMap<string, Place> = new Map();
let asked: Promise<void> | null = null;
/** From these metres on, the second track of a railway is on the right (1) or on the left (-1) of the line. */
type Sides = readonly (readonly [meters: number, side: number])[];
let second: Readonly<Record<string, Sides>> = {};
/** Nobody needs them without a train, a plane or a boat. */
export const loadGround = (): Promise<void> => (asked ??= import('./places.json').then(({ default: { ways, second: sides, seconds } }) => {
  places = new Map((ways as unknown as Place[]).map((w) => [w.id, w]));
  second = { rail: sides, ...seconds } as unknown as Record<string, Sides>;
}));
/** Until they are there, everything stays on its line. */
export const placeOf = (id: string): Place | undefined => places.get(id);
/** Two lines can share an airport, and each has its own ways there. Those of the line count, or of the first one that has the stop. */
function waysAt(stop: string, kind: Place['kind'], line: string | undefined): Place[] {
  const all = [...places.values()].filter((p) => p.kind === kind && p.stop === stop);
  const own = all.filter((p) => p.line === line);
  return own.length ? own : all.filter((p) => p.line === all[0]!.line);
}
/** The runways of an airport, as one line uses them. Empty until the ground is loaded. */
export const runwaysOf = (stop: string, line?: string): Place[] => waysAt(stop, 'runway', line);
/** The way from the first stand of an airport to its runway, which all planes there use. */
export function wayOutOf(stop: string, line?: string): Way | null {
  const first = waysAt(stop, 'out', line).find((p) => p.points);
  return first ? wayOf(first.points!, first.meters) : null;
}

const [lonMeters, latMeters] = [111_320, 110_574];
/** Beside a point, as seen in a direction: metres to the right, and metres ahead. */
function beside([lon, lat]: LngLat, [dx, dy]: readonly [number, number], right: number, ahead = 0): LngLat {
  const kx = lonMeters * Math.cos((lat * Math.PI) / 180);
  const long = Math.hypot(dx * kx, dy * latMeters) || 1;
  const [ux, uy] = [(dx * kx) / long, (dy * latMeters) / long];
  return [lon + (uy * right + ux * ahead) / kx, lat + (-ux * right + uy * ahead) / latMeters];
}
const soft = (t: number) => { const v = Math.max(0, Math.min(1, t)); return v * v * (3 - 2 * v); };

/** How far to the right of the line the second track is, in metres. Where it changes its side, one crosses over softly. */
export function secondTrackAt(meters: number, line = 'rail'): number {
  const sides = second[line] ?? [[0, 1]];
  const i = Math.max(0, sides.findLastIndex(([from]) => from <= meters));
  const [from, side] = sides[i]!;
  const before = sides[i - 1]?.[1] ?? side;
  return 4.6 * (before + (side - before) * soft((meters - from) / 260));
}

/** The way of a plane on the ground. */
export interface Taxi extends Way {
  isGround: true;
  /** Up to here it goes backwards, and its nose points to where it came from. */
  push: number;
  /** The metres on this way for those that the server knows. */
  metersOf: (meters: number) => number;
}
/** So far a plane is pushed round the corner, so that it can go on ahead. */
const round = 42;
const taxis = new Map<string, Taxi>();

/** From one place to another, as if the corner between them were round. */
const curve = (from: LngLat, corner: LngLat, to: LngLat): LngLat[] => Array.from({ length: 11 }, (_, i) => {
  const t = i / 10;
  const [a, b, c] = [(1 - t) ** 2, 2 * t * (1 - t), t * t];
  return [a * from[0] + b * corner[0] + c * to[0], a * from[1] + b * corner[1] + c * to[1]];
});
/** How much a way turns to the left, in radians. */
function turnOf([ax, ay]: readonly [number, number], [bx, by]: readonly [number, number], lat: number): number {
  const k = (lonMeters * Math.cos((lat * Math.PI) / 180)) / latMeters;
  const turn = Math.atan2(by, bx * k) - Math.atan2(ay, ax * k);
  return Math.atan2(Math.sin(turn), Math.cos(turn));
}

export function taxiOf(id: string): Taxi | null {
  const old = taxis.get(id);
  if (old) return old;
  const place = placeOf(id);
  if (!place?.points) return null;
  const { meters, push = 0 } = place;
  const way = wayOf(place.points, meters);
  if (place.kind !== 'out' || push < 5) { const taxi: Taxi = { ...way, isGround: true, push: 0, metersOf: (m) => m }; taxis.set(id, taxi); return taxi; }
  // A tug pushes it straight back and then round the corner, away from where it has to go. From there, it goes on ahead.
  const onTaxiway = Math.min(meters, push + round * 0.6);
  const [corner, next] = [placeAt(way, onTaxiway), placeAt(way, Math.min(meters, onTaxiway + 15))];
  const from = placeAt(way, Math.max(0, push - round * 0.8));
  const [back1, on] = [[corner[0] - from[0], corner[1] - from[1]] as const, [next[0] - corner[0], next[1] - corner[1]] as const];
  // If its way leads nearly straight on, it is pushed out to the side, or it would have to turn round on the spot.
  const bends = turnOf(back1, on, corner[1]);
  const end = Math.abs(bends) < 1.05 ? beside(corner, on, bends > 0 ? -round : round) : beside(corner, on, 0, -round);
  const back = [place.points[0]!, ...curve(from, corner, end)];
  const after = Math.min(meters, onTaxiway + round * 0.6);
  const [first] = cornerAt(way, after);
  const ahead = [end, ...curve([(end[0] + corner[0]) / 2, (end[1] + corner[1]) / 2], corner, placeAt(way, after)), ...place.points.slice(first + 1)];
  const long = (points: readonly LngLat[]) => points.slice(1).reduce((sum, [x, y], i) => sum + Math.hypot((x - points[i]![0]) * lonMeters * Math.cos((y * Math.PI) / 180), (y - points[i]![1]) * latMeters), 0);
  const [backLong, aheadLong] = [long(back), long(ahead)];
  const taxi: Taxi = {
    ...wayOf([...back, ...ahead.slice(1)], backLong + aheadLong), isGround: true, push: backLong,
    metersOf: (m) => (m <= push ? (m / push) * backLong : backLong + ((m - push) / (meters - push)) * aheadLong),
  };
  taxis.set(id, taxi);
  return taxi;
}

/**
 * From a runway that is not the usual one to where the flight joins its line, and the other way round for a landing. Null for a runway without such a curve.
 * `meters` is how long the server thinks that it is. `ground` is where the plane leaves the runway after the landing.
 */
export function curveOf(runway: string, isLanding: boolean, ground?: LngLat): Way | null {
  const points = placeOf(runway)?.points;
  if (!points) return null;
  if (!isLanding) return { ...wayOf(points, longOf(points)), inAir: [false, true] };
  const back = points.toReversed();
  // The curve ends where a take-off begins. A landing is over before that, where the way to the stand leaves the runway.
  if (ground) back[back.length - 1] = ground;
  return { ...wayOf(back, longOf(back)), inAir: [true, false] };
}
const longOf = (points: readonly LngLat[]) => points.slice(1).reduce((sum, [x, y], i) => sum + Math.hypot((x - points[i]![0]) * lonMeters * Math.cos((y * Math.PI) / 180), (y - points[i]![1]) * latMeters), 0);

const detours = new WeakMap<Way, Map<string, Way>>();
/** A plane flies or rolls on them, and they are no part of a line. */
const ofPlanes: ReadonlySet<Place['kind']> = new Set(['out', 'in', 'runway']);

/**
 * A line with everything for which a train or a boat leaves it on this trip. The metres stay those of the line, so the server does not have to know.
 */
export function wayWith(line: Way, ids: readonly string[]): Way {
  const list = [...new Set(ids)].map(placeOf).filter((p): p is Place => !!p && !ofPlanes.has(p.kind));
  if (!list.length) return line;
  const key = list.map((p) => p.id).sort().join();
  let known = detours.get(line);
  if (!known) detours.set(line, known = new Map());
  const old = known.get(key);
  if (old) return old;
  let way: { points: readonly LngLat[]; along: readonly number[]; meters: number } = line;
  const replace = (from: number, to: number, points: readonly LngLat[], along: readonly number[]) => {
    const [before, after] = [way.along.findLastIndex((m) => m < from), way.along.findIndex((m) => m > to)];
    way = {
      points: [...way.points.slice(0, before + 1), ...points, ...(after < 0 ? [] : way.points.slice(after))],
      along: [...way.along.slice(0, before + 1), ...along, ...(after < 0 ? [] : way.along.slice(after))], meters: way.meters,
    };
  };
  /** Goes softly to the side and back. `share` is how much of it at a place. */
  const aside = (from: number, to: number, right: number, share: (m: number) => number) => {
    const count = Math.max(2, Math.ceil((to - from) / 25));
    const along = Array.from({ length: count + 1 }, (_, i) => from + ((to - from) * i) / count);
    replace(from, to, along.map((m) => {
      const [a, b] = [placeAt(line, Math.max(0, m - 20)), placeAt(line, Math.min(line.meters, m + 20))];
      return beside(placeAt(line, m), [b[0] - a[0], b[1] - a[1]], right * share(m));
    }), along);
  };
  for (const p of list) {
    if (p.kind === 'side' && p.points) {
      const side = wayOf(p.points, p.to! - p.from!);
      replace(p.from!, p.to!, p.points, side.along.map((m) => p.from! + m));
    } else if (p.kind === 'track' && p.beside) {
      // The tracks of a terminal are beside each other, and come together behind it.
      const [stays, ends] = [p.meters, p.meters + 260];
      if (!p.isFirst) aside(line.meters - ends, line.meters, p.beside, (m) => 1 - soft((line.meters - m - stays) / (ends - stays)));
      else aside(0, ends, p.beside, (m) => 1 - soft((m - stays) / (ends - stays)));
    } else if ((p.kind === 'wait' || p.kind === 'anchor') && p.at !== undefined) {
      const at = p.at;
      aside(Math.max(0, at - 420), Math.min(line.meters, at + 420), p.beside ?? 0, (m) => 1 - soft((Math.abs(m - at) - 90) / 330));
    }
  }
  known.set(key, way);
  return way;
}
