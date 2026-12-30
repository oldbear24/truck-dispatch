import type { OwnRoad, Strand } from './net';
import { step } from './path';
import type { LineKind } from './tiles';

// The land is four times smaller than it is, and the streets are not. So not all streets of a town have room. This step chooses: larger roads
// before smaller ones, and those that meet the own road before others. What would lie on another road for more than a junction is left out.

/** A part of a road from one junction to the next. */
interface Reach { way: Strand; from: number; to: number; rank: number; long: number; ends: [number, number]; isOut: boolean; /** Ends that open into the own road now, because what was between them is gone. */ opens: [boolean, boolean] }

const ranks: Partial<Record<LineKind, number>> = { motorway: 0, dual: 1, ramp: 3.5, rail: 2.5, road: 3, street: 5, track: 8 };
/** Metres of a lane that only cuts the corner of a junction. The map has many of them, and most have no room here. */
const lane = 42;
/** Beside each other, two roads have at least this between their edges. */
const between = 1.2;
/** Shorter ones that have lost their other end are left out, too, and so are short ones that never had one. */
const [stub, blind] = [130, 32];
const cell = 16;

/** @param arms How many roads met at each junction before anything was left out. */
export function choose(ways: readonly Strand[], own: OwnRoad, isWater: (x: number, z: number) => boolean, arms: ReadonlyMap<number, number>): Strand[] {
  const reaches: Reach[] = ways.flatMap((way) => {
    const last = way.x.length - 1;
    const cuts = [0, ...way.node.flatMap((n, i) => (i > 0 && i < last && n >= 0 && (arms.get(n) ?? 0) > 2 ? [i] : [])), last];
    return cuts.slice(1).map((to, k): Reach => {
      const from = cuts[k]!;
      const meetsOwn = (way.start === 'own' && from === 0) || (way.end === 'own' && to === last);
      const closest = way.side.slice(from, to + 1).reduce((least, d) => Math.min(least, Math.abs(d)), 999);
      return { way, from, to, long: way.along[to]! - way.along[from]!, ends: [way.node[from]!, way.node[to]!], isOut: false, opens: [false, false], rank: (way.kind === 'ramp' && way.along[to]! - way.along[from]! >= lane ? 2 : ranks[way.kind]!) - (meetsOwn ? 1.5 : 0) + closest / 1000 };
    });
  }).sort((a, b) => a.rank - b.rank);

  const cells = new Map<number, [reach: Reach, at: number][]>();
  const keyOf = (x: number, z: number) => Math.floor(x / cell) * 100_003 + Math.floor(z / cell);
  const isTown = ({ way: { sample }, from, to }: Reach) => { const at = sample[(from + to) >> 1]!; return at < 0 || own.isTown(Math.round(at)); };
  const doors: { sample: number; isRight: boolean; half: number }[] = [];

  for (const reach of reaches) {
    const { way, from, to } = reach;
    const isFree = way.kind === 'street' || way.kind === 'track' || (way.kind === 'road' && isTown(reach) && reach.long < 250) || (way.kind === 'ramp' && reach.long < lane);
    if (isFree) {
      if (way.kind === 'track' && isWet(reach, isWater)) reach.isOut = true;
      else reach.isOut = overlap(reach, cells, keyOf) > 5;
      if (reach.isOut) continue;
    }
    for (const [is, i] of [[way.start === 'own' && from === 0 && !way.slips.start, 0], [way.end === 'own' && to === way.x.length - 1 && !way.slips.end, to]] as const) {
      if (!is || way.sample[i]! < 0) continue;
      const door = { sample: way.sample[i]!, isRight: way.side[i]! > -1, half: way.width / 2 + 3 };
      // Two mouths beside each other would be one large patch.
      if (isFree && doors.some((d) => d.isRight === door.isRight && Math.abs(d.sample - door.sample) * step < d.half + door.half)) reach.isOut = true;
      else doors.push(door);
    }
    if (reach.isOut) continue;
    for (let i = from; i < to; i++) {
      const key = keyOf((way.x[i]! + way.x[i + 1]!) / 2, (way.z[i]! + way.z[i + 1]!) / 2);
      const list = cells.get(key);
      if (list) list.push([reach, i]);
      else cells.set(key, [[reach, i]]);
    }
  }

  const isOnOwn = ({ way, from, to, opens }: Reach, k: 0 | 1) => opens[k] || (k ? to === way.x.length - 1 && way.end !== null : from === 0 && way.start !== null);
  const isShort = ({ way, long }: Reach) => way.kind === 'street' || way.kind === 'track' || (way.kind === 'ramp' && long < lane);
  /** What it met there is gone, but the own road is right in front of it. */
  const reachesOwn = ({ way, from, to }: Reach, k: 0 | 1): boolean => {
    const i = k ? to : from;
    if (way.sample[i]! < 0 || way.turn[i]! < 0.6) return false;
    const at = Math.round(way.sample[i]!);
    const { far, right } = own.edgesAt(at);
    const isRight = way.side[i]! > (far + right) / 2;
    const beyond = isRight ? way.side[i]! - right : far - way.side[i]!;
    const inner = way.side[k ? Math.max(from, to - 2) : Math.min(to, from + 2)]!;
    const door = { sample: way.sample[i]!, isRight, half: way.width / 2 + 3 };
    if (beyond < 0 || beyond > 14 || Math.abs(inner) < Math.abs(way.side[i]!) || own.isBridge(at) || own.isTunnel(at)) return false;
    if (doors.some((d) => d.isRight === isRight && Math.abs(d.sample - door.sample) * step < d.half + door.half)) return false;
    doors.push(door);
    return true;
  };
  // A street whose other end is gone would end in the middle of nowhere.
  for (let round = 0; round < 6; round++) {
    const now = armsOf(reaches.filter((r) => !r.isOut));
    let isSame = true;
    for (const reach of reaches) {
      // Nothing ends in a pond.
      if (!reach.isOut && reach.way.kind !== 'motorway' && reach.long < 200 && ([0, 1] as const).some((k) => !isOnOwn(reach, k) && reach.ends[k] >= 0 && now.get(reach.ends[k]) === 1 && isWater(reach.way.x[k ? reach.to : reach.from]!, reach.way.z[k ? reach.to : reach.from]!))) {
        reach.isOut = true;
        isSame = false;
        continue;
      }
      if (reach.isOut || !(isShort(reach) || (reach.way.kind === 'road' && isTown(reach)))) continue;
      const lost = ([0, 1] as const).filter((k) => { const n = reach.ends[k]; return !isOnOwn(reach, k) && (n < 0 || now.get(n) === 1) && ((arms.get(n) ?? 0) > 1 || (n >= 0 && reach.long < blind)); });
      for (const k of lost) if ((arms.get(reach.ends[k]) ?? 0) > 1 && reachesOwn(reach, k)) {
        reach.opens[k] = true;
        isSame = false;
      }
      if (!lost.some((k) => !reach.opens[k]) || reach.long > (isOnOwn(reach, 0) || isOnOwn(reach, 1) ? 45 : stub)) continue;
      reach.isOut = true;
      isSame = false;
    }
    if (isSame) break;
  }

  const byWay = new Map<Strand, Reach[]>();
  for (const r of reaches) { const list = byWay.get(r.way); if (list) list.push(r); else byWay.set(r.way, [r]); }
  return ways.flatMap((way) => {
    const mine = byWay.get(way)!.sort((a, b) => a.from - b.from);
    if (mine.every((r) => !r.isOut && !r.opens.includes(true))) return [way];
    const parts: { from: number; to: number; opens: [boolean, boolean] }[] = [];
    for (const { from, to, isOut, opens } of mine) {
      if (isOut) continue;
      const before = parts.at(-1);
      if (before && before.to === from) [before.to, before.opens[1]] = [to, opens[1]];
      else parts.push({ from, to, opens: [...opens] });
    }
    return parts.map(({ from, to, opens }) => { const part = partOf(way, from, to); if (opens[0]) part.start = 'own'; if (opens[1]) part.end = 'own'; return part; });
  });
}

/** How many ways lead away from each junction. */
export function armsOf(all: readonly { way: Strand; from: number; to: number }[]): Map<number, number> {
  const arms = new Map<number, number>();
  for (const { way, from, to } of all) for (let i = from; i <= to; i++) {
    const n = way.node[i]!;
    if (n >= 0) arms.set(n, (arms.get(n) ?? 0) + (i === from || i === to ? 1 : 2));
  }
  return arms;
}

const isWet = ({ way, from, to }: Reach, isWater: (x: number, z: number) => boolean) => {
  let count = 0;
  for (let i = from; i <= to; i++) if (!way.from[i]!.isBridge && isWater(way.x[i]!, way.z[i]!)) count++;
  return count > 1;
};

/** Metres, one after the other, on which a road would lie on others that are there already. A common junction does not count. */
function overlap(reach: Reach, cells: ReadonlyMap<number, readonly [reach: Reach, at: number][]>, keyOf: (x: number, z: number) => number): number {
  const { way, from, to } = reach;
  let [run, most] = [0, 0];
  for (let i = from; i < to; i++) {
    const [mx, mz] = [(way.x[i]! + way.x[i + 1]!) / 2, (way.z[i]! + way.z[i + 1]!) / 2];
    const [wx, wz] = [way.x[i + 1]! - way.x[i]!, way.z[i + 1]! - way.z[i]!];
    const long = Math.hypot(wx, wz) || 1;
    let isOn = false;
    for (let u = -1; u <= 1 && !isOn; u++) for (let v = -1; v <= 1 && !isOn; v++) for (const [other, k] of cells.get(keyOf(mx + u * cell, mz + v * cell)) ?? []) {
      const o = other.way;
      const [ax, az, dx, dz] = [o.x[k]!, o.z[k]!, o.x[k + 1]! - o.x[k]!, o.z[k + 1]! - o.z[k]!];
      const t = Math.max(0, Math.min(1, ((mx - ax) * dx + (mz - az) * dz) / (dx * dx + dz * dz || 1)));
      const needs = (way.width + o.width) / 2 + between;
      if (Math.hypot(ax + dx * t - mx, az + dz * t - mz) > needs) continue;
      if (Boolean(way.from[i]!.isBridge) !== Boolean(o.from[k]!.isBridge)) continue;
      const across = Math.abs(wx * dz - wz * dx) / (long * (Math.hypot(dx, dz) || 1));
      const isMeeting = [from, to].some((e) => way.node[e]! >= 0 && other.ends.includes(way.node[e]!) && Math.hypot(way.x[e]! - mx, way.z[e]! - mz) < needs + 3);
      if (isMeeting) continue;
      // A track that crosses a road without a bridge would only lie on it.
      if (across > 0.6 && way.kind === 'track' && o.kind !== 'track' && way.start !== 'own' && way.end !== 'own') return Infinity;
      if (across > 0.6) continue;
      isOn = true;
      break;
    }
    run = isOn ? run + long : 0;
    most = Math.max(most, run);
  }
  return most;
}

/** A part of a road as one of its own. */
export function partOf(s: Strand, from: number, to: number): Strand {
  const some = <T>(all: readonly T[]) => all.slice(from, to + 1);
  const inside = (all: readonly number[]) => all.filter((i) => i >= from && i <= to).map((i) => i - from);
  const isFirst = from === 0;
  const isLast = to === s.x.length - 1;
  return {
    ...s, from: some(s.from), x: some(s.x), z: some(s.z), node: some(s.node), sample: some(s.sample), side: some(s.side), turn: some(s.turn), along: some(s.along).map((v) => v - s.along[from]!),
    start: isFirst ? s.start : null, end: isLast ? s.end : null, slips: { start: isFirst && s.slips.start, end: isLast && s.slips.end }, over: inside(s.over), under: inside(s.under), bare: new Uint8Array(0), isTown: new Uint8Array(0), edges: { start: null, end: null }, flares: [0, 0], stops: [0, 0],
  };
}
