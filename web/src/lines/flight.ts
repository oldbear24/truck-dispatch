import type { Way } from './way';

// How high a plane is on its way. The server only knows metres on the line, so this is only for the eye: much lower than in reality, or one would never see plane and land together.

/** Where the wheels leave the runway and touch it again, how long it climbs, and how high it flies, in metres. */
export const [rolls, climbs, cruise] = [1900, 16_000, 1500];
const soft = (t: number) => t * t * (3 - 2 * t);

/** Metres over the land. */
export function heightAt({ meters }: Pick<Way, 'meters'>, at: number): number {
  const free = Math.min(at, meters - at) - rolls;
  return free <= 0 ? 0 : cruise * soft(Math.min(1, free / climbs));
}
/** How much its nose looks up, in radians. */
export function noseAt(way: Pick<Way, 'meters'>, at: number, isBack: boolean): number {
  const slope = Math.atan2(heightAt(way, at + 100) - heightAt(way, at - 100), 200) * (isBack ? -1 : 1);
  // Just before it touches down, the nose comes up a little.
  const isLanding = heightAt(way, at) > 0 && (isBack ? at : way.meters - at) < rolls + 900;
  return isLanding ? 0.05 : slope * 1.2;
}
/** How much it leans into a curve: the change of its direction between two points, in radians. */
export const leanOf = (turn: number, meters: number): number => Math.max(-0.45, Math.min(0.45, (turn / Math.max(1, meters)) * 5200));
