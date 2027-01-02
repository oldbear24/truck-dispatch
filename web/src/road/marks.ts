import type { Detour, Leg, Segment, StopKind } from '../api';
import type { LngLat } from '../map/style';
import { type Roads, positionAt } from '../progress';
import { breakdownName, troubleName } from './causes';
import { spotAt, stopText } from './stops';

/** Something that stands beside the road of one trip on its small map. */
export interface Mark {
  /** The symbol. A break somewhere on the road has none of a stop. */
  kind: StopKind | 'hold' | 'wait' | 'repair';
  at: LngLat;
  text: string;
  /** Of the stop, if it stands at one. */
  id?: string;
}

/** Where a vehicle stands on its way and why. What stands at the same stop twice has one mark, and the places of a load have their own. */
export function marksOf(plan: { legs: Leg[]; segments?: Segment[]; detours?: Detour[] }, roads: Roads): Mark[] {
  const { legs, segments = [], detours } = plan;
  const marks: Mark[] = [];
  const seen = new Set<string>();
  segments.forEach((s, i) => {
    const onRoad = () => positionAt({ legs, segments, detours }, roads, s.startsAt);
    if (s.kind === 'wait' || s.kind === 'repair' || s.kind === 'check') {
      const at = onRoad();
      if (at) marks.push({ kind: s.kind === 'repair' ? 'repair' : 'wait', at, text: s.kind === 'repair' ? breakdownName(s.cause) : troubleName(s.kind === 'check' ? 'weight_check' : s.cause) });
      return;
    }
    if (s.kind === 'refuel' && s.stop) {
      // A break at the same place says less than the fuel.
      const { id, lon, lat } = s.stop;
      if (seen.has(id)) marks.splice(marks.findIndex((m) => m.id === id), 1);
      seen.add(id);
      marks.push({ kind: 'fuel', at: [lon, lat], text: `Fuel at ${stopText(s.stop)}`, id });
      return;
    }
    if (s.kind !== 'break' && s.kind !== 'rest' && s.kind !== 'park' && s.kind !== 'harbour') return;
    const spot = spotAt(segments, i, legs);
    if (spot === 'road') {
      const at = onRoad();
      if (at) marks.push({ kind: 'hold', at, text: `${s.kind === 'rest' ? 'Daily rest' : s.kind === 'park' ? 'Waiting' : 'Break'} at the road` });
    } else if ('stop' in spot && !seen.has(spot.stop.id)) {
      const { id, kind, lon, lat } = spot.stop;
      seen.add(id);
      marks.push({ kind, at: [lon, lat], text: stopText(spot.stop), id });
    }
  });
  return marks;
}
