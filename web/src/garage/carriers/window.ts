import type { Kit, Vec } from '../models/kit';

/** A window in a body that is solid inside: the glass has something dark behind it. The corners as for `Kit.window`. */
export function darkWindow(b: Kit, corners: [Vec, Vec, Vec, Vec], frame: [number, number, number, number] = [0.04, 0.04, 0.04, 0.04]): void {
  const [p, q, , s] = corners;
  const [u, v] = [[0, 1, 2].map((k) => q[k]! - p[k]!), [0, 1, 2].map((k) => s[k]! - p[k]!)] as [Vec, Vec];
  const n: Vec = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const long = Math.hypot(...n) || 1;
  const back = corners.map((c) => c.map((value, k) => value - (n[k]! / long) * 0.008) as Vec) as [Vec, Vec, Vec, Vec];
  if (!b.isSmall) b.faces([back], '#10181f', { gloss: 0.2, dirt: 0 });
  b.window(corners, frame);
}
