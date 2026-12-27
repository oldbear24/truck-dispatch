// The small map of one road. It is only a drawing, because a real map for every
// trip plan would be slow.

import type { LngLat } from './map/style';

export interface Point { x: number; y: number }
export interface Box { width: number; height: number }
/** Free space around the drawing. */
export interface Edge { top: number; right: number; bottom: number; left: number }

/** Web Mercator, like the large map, so that roads look the same on both. */
export const flat = ([lon, lat]: LngLat): Point => ({ x: (lon * Math.PI) / 180, y: -Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) });

/**
 * Finds the scale at which all points fit, and returns where a place is in the
 * drawing. The closest scale is in pixels per radian, so that two near cities do
 * not fill everything.
 */
export function fitInto(places: LngLat[], { width, height }: Box, edge: Edge, closest = 12000): (place: LngLat) => Point {
  const points = places.map(flat);
  const [left, right] = [Math.min(...points.map((p) => p.x)), Math.max(...points.map((p) => p.x))];
  const [top, bottom] = [Math.min(...points.map((p) => p.y)), Math.max(...points.map((p) => p.y))];
  const inner = { width: width - edge.left - edge.right, height: height - edge.top - edge.bottom };
  const scale = Math.min(inner.width / (right - left || 1e-9), inner.height / (bottom - top || 1e-9), closest);
  const x = edge.left + (inner.width - (right - left) * scale) / 2;
  const y = edge.top + (inner.height - (bottom - top) * scale) / 2;
  return (place) => {
    const p = flat(place);
    return { x: x + (p.x - left) * scale, y: y + (p.y - top) * scale };
  };
}

/** Points along a line that are never further apart than this, for lines that are straight for a long way. */
function dense(line: Point[], apart: number): Point[] {
  return line.flatMap((p, i) => {
    const before = line[i - 1] ?? p;
    const steps = Math.max(1, Math.ceil(Math.hypot(p.x - before.x, p.y - before.y) / apart));
    return Array.from({ length: steps }, (_, k) => ({ x: p.x + ((before.x - p.x) * k) / steps, y: p.y + ((before.y - p.y) * k) / steps }));
  });
}

/** Where a small box covers the least of some lines and signs: the top left point of the box, in one of the corners. */
export function freeCorner(small: Box, lines: Point[][], signs: Label[], { width, height }: Box, margin = 8): Point {
  const points = lines.flatMap((l) => dense(l, 6));
  const [right, bottom] = [width - small.width - margin, height - small.height - margin];
  const covered = ({ x, y }: Point) =>
    points.filter((p) => p.x > x - margin && p.x < x + small.width + margin && p.y > y - margin && p.y < y + small.height + margin).length
    + 1000 * signs.filter((s) => s.x < x + small.width && x < s.x + s.width && Math.abs(s.y - (y + small.height / 2)) < (small.height + signHeight) / 2).length;
  const corners = [{ x: right, y: bottom }, { x: margin, y: bottom }, { x: right, y: margin }, { x: margin, y: margin }];
  return corners.reduce((best, c) => (covered(c) < covered(best) ? c : best));
}

/** The point is on the left edge, in the middle of the height. */
export interface Label extends Point { text: string; width: number; height?: number }

const labelHeight = 20;
const signHeight = 34;

/** What stands in the drawing before any name. */
interface Taken { signs: Label[]; road: Point[] }

/**
 * Leaves out names that would cover something, or that would be cut off. The
 * first ones in the list matter most. A name can be in it twice, with another
 * place for it.
 */
export function labelsThatFit(names: Label[], { signs, road }: Taken, { width, height }: Box): Label[] {
  const shown: Label[] = [];
  for (const l of names) {
    const isInside = l.x >= 0 && l.x + l.width <= width && l.y >= labelHeight / 2 && l.y <= height - labelHeight / 2;
    const meets = (s: Label, height: number) => l.x < s.x + s.width && s.x < l.x + l.width && Math.abs(l.y - s.y) < (labelHeight + height) / 2;
    const isCovering = signs.some((s) => meets(s, s.height ?? signHeight)) || shown.some((s) => meets(s, labelHeight))
      || road.some((p) => p.x > l.x - 4 && p.x < l.x + l.width + 4 && Math.abs(p.y - l.y) < labelHeight / 2);
    if (isInside && !isCovering && shown.every((s) => s.text !== l.text)) shown.push(l);
  }
  return shown;
}
