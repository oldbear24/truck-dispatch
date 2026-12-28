// Where the film looks. A box is in the units of flat() in drawing.ts, and y
// grows to the south.

import { flat } from '../drawing';
import type { LngLat } from '../map/style';
import { roadIdsOf } from '../progress';
import type { Film } from './api';
import { type Script, filmAt } from './script';

export interface Frame { left: number; top: number; right: number; bottom: number }

/** Milliseconds between two samples of the way of the camera. */
const step = 100;
/** The camera knows this long before what comes, and stays this long after it. */
const reach = 1200;
/** About 30 km from side to side. From nearer by, a van would only seem to jump. */
const smallest = 0.007;

const join = (a: Frame, b: Frame): Frame => ({ left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) });

function frameOf(points: LngLat[]): Frame | null {
  if (!points.length) return null;
  return points.map(flat).map(({ x, y }): Frame => ({ left: x, top: y, right: x, bottom: y })).reduce(join);
}

function atLeast({ left, top, right, bottom }: Frame, size: number): Frame {
  const [x, y] = [Math.max(0, size - (right - left)) / 2, Math.max(0, size - (bottom - top)) / 2];
  return { left: left - x, top: top - y, right: right + x, bottom: bottom + y };
}

/** The mean of the frames around each one. */
function soften(frames: Frame[], radius: number): Frame[] {
  return frames.map((_, i) => {
    const near = frames.slice(Math.max(0, i - radius), i + radius + 1);
    const mean = (side: keyof Frame) => near.reduce((sum, f) => sum + f[side], 0) / near.length;
    return { left: mean('left'), top: mean('top'), right: mean('right'), bottom: mean('bottom') };
  });
}

/**
 * The way of the camera. It begins and ends with all roads of the season, and in
 * between it goes nearer to where something happens. The roads that are in use
 * are always in the picture: each sample first takes in everything within its
 * reach, and the mean afterwards does not look further than that.
 */
export function cameraOf(film: Film, script: Script, cities: LngLat[]): (t: number) => Frame {
  const trips = film.shown.flatMap((t) => {
    const frame = frameOf(roadIdsOf(t).flatMap((id) => film.roads[id] ?? []).map(([lon, lat]): LngLat => [lon, lat]));
    return frame ? [{ frame, from: filmAt(script, t.departedAt), until: filmAt(script, t.arrivedAt) }] : [];
  });
  const all = atLeast(trips.map((t) => t.frame).reduce<Frame | null>((a, b) => (a ? join(a, b) : b), null) ?? frameOf(cities)!, smallest);
  const wide = Array.from({ length: Math.ceil(script.length / step) + 1 }, (_, i) => {
    const t = i * step;
    if (t - reach < script.from || t + reach > script.until) return all;
    const near = trips.filter((k) => k.from <= t + reach && k.until >= t - reach).map((k) => k.frame);
    return near.length ? atLeast(near.reduce(join), smallest) : all;
  });
  const frames = soften(soften(wide, reach / step / 2), reach / step / 2 - 1); // one less, for the time between two samples
  return (t) => {
    const at = Math.min(frames.length - 1, Math.max(0, t / step));
    const [a, b] = [frames[Math.floor(at)]!, frames[Math.ceil(at)]!];
    const mix = (side: keyof Frame) => a[side] + (b[side] - a[side]) * (at % 1);
    return { left: mix('left'), top: mix('top'), right: mix('right'), bottom: mix('bottom') };
  };
}

export interface Size { width: number; height: number }
export interface Edge { top: number; right: number; bottom: number; left: number }

/** How flat coordinates become pixels: multiplied with the scale, and moved. */
export interface Lens { scale: number; x: number; y: number }

/** Puts a frame into the part of the picture that nothing covers. */
export function lensOf(frame: Frame, { width, height }: Size, edge: Edge): Lens {
  const inner = { width: Math.max(1, width - edge.left - edge.right), height: Math.max(1, height - edge.top - edge.bottom) };
  const scale = Math.min(inner.width / (frame.right - frame.left), inner.height / (frame.bottom - frame.top));
  return {
    scale,
    x: edge.left + inner.width / 2 - ((frame.left + frame.right) / 2) * scale,
    y: edge.top + inner.height / 2 - ((frame.top + frame.bottom) / 2) * scale,
  };
}

/** The same view for the map in the background. */
export function mapView({ scale, x, y }: Lens, { width, height }: Size): { center: LngLat; zoom: number } {
  const [lon, down] = [(width / 2 - x) / scale, (height / 2 - y) / scale];
  return { center: [(lon * 180) / Math.PI, 90 - (Math.atan(Math.exp(down)) * 360) / Math.PI], zoom: Math.log2((scale * 2 * Math.PI) / 512) };
}
