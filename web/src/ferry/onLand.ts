import { plainLook } from '../garage/carriers/look';
import { type Way, wayOf } from '../lines/way';
import type { TrainOnLand } from '../map/land';
import { ferries, type Ferry, shipsAt } from './ferries';

const ways = new WeakMap<Ferry, Way>();
const wayOfFerry = (ferry: Ferry): Way => { let way = ways.get(ferry); if (!way) ways.set(ferry, way = wayOf(ferry.way, ferry.meters)); return way; };

/** The ships at sea, as the land in 3D wants them: like the boats of others on a river. */
export function shipsOnLand(gameTimeAt: (now: number) => number, now: number): TrainOnLand[] {
  return shipsAt(ferries(), gameTimeAt(now)).map(({ ferry, from, leavesAt, landsAt }) => {
    const way = wayOfFerry(ferry);
    const shareAt = (later: number) => Math.max(0, Math.min(1, (gameTimeAt(now + later) - leavesAt) / (landsAt - leavesAt)));
    return { id: `${ferry.id}.${from}.${leavesAt}`, kind: 'boat', way, head: (later) => way.meters * (from === 0 ? shareAt(later) : 1 - shareAt(later)), isBack: from === 1, look: plainLook.boat, loads: [], other: { model: 'ferry', look: 0 } };
  });
}
