import type { LngLat } from '../map/style';

// Where a train, a boat or a plane is on its line. The server only sends times and metres, always counted from the first stop of the line.

export interface LinePart {
  /** Why it stands there, if that was known before. */ stay?: { kind: string; where: string; /** Whom it waits for, if that is somebody. */ by?: { id: string; kind: string; isPlayer: boolean; /** An engine of it burns, so everybody makes room. */ landsFirst?: boolean } | null } | null;
  startsAt: number;
  endsAt: number;
  fromMeters: number;
  toMeters: number;
  /** A plane that leaves its line flies straight between these two points, such as to another airport. */
  off?: { from: LngLat; to: LngLat; /** It uses another runway than usual, see ground.ts. Then it flies a curve between that and its line. */ runway?: string } | null;
  /** What it does there, such as `taxiOut` or `passing`. An older server does not say it. */
  phase?: string;
  /** How many are before it in the queue when this part begins. */
  before?: number;
  /** On a way beside the line, see ground.ts, in its metres. */
  ground?: { way: string; from: number; to: number } | null;
}

/** How far it is from the first stop. Before its trip it stands at the start, and afterwards at the end. */
export function metersAt(parts: readonly LinePart[], now: number): number {
  const part = parts.findLast((p) => p.startsAt <= now) ?? parts[0];
  if (!part) return 0;
  const share = Math.max(0, Math.min(1, (now - part.startsAt) / Math.max(1, part.endsAt - part.startsAt)));
  return part.fromMeters + (part.toMeters - part.fromMeters) * share;
}

/** A line with the metres at each of its points. They end exactly at the length that the server knows. */
export interface Way {
  points: readonly LngLat[];
  along: readonly number[];
  meters: number;
  /** For a plane: whether it is in the air already at the start, and still at the end. Without it, both are on a runway. */
  inAir?: readonly [start: boolean, end: boolean];
  /** A taxiway, on which no plane flies. Up to `push`, it goes backwards. */
  isGround?: true;
  push?: number;
}

export function wayOf(points: readonly LngLat[], meters: number): Way {
  const along = [0];
  for (let i = 1; i < points.length; i++) {
    const [[ax, ay], [bx, by]] = [points[i - 1]!, points[i]!];
    along.push(along[i - 1]! + Math.hypot((bx - ax) * Math.cos((((ay + by) / 2) * Math.PI) / 180), by - ay));
  }
  const all = along.at(-1) || 1;
  return { points, along: along.map((a) => (a / all) * meters), meters };
}

/** The point after so many metres: the number of the corner before it, and the share of the way to the next one. */
export function cornerAt({ along }: Pick<Way, 'along'>, meters: number): [i: number, share: number] {
  let [low, high] = [0, along.length - 1];
  if (high < 1) return [0, 0];
  while (high - low > 1) { const m = (low + high) >> 1; if (along[m]! <= meters) low = m; else high = m; }
  return [low, Math.max(0, Math.min(1, (meters - along[low]!) / (along[high]! - along[low]! || 1)))];
}

export function placeAt(way: Way, meters: number): LngLat {
  const [i, t] = cornerAt(way, meters);
  const [a, b] = [way.points[i]!, way.points[i + 1] ?? way.points[i]!];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** Lengths of the locomotive and of a wagon with its coupling, in metres. */
export const [engineLong, wagonLong] = [19.5, 16.2];
export const trainLong = (wagons: number): number => engineLong + wagons * wagonLong;

/** The middle of the locomotive and of each wagon, in metres from the first stop. A train never sticks out over the end of its line. */
export function carsAt(way: Pick<Way, 'meters'>, head: number, wagons: number, isBack: boolean): number[] {
  const long = trainLong(wagons);
  const front = isBack ? Math.min(head, way.meters - long) : Math.max(head, long);
  const behind = isBack ? 1 : -1;
  return [front + behind * (engineLong / 2), ...Array.from({ length: wagons }, (_, i) => front + behind * (engineLong + (i + 0.5) * wagonLong))];
}
