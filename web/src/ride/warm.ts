import type { City, RoutePoint } from '../api';
import { isSameWay } from './company';
import { squareSize } from './land';
import { farStep } from './maker';
import { createPath, type Path, seenMore, step, tileOf } from './path';
import { pieceLength } from './road';
import { stagesOf } from './signs';
import { landmarksOf } from './signs';
import type { Answer, Order } from './worker';

// In a city, all streets have to be connected before one can see the first of them. So that begins as soon as somebody looks at a truck on
// the map, and a ride goes on with the same worker and with everything that it has made.

/** Makes the land. It needs a moment to begin, so it starts before anything else. */
export const startWorker = () => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });

export interface Warm { route: readonly RoutePoint[]; path: Path; worker: Worker; /** What it has made so far, in its order. */ kept: Answer[] }
let warm: Warm | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
/** Nobody has clicked for so long, in milliseconds. */
const patience = 90_000;

export function coolRide(): void {
  clearTimeout(timer);
  warm?.worker.terminate();
  warm = null;
}

/** The sample of a way that is nearest to a place. */
export function nearestSample({ frame, count, x, z }: Path, at: readonly [lon: number, lat: number]): number {
  const [a, b] = tileOf(at);
  const [px, pz] = [(a - frame.left) * frame.size, (b - frame.top) * frame.size];
  let [best, found] = [Infinity, 0];
  for (let i = 0; i < count; i++) { const far = (x[i]! - px) ** 2 + (z[i]! - pz) ** 2; if (far < best) [best, found] = [far, i]; }
  return found;
}

/** Makes the first land of a ride that may begin soon, around a place on its way. */
export function warmRide(route: readonly RoutePoint[], at: readonly [lon: number, lat: number], cities: readonly City[], map: string, heights: string, start = startWorker): void {
  clearTimeout(timer);
  timer = setTimeout(coolRide, patience);
  if (warm && isSameWay(warm.route, route)) return;
  warm?.worker.terminate();
  const path = createPath(route as RoutePoint[], seenMore);
  const worker = start();
  const kept: Answer[] = [];
  warm = { route, path, worker, kept };
  worker.onmessage = ({ data }: MessageEvent<Answer>) => { kept.push(data); };
  const tell = (order: Order) => worker.postMessage(order);
  tell({ do: 'begin', map, heights, path, stages: stagesOf(path, cities as City[]), marks: landmarksOf(path, cities as City[]) });
  const sample = nearestSample(path, at);
  const [x, z] = [path.x[sample]!, path.z[sample]!];
  const size = squareSize(path.frame);
  const [column, row] = [Math.floor(x / size), Math.floor(z / size)];
  const last = Math.ceil((path.count - 1) / pieceLength) - 1;
  const piece = Math.floor(sample / pieceLength);
  tell({ do: 'road', number: Math.min(last, piece) });
  tell({ do: 'square', key: `${column} ${row}` });
  tell({ do: 'far', key: `${Math.round(x / farStep / 4) * 4} ${Math.round(z / farStep / 4) * 4}` });
  for (let more = 1; more <= Math.ceil(300 / step / pieceLength); more++) if (piece + more <= last) tell({ do: 'road', number: piece + more });
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (a || b) tell({ do: 'square', key: `${column + a} ${row + b}` });
}

/** The ride takes it over, if it is for the same way. */
export function takeWarm(route: readonly RoutePoint[]): Warm | null {
  if (!warm || !isSameWay(warm.route, route)) return null;
  const mine = warm;
  clearTimeout(timer);
  warm = null;
  return mine;
}
