import { degrees, weatherName } from '../almanac/almanac';
import type { WeatherKind } from '../api';
import { kilometres } from '../format';
import { type CloudKind, type Layer, type Level, type Wind, windAt } from '../sky/sky';

// What the picture of a flight from the side needs: heights, clouds, winds and ice along the way. All numbers come from the server.

/** A part of the flight with the same weather, in the order in which the plane comes there. */
export interface AirPiece {
  /** Along the flight, counted from its start. */
  fromMeters: number;
  toMeters: number;
  at: number;
  region: string;
  kind: WeatherKind;
  temperature: number;
  sure: 'now' | 'tomorrow' | 'later';
  /** Above this height it is colder than 0 degrees. 0 on a cold day. */
  freezesAt: number;
  layers: Layer[];
  ground: Wind;
  middle: Wind;
  high: Wind;
  /** It flies round a thunderstorm here. */
  storm: boolean;
}
export type Why = 'wind' | 'ice' | 'fuel' | 'late' | 'same';

/** The top of the picture, in metres. */
const ceiling = 9800;
/** From 0 on the ground to 1 at the top. Low heights get more room, because most clouds are there. */
export const shareOf = (meters: number): number => (Math.max(0, Math.min(ceiling, meters)) / ceiling) ** 0.72;

/** How long the plane climbs until a height, in metres of its way, and how long it comes down. Never more than a third of a short flight. */
export const climbOf = (high: number, whole: number): readonly [up: number, down: number] => [Math.min(whole / 3, 6000 + high * 9), Math.min(whole / 3, 9000 + high * 11)];
/** How high it is at a place on its way. */
export function heightAt(at: number, high: number, whole: number): number {
  const [up, down] = climbOf(high, whole);
  const t = Math.max(0, Math.min(1, Math.min(at / up, (whole - at) / down)));
  return high * t * t * (3 - 2 * t);
}

/** km/h along the way. More than 0 helps. */
export function helpOf(piece: Pick<AirPiece, Level>, high: number, course: number): number {
  const { from, kmh } = windAt({ winds: piece }, high);
  return kmh * Math.cos(((from + 180 - course) * Math.PI) / 180);
}

/** Only flat clouds have ice in them, where it is a little colder than 0 degrees. In colder ones, all of it is snow already. */
const icy: readonly CloudKind[] = ['stratus', 'stratocumulus'];
const coldest = 20 / 6.5 * 1000;
export const hasIce = ({ layers, freezesAt }: Pick<AirPiece, 'layers' | 'freezesAt'>, high: number): boolean =>
  high >= freezesAt && high <= freezesAt + coldest && layers.some((l) => icy.includes(l.kind) && high >= l.base && high <= l.top);

/** "32 km/h from behind" */
export const windText = (kmh: number): string => (Math.abs(kmh) < 3 ? 'No wind along the way' : `${Math.round(Math.abs(kmh))} km/h of wind ${kmh > 0 ? 'from behind' : 'from the front'}`);

/** "1,000 m high, 20 km/h of wind from behind, ice for 120 km" */
export const heightText = ({ high, wind, iceMeters }: { high: number; wind: number; iceMeters?: number }): string =>
  `${high.toLocaleString('en-GB')} m high, ${windText(wind).replace(/^No/, 'no')}${iceMeters ? `, ice for ${kilometres(iceMeters)}` : ''}.`;

const reasons: Record<Exclude<Why, 'same'>, string> = {
  wind: 'because of the wind', ice: 'because it stays out of the ice', fuel: 'because it needs the least fuel', late: 'because all loads come in time only there',
};
/** Which height is the best one on this flight. `name` is that of the choice, such as "High". */
export const bestText = (name: string, why: Why): string => (why === 'same' ? 'The usual height is right for this flight.' : `Best on this flight: ${name.toLowerCase()}, ${reasons[why]}.`);

/** The sky along the way in words, for those who cannot see the picture: "Heat, 30°, then Thunderstorm, 18°, then Clouds, 19°" */
export const skyText = (air: readonly Pick<AirPiece, 'kind' | 'temperature'>[]): string => air.map((p) => `${weatherName[p.kind]}, ${degrees(p.temperature)}`).join(', then ');
/** The least sure part decides. Undefined for a flight of today. */
export const sureOf = (air: readonly Pick<AirPiece, 'sure'>[]): string | undefined =>
  (air.some((p) => p.sure === 'later') ? 'This sky is expected for then. That is right on 6 of 10 days.' : air.some((p) => p.sure === 'tomorrow') ? 'This sky is expected for then. That is right on 9 of 10 days.' : undefined);
