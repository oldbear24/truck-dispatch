import { classifyRings, VectorTile, type VectorTileFeature } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import type { Frame } from './path';

// What the map knows about the land, in metres on the screen.

export type Ground = 'field' | 'meadow' | 'park' | 'scrub' | 'forest' | 'town' | 'works' | 'sand' | 'paved' | 'water';
export type LineKind = 'motorway' | 'dual' | 'road' | 'street' | 'ramp' | 'track' | 'rail' | 'river' | 'stream';
export const countriesOnSigns = ['AT', 'CZ', 'DE', 'FI', 'PL', 'SK'] as const;
export type Country = (typeof countriesOnSigns)[number];

/** One after the other: x, z, x, z ... */
export type Points = number[];
export type Box = [left: number, top: number, right: number, bottom: number];

/** A piece of land. The first ring is its border, and the others are holes. */
export interface Area { ground: Ground; rings: Points[]; box: Box; /** From 0 to 1, so that two fields differ. */ shade: number }
export interface Line { kind: LineKind; points: Points; box: Box; isBridge: boolean; isTunnel: boolean; ref?: string; country?: Country }
/** The middle of a village, a town or a city. */
export interface Town { name: string; people: number; x: number; z: number }
export interface Land { areas: Area[]; lines: Line[]; towns: Town[] }

const grounds: Record<string, Ground> = {
  farmland: 'field', meadow: 'meadow', grass: 'meadow', grassland: 'meadow', village_green: 'meadow', recreation_ground: 'park', park: 'park', garden: 'park', golf_course: 'park', cemetery: 'park',
  allotments: 'park', pitch: 'park', wetland: 'scrub', scrub: 'scrub', forest: 'forest', wood: 'forest', residential: 'town', industrial: 'works', commercial: 'works', railway: 'paved',
  runway: 'paved', pedestrian: 'paved', sand: 'sand', beach: 'sand', bare_rock: 'sand',
};
/** What lies on top of what. */
const order: Ground[] = ['town', 'works', 'field', 'meadow', 'park', 'sand', 'paved', 'scrub', 'forest', 'water'];

const lineKinds: Record<string, LineKind> = {
  motorway: 'motorway', trunk: 'road', primary: 'road', secondary: 'road', tertiary: 'road', residential: 'street', unclassified: 'street', motorway_link: 'ramp', trunk_link: 'ramp', primary_link: 'ramp',
  secondary_link: 'ramp', tertiary_link: 'ramp', track: 'track', rail: 'rail',
};
const waters: Record<string, LineKind> = { river: 'river', canal: 'river', stream: 'stream' };

export function decode(bytes: ArrayBuffer | Uint8Array, tileX: number, tileY: number, { left, top, size }: Frame): Land {
  const { layers } = new VectorTile(new PbfReader(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)));
  const land: Land = { areas: [], lines: [], towns: [] };
  const read = (name: string, see: (f: VectorTileFeature, pointsOf: (ring: { x: number; y: number }[]) => Points) => void) => {
    const layer = layers[name];
    if (!layer) return;
    const [x0, z0, one] = [(tileX - left) * size, (tileY - top) * size, size / layer.extent];
    const pointsOf = (ring: { x: number; y: number }[]) => ring.flatMap((p) => [x0 + p.x * one, z0 + p.y * one]);
    for (let i = 0; i < layer.length; i++) see(layer.feature(i), pointsOf);
  };

  for (const name of ['landuse', 'water']) read(name, (feature, pointsOf) => {
    const kind = String(feature.properties.kind);
    if (feature.type === 2 && name === 'water' && waters[kind]) {
      for (const ring of feature.loadGeometry()) addLine(land, { kind: waters[kind], points: pointsOf(ring), isBridge: false, isTunnel: Boolean(feature.properties.tunnel) });
    }
    const ground = name === 'water' ? (kind === 'swimming_pool' ? undefined : 'water') : grounds[kind];
    if (feature.type !== 3 || !ground) return;
    for (const polygon of classifyRings(feature.loadGeometry())) {
      const rings = polygon.map((ring) => thin(pointsOf(ring), 1.1)).filter((ring) => ring.length >= 6);
      if (!rings.length || rings[0]!.length < 6) continue;
      const box = boxOf(rings[0]!);
      if (Math.max(box[2] - box[0], box[3] - box[1]) < 9) continue; // smaller than a truck
      land.areas.push({ ground, rings, box, shade: (Math.abs(box[0] * 7.13 + box[1] * 3.77 + box[2] * 1.91)) % 1 });
    }
  });
  land.areas.sort((a, b) => order.indexOf(a.ground) - order.indexOf(b.ground));

  read('roads', (feature, pointsOf) => {
    const p = feature.properties;
    const detail = String(p.kind_detail);
    let kind = lineKinds[detail];
    if (feature.type !== 2 || !kind || (p.service && kind !== 'ramp')) return;
    // A road for one direction is half of a wide one.
    if (kind === 'road' && p.oneway && (detail === 'trunk' || detail === 'primary')) kind = 'dual';
    for (const line of feature.loadGeometry()) addLine(land, { kind, points: pointsOf(line), isBridge: Boolean(p.is_bridge), isTunnel: Boolean(p.is_tunnel), ...namesOf(p) });
  });

  read('places', (feature, pointsOf) => {
    const { name, kind, kind_detail: detail, population } = feature.properties;
    if (kind !== 'locality' || !name || !['city', 'town', 'village'].includes(String(detail))) return;
    const [x, z] = pointsOf(feature.loadGeometry()[0]!) as [number, number];
    land.towns.push({ name: String(name), people: Number(population) || 0, x, z });
  });
  return land;
}

function addLine({ lines }: Land, line: Omit<Line, 'box'>): void {
  const points = thin(line.points, 0.4);
  if (points.length >= 4) lines.push({ ...line, points, box: boxOf(points) });
}

/** The number that stands on the signs, and the country that the road belongs to. */
export function namesOf(properties: Record<string, unknown>): Pick<Line, 'ref' | 'country'> {
  const networks = Object.entries(properties).filter(([key]) => key.startsWith('network')).map(([, v]) => String(v).toUpperCase());
  const country = networks.includes('BAB') ? 'DE' : countriesOnSigns.find((c) => networks.some((n) => n.startsWith(`${c}:`)));
  const ref = String(properties.ref ?? '').split(';').map((r) => r.trim()).find((r) => /^([ABDRS] ?\d|\d)/.test(r));
  return { ...(ref && { ref }), ...(country && { country }) };
}

export function boxOf(points: Points): Box {
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < points.length; i += 2) {
    box[0] = Math.min(box[0], points[i]!);
    box[1] = Math.min(box[1], points[i + 1]!);
    box[2] = Math.max(box[2], points[i]!);
    box[3] = Math.max(box[3], points[i + 1]!);
  }
  return box;
}

/** Leaves out points that are nearly on the line between their neighbours. */
export function thin(points: Points, most: number): Points {
  const last = points.length / 2 - 1;
  if (last < 2) return points;
  const keep = new Uint8Array(last + 1);
  // A ring begins where it ends, so it is cut in two halves first.
  const isRing = Math.hypot(points[0]! - points[last * 2]!, points[1]! - points[last * 2 + 1]!) < 0.01;
  const half = last >> 1;
  keep[0] = keep[last] = 1;
  const open: [number, number][] = [[0, last]];
  if (isRing) {
    keep[half] = 1;
    open.splice(0, 1, [0, half], [half, last]);
  }
  for (let part = open.pop(); part; part = open.pop()) {
    const [a, b] = part;
    const [ax, az] = [points[a * 2]!, points[a * 2 + 1]!];
    const [bx, bz] = [points[b * 2]! - ax, points[b * 2 + 1]! - az];
    const long = bx * bx + bz * bz;
    let [far, at] = [most * most, -1];
    for (let i = a + 1; i < b; i++) {
      const [px, pz] = [points[i * 2]! - ax, points[i * 2 + 1]! - az];
      const t = long ? Math.max(0, Math.min(1, (px * bx + pz * bz) / long)) : 0;
      const d = (px - t * bx) ** 2 + (pz - t * bz) ** 2;
      if (d > far) [far, at] = [d, i];
    }
    if (at < 0) continue;
    keep[at] = 1;
    open.push([a, at], [at, b]);
  }
  return points.filter((_, i) => keep[i >> 1]);
}

export function isInside(rings: readonly Points[], x: number, z: number): boolean {
  let isIn = false;
  for (const ring of rings) {
    for (let i = 0, k = ring.length - 2; i < ring.length; k = i, i += 2) {
      const [az, bz] = [ring[i + 1]!, ring[k + 1]!];
      if (az > z !== bz > z && x < ((ring[k]! - ring[i]!) * (z - az)) / (bz - az) + ring[i]!) isIn = !isIn;
    }
  }
  return isIn;
}

