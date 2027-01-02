import type { CarrierModelId } from '../garage/carriers/look';
import type { Wind } from '../sky/sky';
import { waveHeight } from '../sky/waves';
import type { Outside } from '../yard/outside';
import type { Emergency } from './api';
import { partNow } from './phase';
import type { SeaWeather } from './seaApi';
import { skyOf } from './seaWords';
import { type LinePart, metersAt } from './way';

// What one sees when riding along with a ship: the land of the map near both ports, and the open sea between them. Nothing here draws anything.

/** So near to a port, a pilot is on board, and one sees its land. In metres, as on the server. */
const nearPort = 12_000;
/** Whether a ship is on the open sea now. Everything before its first part and after its last one is in a port. */
export function isOnOpenSea(parts: readonly LinePart[] | undefined, meters: number, now: number): boolean {
  if (!parts?.length || now < parts[0]!.startsAt || now >= parts.at(-1)!.endsAt) return false;
  const at = metersAt(parts, now);
  return at > nearPort && at < meters - nearPort;
}

/** How a ship lies in the picture. */
export interface AtSea {
  /** Metres in a second, as in real life. 0 while it stands. */
  speed: number;
  /** For the waves. Behind the islands they are lower than this wind would make them on the open sea. */
  wind: Wind;
  /** How much of the water is covered with ice, from 0 to 1. */
  ice: number;
  /** The icebreaker goes ahead. */
  hasBreaker: boolean;
  /** It stands where the ice begins. */
  isAtEdge: boolean;
  /** It turns its bow into the wind and waits, and there is land far away. */
  isWaiting: boolean;
  /** Its engine is broken. */
  smokes: boolean;
}

/** The wind that makes waves of this height on the open sea. The other way round as `waveHeight`, so that the picture fits the plan. */
export function windFor(waves: number): number {
  return 110 * Math.max(0, Math.min(1, (waves - waveHeight(0)) / 5)) ** (1 / 1.55);
}

const [usual, inStorm, behindBreaker] = [6.7, 3.7, 3.9];
export function atSeaNow(parts: readonly LinePart[], weather: SeaWeather | undefined, emergency: Pick<Emergency, 'kind' | 'at' | 'goesOnAt'> | null | undefined, now: number): AtSea {
  const part = partNow(parts, now);
  const does = part?.phase || part?.stay?.kind || '';
  const isBroken = !!emergency && emergency.kind === 'shipEngine' && emergency.at <= now && (emergency.goesOnAt === null || now < emergency.goesOnAt);
  const stands = isBroken || !!part?.stay || (!!part && part.fromMeters === part.toMeters);
  const isIcy = does === 'inIce' || does === 'behindBreaker' || does === 'icebreaker';
  return {
    speed: stands ? 0 : does === 'slowInStorm' ? inStorm : does === 'behindBreaker' ? behindBreaker : usual,
    wind: { from: weather?.windFrom ?? 270, kmh: windFor(weather?.waves ?? 0.7) },
    ice: does === 'inIce' ? 0.34 : isIcy ? 0.52 : 0,
    hasBreaker: does === 'behindBreaker', isAtEdge: does === 'icebreaker', isWaiting: does === 'seaStorm', smokes: isBroken,
  };
}

/** The sky over the sea. What falls from it follows from its kind, because there is no region of the land out there. */
export function outsideAtSea(base: Outside, weather: SeaWeather | undefined): Outside {
  if (!weather) return base;
  const { rain: _rain, snow: _snow, snowfall: _snowfall, fog: _fog, ...rest } = base;
  const kind = skyOf(weather.sky);
  return { ...rest, kind, ...(kind === 'rain' && { rain: 0.7 }), ...(kind === 'storm' && { rain: 0.9 }), ...(kind === 'snow' && { snowfall: 0.7 }), ...(kind === 'fog' && { fog: 0.8 }) };
}

/** Of each model in metres, and the top of its funnel. */
export const shipSizes: Partial<Record<CarrierModelId, { long: number; wide: number; funnel: readonly [x: number, y: number, z: number] }>> = {
  sea_0: { long: 79, wide: 14, funnel: [-31.6, 14.2, 0] }, sea_1: { long: 118, wide: 18, funnel: [-53.6, 19.6, 0] }, sea_2: { long: 149, wide: 27.4, funnel: [-59, 21.6, 4.3] },
};
