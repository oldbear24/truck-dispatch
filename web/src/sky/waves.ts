import { blows, type Wind } from './sky';

// The waves of the open sea. The picture of the water and the movement of a ship come from the same ones, so a ship always lies in its water.

export interface Wave { /** From crest to crest, in metres. */ long: number; /** Half of the way from the lowest to the highest point. */ high: number; x: number; z: number; /** In radians for a second. */ pace: number; shift: number }

/** How high the waves are that people talk about, in metres from below to above. Small in a light wind, and five metres in a storm, as on the Baltic Sea. */
export const waveHeight = (kmh: number): number => 0.12 + 5 * Math.min(1, Math.max(0, kmh) / 110) ** 1.55;

/** Long ones carry the height, and short ones make the water alive. They go with the wind, each a little to its side. */
const parts = [[118, 0.46, 0], [74, 0.27, 24], [47, 0.17, -31], [27, 0.085, 12], [15, 0.045, -52], [9, 0.022, 63]] as const;
export function wavesFor(wind: Wind): readonly Wave[] {
  const [bx, bz] = blows(wind);
  const all = waveHeight(wind.kmh);
  // In a light wind, the long ones are not there yet.
  const stretch = 0.45 + 0.55 * Math.min(1, wind.kmh / 70);
  return parts.map(([length, share, aside], i) => {
    const turn = (aside * Math.PI) / 180;
    const long = length * stretch;
    const steep = i < 3 ? 1 : 1.25 - 0.25 * Math.min(1, wind.kmh / 60);
    return { long, high: (all / 2) * share * 1.15 * steep, x: bx * Math.cos(turn) - bz * Math.sin(turn), z: bx * Math.sin(turn) + bz * Math.cos(turn), pace: Math.sqrt((9.81 * 2 * Math.PI) / long), shift: i * 2.1 };
  });
}

/** How high the water is at a place, in metres over the calm sea. */
export const waterAt = (waves: readonly Wave[], x: number, z: number, seconds: number): number =>
  waves.reduce((sum, w) => sum + w.high * Math.sin(((x * w.x + z * w.z) * 2 * Math.PI) / w.long - w.pace * seconds + w.shift), 0);

export interface Swing { /** Metres up. */ up: number; /** The bow up, in radians. */ pitch: number; /** To the right side, in radians. */ roll: number }
/** How a ship lies in the waves. It is long, so short waves pass below it without moving it, and a loaded one is calmer. `turn` is where its bow looks: x and z of the way ahead. */
export function swingOf(waves: readonly Wave[], at: { x: number; z: number }, ahead: readonly [x: number, z: number], size: { long: number; wide: number }, seconds: number, loaded = 0.5): Swing {
  const felt = waves.filter((w) => w.long > size.wide * 1.5);
  const point = (along: number, side: number) => waterAt(felt, at.x + ahead[0] * along - ahead[1] * side, at.z + ahead[1] * along + ahead[0] * side, seconds);
  const [half, wide] = [size.long * 0.36, size.wide * 0.5];
  const [bow, middle, stern] = [point(half, 0), point(0, 0), point(-half, 0)];
  const [right, left] = [point(0, wide) , point(0, -wide)];
  const calm = 1 - 0.35 * loaded;
  return { up: ((bow + middle + stern) / 3) * calm, pitch: Math.atan2(bow - stern, 2 * half) * 0.9 * calm, roll: Math.atan2(left - right, 2 * wide) * 0.55 * calm };
}
