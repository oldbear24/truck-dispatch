import type { RoutePoint, Segment } from './types';

/** Index of the stage running at a moment, or the last one after arrival. */
export function stageAt(segments: Segment[], now: number): number {
  const i = segments.findIndex((s) => now < s.endsAt);
  return i < 0 ? segments.length - 1 : i;
}

/** Driving time completed at a moment. It stands still during breaks. */
export function drivenAt(segments: Segment[], now: number): number {
  const s = segments[stageAt(segments, now)];
  if (!s) return 0;
  const share = Math.min(1, Math.max(0, (now - s.startsAt) / (s.endsAt - s.startsAt)));
  return s.driveFrom + (s.driveTo - s.driveFrom) * share;
}

/** Splits a route where the truck is: the road behind it and the road ahead. */
export function splitRoute(points: RoutePoint[], driven: number) {
  let lo = 0;
  let hi = points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid]![2] < driven) lo = mid + 1;
    else hi = mid;
  }
  const b = points[lo]!;
  const a = points[Math.max(0, lo - 1)]!;
  const t = b[2] > a[2] ? Math.min(1, Math.max(0, (driven - a[2]) / (b[2] - a[2]))) : 1;
  const position: [number, number] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const coords = (p: RoutePoint[]) => p.map(([lon, lat]): [number, number] => [lon, lat]);
  return { position, behind: [...coords(points.slice(0, lo)), position], ahead: [position, ...coords(points.slice(lo))] };
}
