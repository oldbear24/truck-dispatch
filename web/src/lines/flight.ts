import type { LngLat } from '../map/style';
import { type LinePart, metersAt, placeAt, type Way, wayOf } from './way';

// How high a plane is on its way. The server only knows metres on the line, so this is only for the eye: much lower than in reality, or one would never see plane and land together.

/** Where the wheels leave the runway and touch it again, how long it climbs, and how high it flies, in metres. */
export const [rolls, climbs, cruise] = [1900, 16_000, 1500];
const soft = (t: number) => t * t * (3 - 2 * t);

/** Metres over the land. */
export function heightAt({ meters, inAir }: Pick<Way, 'meters' | 'inAir'>, at: number): number {
  const free = Math.min(inAir?.[0] ? Infinity : at, inAir?.[1] ? Infinity : meters - at) - rolls;
  return free <= 0 ? 0 : cruise * soft(Math.min(1, free / climbs));
}
/** How much its nose looks up, in radians. */
export function noseAt(way: Pick<Way, 'meters' | 'inAir'>, at: number, isBack: boolean): number {
  const slope = Math.atan2(heightAt(way, at + 100) - heightAt(way, at - 100), 200) * (isBack ? -1 : 1);
  // Just before it touches down, the nose comes up a little.
  const isLanding = heightAt(way, at) > 0 && !way.inAir?.[isBack ? 0 : 1] && (isBack ? at : way.meters - at) < rolls + 900;
  return isLanding ? 0.05 : slope * 1.2;
}
/** How much it leans into a curve: the change of its direction between two points, in radians. */
export const leanOf = (turn: number, meters: number): number => Math.max(-0.45, Math.min(0.45, (turn / Math.max(1, meters)) * 5200));

const [lonMeters, latMeters] = [111_320, 110_574];
const metersBetween = ([ax, ay]: LngLat, [bx, by]: LngLat): number => Math.hypot((bx - ax) * lonMeters * Math.cos((((ay + by) / 2) * Math.PI) / 180), (by - ay) * latMeters);
/** The radius of a circle in metres, and the real time for about one of them in milliseconds. */
const [radius, circles] = [3600, 42_000];

/** A whole circle that begins at a place and leads on in the direction in which the plane comes. */
export function circleAt([lon, lat]: LngLat, [dx, dy]: readonly [number, number]): Way {
  const kx = lonMeters * Math.cos((lat * Math.PI) / 180);
  const long = Math.hypot(dx * kx, dy * latMeters) || 1;
  const [ux, uy] = [(dx * kx) / long, (dy * latMeters) / long];
  // The middle lies to the right, and the plane turns with the clock.
  const [mx, my] = [uy * radius, -ux * radius];
  const points = Array.from({ length: 49 }, (_, i): LngLat => {
    const [cos, sin] = [Math.cos((i / 48) * 2 * Math.PI), Math.sin((i / 48) * 2 * Math.PI)];
    return [lon + (mx - mx * cos - my * sin) / kx, lat + (my - my * cos + mx * sin) / latMeters];
  });
  return { ...wayOf(points, 2 * Math.PI * radius), inAir: [true, true] };
}

/** Which way a plane flies now, and how far it is on it. Mostly that is its line, but it can also circle, or fly straight to another airport. */
export function flightOf(parts: readonly LinePart[], line: Way, isBack: boolean, now: number): { way: Way; meters: number; isBack: boolean } {
  const i = parts.findLastIndex((p) => p.startsAt <= now);
  const part = parts[i];
  const on = { way: line, meters: metersAt(parts, now), isBack };
  if (!part) return on;
  const share = Math.max(0, Math.min(1, (now - part.startsAt) / Math.max(1, part.endsAt - part.startsAt)));
  if (part.off) {
    const meters = metersBetween(part.off.from, part.off.to);
    return { way: { ...wayOf([part.off.from, part.off.to], meters), inAir: [i > 0, i < parts.length - 1] }, meters: meters * share, isBack: false };
  }
  // After the last part, it stands.
  if (part.fromMeters !== part.toMeters || now >= part.endsAt || i === 0 || i === parts.length - 1) return on;
  const [a, b] = [placeAt(line, part.fromMeters), placeAt(line, part.fromMeters + (isBack ? -400 : 400))];
  const way = circleAt(a, [b[0] - a[0], b[1] - a[1]]);
  // Only whole circles, so that it goes on from where it came.
  const times = Math.max(1, Math.round((part.endsAt - part.startsAt) / circles));
  return { way, meters: ((share * times) % 1) * way.meters, isBack: false };
}
