import type { SpotOnLand } from '../map/land';
import type { LngLat } from '../map/style';
import type { Line } from './api';
import { placeAt, type Way, wayOf } from './way';

/** The land looks for free ground along the first part of a line, in metres. */
const reach = 620;

export const berthId = (line: Line['id'], isBack: boolean): string => `berth ${line} ${isBack ? 1 : 0}`;

/** The terminals and quays at both ends of the lines. Planes stand at their airport, which is there already. */
/** `placeOf` tells where the trucks go at a stop, so that both are on the same side of the river. */
export function berthsOf(lines: readonly (Pick<Line, 'id' | 'kind' | 'points' | 'meters'> & Partial<Pick<Line, 'stops'>>)[], placeOf: (place: string) => LngLat | undefined = () => undefined): SpotOnLand[] {
  return lines.flatMap(({ id, kind, points, meters, stops }): SpotOnLand[] => {
    if (kind === 'plane' || points.length < 2) return [];
    const way = wayOf(points, meters);
    return [false, true].map((isBack) => {
      const along = firstPart(way, isBack);
      const stop = stops?.[isBack ? 1 : 0];
      const near = stop && placeOf(stop.place);
      return { id: berthId(id, isBack), kind: kind === 'train' ? 'terminal' : 'quay', at: along[0]!, along, ...(near && { near }) };
    });
  });
}

function firstPart(way: Way, isBack: boolean): LngLat[] {
  const count = Math.max(2, Math.ceil(Math.min(reach, way.meters) / 20));
  return Array.from({ length: count + 1 }, (_, i) => { const metres = (i / count) * Math.min(reach, way.meters); return placeAt(way, isBack ? way.meters - metres : metres); });
}
