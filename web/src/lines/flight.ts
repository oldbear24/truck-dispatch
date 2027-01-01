import type { LngLat } from '../map/style';
import { curveOf, placeOf, taxiOf } from './ground';
import { type LinePart, metersAt, placeAt, type Way, wayOf } from './way';

// How high a plane is on its way. The server only knows metres on the line, so this is only for the eye: much lower than in reality, or one would never see plane and land together.

/** Where the wheels leave the runway and touch it again, how long it climbs, and how high it flies, in metres. */
export const [rolls, climbs, cruise] = [1900, 16_000, 1500];
const soft = (t: number) => t * t * (3 - 2 * t);

/** Metres over the land. */
export function heightAt({ meters, inAir, isGround }: Pick<Way, 'meters' | 'inAir' | 'isGround'>, at: number): number {
  if (isGround) return 0;
  const free = Math.min(inAir?.[0] ? Infinity : at, inAir?.[1] ? Infinity : meters - at) - rolls;
  return free <= 0 ? 0 : cruise * soft(Math.min(1, free / climbs));
}
/** How much its nose looks up, in radians. */
export function noseAt(way: Pick<Way, 'meters' | 'inAir' | 'isGround'>, at: number, isBack: boolean): number {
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

/** Whether a part is the time on the ground at the end of a flight. */
const isStand = ({ off }: LinePart, isLast: boolean): boolean => isLast && !!off && metersBetween(off.from, off.to) < 1;

/** Whether a part between a runway and the line comes down to it. Null if nobody knows the runway yet. */
function landingAt({ off }: LinePart): boolean | null {
  const begins = off?.runway && placeOf(off.runway)?.points?.[0];
  return begins ? metersBetween(off.to, begins) < metersBetween(off.from, begins) : null;
}

/** Which way a plane flies now, and how far it is on it. Mostly that is its line, but it can also circle, or fly straight to another airport. */
export function flightOf(parts: readonly LinePart[], line: Way, isBack: boolean, now: number): { way: Way; meters: number; isBack: boolean } {
  const i = parts.findLastIndex((p) => p.startsAt <= now);
  const part = parts[i];
  const on = { way: line, meters: metersAt(parts, now), isBack };
  if (!part) return on;
  const share = Math.max(0, Math.min(1, (now - part.startsAt) / Math.max(1, part.endsAt - part.startsAt)));
  const taxi = part.ground && taxiOf(part.ground.way);
  if (part.ground && taxi) return { way: taxi, meters: taxi.metersOf(part.ground.from + (part.ground.to - part.ground.from) * share), isBack: false };
  // Only whole circles, so that it goes on from where it came.
  const circle = (at: LngLat, to: LngLat) => {
    const way = circleAt(at, [to[0] - at[0], to[1] - at[1]]);
    const times = Math.max(1, Math.round((part.endsAt - part.startsAt) / circles));
    return { way, meters: ((share * times) % 1) * way.meters, isBack: false };
  };
  const isLast = i === parts.length - 1;
  if (part.off && metersBetween(part.off.from, part.off.to) < 1) {
    // A flight from Brno has no line below it, so its stays are only a point. At the end, it stands there.
    const [lon, lat] = part.off.to;
    const came = parts[i - 1]?.off?.from ?? [lon - 0.02, lat];
    if (isLast || now >= part.endsAt) return { way: wayOf([[lon, lat], [lon + 0.02, lat]], 1400), meters: 0, isBack: false };
    return circle([lon, lat], [2 * lon - came[0], 2 * lat - came[1]]);
  }
  const landsAt = part.off?.runway ? landingAt(part) : null;
  if (part.off?.runway && landsAt !== null) {
    // The take-off, the climb and so on are parts of one curve. Whoever turns back to the same runway begins another one.
    const isSame = (p: LinePart | undefined) => !!p && p.off?.runway === part.off!.runway && landingAt(p) === landsAt;
    let [first, last] = [i, i];
    while (isSame(parts[first - 1])) first--;
    while (isSame(parts[last + 1])) last++;
    const goal = landsAt ? parts.slice(last + 1).find((p) => p.ground)?.ground?.way : undefined;
    const curve = curveOf(part.off.runway, landsAt, goal ? placeOf(goal)?.points?.[0] : undefined);
    const [begins, ends] = [parts[first]!.startsAt, parts[last]!.endsAt];
    if (curve) return { way: curve, meters: curve.meters * Math.max(0, Math.min(1, (now - begins) / Math.max(1, ends - begins))), isBack: false };
  }
  if (part.off) {
    const meters = metersBetween(part.off.from, part.off.to);
    return { way: { ...wayOf([part.off.from, part.off.to], meters), inAir: [i > 0, !isLast && !isStand(parts[i + 1]!, i + 1 === parts.length - 1)] }, meters: meters * share, isBack: false };
  }
  // After the last part, it stands.
  if (part.fromMeters !== part.toMeters || now >= part.endsAt || i === 0 || isLast) return on;
  return circle(placeAt(line, part.fromMeters), placeAt(line, part.fromMeters + (isBack ? -400 : 400)));
}
