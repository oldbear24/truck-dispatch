import type { RoutePoint, Segment, StageKind, TrailerKind, Trip } from '../api';
import type { ServiceLook } from '../garage/models/service';
import type { Roads } from '../progress';
import type { BuildingLevel } from '../yard/plots';
import { shorter } from './path';

// What the truck does, as the ride needs it: one after the other, on one road.

export type Doing = 'driving' | 'break' | 'rest' | 'trouble' | 'repair' | 'check' | 'loading' | 'unloading' | 'swap' | 'refuel' | 'service';

export interface RideStage {
  kind: Doing;
  /** Real time in Unix milliseconds, as in the plan of a trip. */
  startsAt: number;
  endsAt: number;
  /** Driving time on the road of the ride at both ends, in milliseconds of the game. While the truck stands, both are the same. */
  from: number;
  to: number;
  /** What the trouble is or what is broken, see trouble.go. A kind that nobody knows here looks like a traffic jam. */
  cause?: string | null;
  /** For a repair: when the service truck is there. Null while nobody has called one. For a check: when the truck is there that takes the rest. */
  helpAt?: number | null;
  /** The quick service has a modern truck, and the cheap one an old one. */
  isQuick?: boolean;
  /** Which service truck comes, if it belongs to a company. */
  help?: ServiceLook | null;
  /** For a check: the weight on the display in tonnes, and whether it is too much. Then another truck takes the rest. */
  tonnes?: number;
  isTooHeavy?: boolean;
  /** For a change of the trailer: the one that the truck takes, and the one that stays. */
  takes?: TrailerKind | null;
  leaves?: TrailerKind | null;
  /** For a service: the level of the workshop. */
  level?: BuildingLevel;
}

/** What a truck with its trailer weighs without any cargo, in tonnes. Together with the most that it may carry, that is the limit on all roads. */
const ownWeight = 15;
/** The most cargo that is allowed, in tonnes. A truck has this much when another one has taken the rest. */
const mostCargo = 25;

export const stands = ({ kind }: Pick<RideStage, 'kind'>) => kind !== 'driving';

/** The stage at a moment, or the last one. */
export function stageOf(stages: readonly RideStage[], now: number): RideStage | undefined {
  return stages.find((s) => now < s.endsAt) ?? stages.at(-1);
}

/** The driving time that the truck has behind it at a moment. */
export function drivenAt(stages: readonly RideStage[], now: number): number {
  const stage = stageOf(stages, now);
  if (!stage) return 0;
  const share = Math.max(0, Math.min(1, (now - stage.startsAt) / (stage.endsAt - stage.startsAt || 1)));
  return stage.from + (stage.to - stage.from) * share;
}

export const kinds: Record<StageKind, Doing> = {
  drive: 'driving', harbour: 'break', ferry: 'rest', break: 'break', rest: 'rest', wait: 'trouble', repair: 'repair', check: 'check', unload_rest: 'check', load: 'loading', swap: 'swap', unload: 'unloading', refuel: 'refuel', service: 'service', workshop: 'service', park: 'rest',
};

/** Minutes in the game to repair something when the service truck is there, see trouble.go. */
const repairs: Record<string, number> = { flat_tyre: 20, battery: 15, hose: 30, belt: 40, lights: 15 };
/** Minutes in the game to take over what is too much. */
const takesOver = 15;
/** Minutes in the game: the cheap service never comes earlier than this. */
const cheapComes = 75;

/** Minutes in the game for a service. A better workshop is faster, so everybody can see the level of one that is not their own. */
const services = [60, 45, 30] as const;
function levelFor(minutes: number): BuildingLevel {
  const far = services.map((m) => Math.abs(m - minutes));
  return (far.indexOf(Math.min(...far)) + 1) as BuildingLevel;
}

function helpFor(startsAt: number, endsAt: number, cause: string | null | undefined, minute: number): Pick<RideStage, 'helpAt' | 'isQuick'> {
  const helpAt = Math.max(startsAt, endsAt - (repairs[cause ?? ''] ?? 24) * minute);
  return { helpAt, isQuick: helpAt - startsAt < cheapComes * minute };
}

/**
 * The road and the stages of the leg that a trip is on, with the drives to a stop and back. Null while a road is not loaded.
 * `speed` tells how much faster the game is than reality, and `leaves` which kind of trailer stays when the truck changes it.
 *
 *     const ride = planOf(trip, roads, now());
 *     <RideView route={ride.route} stages={ride.stages} now={now} ... />
 */
export function planOf({ legs, segments, detours, trailer, tonnes }: Pick<Trip, 'legs' | 'segments' | 'detours' | 'trailer'> & Partial<Pick<Trip, 'tonnes'>>, roads: Roads, now: number, speed = shorter, leaves: TrailerKind | null = null): { route: RoutePoint[]; stages: RideStage[] } | null {
  const current = (segments.find((s) => now < s.endsAt) ?? segments.at(-1))?.leg;
  if (current === undefined) return null;
  const route: RoutePoint[] = [];
  const stages: RideStage[] = [];
  const cargoAt = (time: number) => (segments.some((s) => s.kind === 'unload_rest' && s.endsAt <= time) ? Math.min(mostCargo, tonnes ?? 0) : tonnes ?? 0);
  let last: { segment: Segment; shift: number } | null = null;
  const own = onThisSide(segments.filter((s) => s.leg === current), now);
  for (const [i, segment] of own.entries()) {
    const { kind, startsAt, endsAt, cause, driveFrom, driveTo } = segment;
    const here = stages.at(-1)?.to ?? 0;
    if (kind !== 'drive') {
      const doing = kinds[kind] ?? 'break';
      const before = stages.at(-1);
      // At the scale, the truck stays where it is until another one has the rest.
      if (kind === 'unload_rest' && before?.kind === 'check') {
        Object.assign(before, { endsAt, isTooHeavy: true, helpAt: Math.max(startsAt, endsAt - (takesOver * 60_000) / speed) });
        continue;
      }
      stages.push({ kind: doing, startsAt, endsAt, from: here, to: here, cause: cause ?? null, ...(doing === 'repair' && helpFor(startsAt, endsAt, cause, 60_000 / speed)), ...(doing === 'check' && { tonnes: ownWeight + (legs[current]?.loaded ? cargoAt(startsAt) : 0), isTooHeavy: kind === 'unload_rest' }), ...(doing === 'service' && { level: levelFor(((endsAt - startsAt) * speed) / 60_000) }), ...(doing === 'swap' && { takes: trailer?.kind ?? null, leaves }) });
      continue;
    }
    const detour = segment.detour ?? null;
    const road = roads.get((detour === null ? legs[current]?.routeId : detours?.[detour]?.routeId) ?? '');
    if (!road) return null;
    // It goes on where it was, unless it changes to another road or leaves a part out.
    const goesOn: boolean = last !== null && follows(last.segment, segment);
    const shift: number = goesOn ? last!.shift : here - driveFrom;
    if (!goesOn) {
      // All drives on one road are one part. A stop between them adds no point, so the road stays the same when something happens.
      const drives = own.slice(i).filter((s) => s.kind === 'drive');
      const other = drives.findIndex((s, k) => k > 0 && !follows(drives[k - 1]!, s));
      const end = drives.at(other < 0 ? -1 : other - 1)!.driveTo;
      const part = partOf(road, driveFrom, end).map(([lon, lat, driven]): RoutePoint => [lon, lat, driven + shift]);
      if (route.length > 1 && part.length > 1) turnRound(route, part);
      route.push(...part.slice(route.length ? 1 : 0));
    }
    stages.push({ kind: 'driving', startsAt, endsAt, from: here, to: driveTo + shift });
    last = { segment, shift };
  }
  if (route.length > 1) return { route, stages };
  // It has not begun to drive yet, so the road is the one that comes.
  const road = roads.get(legs[current]?.routeId ?? '');
  return road ? { route: [...road], stages } : null;
}

/** A leg over the sea has two roads that do not touch. On the way to the port one sees the first one, and after the landing the second one. */
export function onThisSide(stages: readonly Segment[], now: number): readonly Segment[] {
  const sea = stages.findIndex((s) => s.kind === 'ferry');
  return sea < 0 ? stages : now < stages[sea]!.endsAt ? stages.slice(0, sea) : stages.slice(sea + 1);
}

/** Whether a drive goes on where another one has ended, on the same road. */
const follows = (a: Segment, b: Segment) => (a.detour ?? null) === (b.detour ?? null) && a.driveTo === b.driveFrom;

/** The points of a road between two driving times, with new ones at both ends. */
function partOf(road: readonly RoutePoint[], from: number, to: number): RoutePoint[] {
  const at = (time: number): RoutePoint => {
    const k = Math.max(1, Math.min(road.length - 1, road.findIndex((p) => p[2] >= time) < 0 ? road.length - 1 : road.findIndex((p) => p[2] >= time)));
    const [a, b] = [road[k - 1]!, road[k]!];
    const t = Math.max(0, Math.min(1, (time - a[2]) / (b[2] - a[2] || 1)));
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, time];
  };
  return [at(from), ...road.filter((p) => p[2] > from && p[2] < to), at(to)];
}

const metre = 1 / 111_195;

/** A truck that comes from a stop goes back on the same road. It cannot turn on the spot, so it gets a small loop to the left. */
function turnRound(route: RoutePoint[], next: RoutePoint[]): void {
  const [a, b, c] = [route.at(-2)!, route.at(-1)!, next[1]!];
  const wide = Math.cos((b[1] * Math.PI) / 180);
  const way = (p: RoutePoint, q: RoutePoint) => { const [x, y] = [(q[0] - p[0]) * wide, q[1] - p[1]]; const long = Math.hypot(x, y) || 1; return [x / long, y / long] as const; };
  const [before, after] = [way(a, b), way(b, c)];
  if (before[0] * after[0] + before[1] * after[1] > -0.6) return;
  const radius = 13 * shorter * metre;
  // The land is smaller on the screen, so the loop has to be larger in reality.
  for (const turn of [0.25, 0.5, 0.75, 1]) {
    const angle = turn * Math.PI;
    const [ahead, left] = [Math.sin(angle) * radius, (1 - Math.cos(angle)) * radius];
    route.push([b[0] + (before[0] * ahead - before[1] * left) / wide, b[1] + before[1] * ahead + before[0] * left, b[2]]);
  }
}
