import { classifyRings, VectorTile, type VectorTileFeature } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { clip } from '../ride/land';
import { mend } from './bridges';
import { boxOf, type Box, type Points, thin } from '../ride/tiles';

// What the background map knows about one of its tiles, in real metres from the tile's corner in the north west: X to the east, Z to the south.

export type Ground = 'none' | 'airfield' | 'homes' | 'works' | 'shops' | 'school' | 'field' | 'meadow' | 'park' | 'scrub' | 'forest' | 'sand' | 'paved' | 'rails' | 'ice' | 'water';
/** In the order in which they lie on top of each other. The place in this list is also their number in a grid. */
export const grounds: readonly Ground[] = ['none', 'airfield', 'homes', 'works', 'shops', 'school', 'field', 'meadow', 'park', 'sand', 'paved', 'rails', 'scrub', 'forest', 'ice', 'water'];
export type WayKind = 'motorway' | 'trunk' | 'primary' | 'secondary' | 'tertiary' | 'street' | 'ramp' | 'track' | 'path' | 'raceway' | 'runway' | 'taxiway' | 'rail' | 'tram' | 'river' | 'stream';

export interface Area { ground: Ground; rings: Points[]; box: Box; shade: number }
export interface Way { kind: WayKind; points: Points; box: Box; isBridge: boolean; isTunnel: boolean; isOneWay: boolean; isSiding: boolean; /** Of a runway, such as "06/24". */ name?: string }
/** Only the large ones are in the map, with their real outline. */
export interface Building { rings: Points[]; box: Box; high: number; area: number }
export interface Place { name: string; people: number; isPart: boolean; x: number; z: number }
export interface Tile { size: number; areas: Area[]; ways: Way[]; buildings: Building[]; places: Place[]; /** Of airports, and others. */ towers: { x: number; z: number }[] }

const groundOf: Record<string, Ground> = {
  residential: 'homes', industrial: 'works', commercial: 'shops', retail: 'shops', school: 'school', kindergarten: 'school', university: 'school', college: 'school', hospital: 'school',
  farmland: 'field', orchard: 'park', vineyard: 'field', meadow: 'meadow', grass: 'meadow', grassland: 'meadow', village_green: 'park', recreation_ground: 'park', park: 'park', garden: 'park', golf_course: 'park',
  cemetery: 'park', allotments: 'park', pitch: 'meadow', wetland: 'scrub', scrub: 'scrub', heath: 'scrub', forest: 'forest', wood: 'forest', railway: 'rails', runway: 'paved', taxiway: 'paved', apron: 'paved', aerodrome: 'airfield', pedestrian: 'paved', platform: 'paved',
  parking: 'paved', sand: 'sand', beach: 'sand', bare_rock: 'sand', quarry: 'sand', scree: 'sand', glacier: 'ice',
};
const wayOf: Record<string, WayKind> = {
  motorway: 'motorway', trunk: 'trunk', primary: 'primary', secondary: 'secondary', tertiary: 'tertiary', residential: 'street', unclassified: 'street', living_street: 'street', motorway_link: 'ramp',
  trunk_link: 'ramp', primary_link: 'ramp', secondary_link: 'ramp', tertiary_link: 'ramp', track: 'track', raceway: 'raceway', runway: 'runway', taxiway: 'taxiway', pedestrian: 'path', rail: 'rail', tram: 'tram', light_rail: 'rail',
};
const waterKinds = { river: 1, stream: 1 };
const waterOf: Record<string, WayKind> = { river: 'river', canal: 'river', stream: 'stream' };

export const areaOf = (ring: Points): number => {
  let sum = 0;
  for (let i = 0; i < ring.length; i += 2) { const k = (i + 2) % ring.length; sum += ring[i]! * ring[k + 1]! - ring[k]! * ring[i + 1]!; }
  return Math.abs(sum / 2);
};

/** A ring without its last point, which is the first one again, and without points that lie on each other. */
const clean = (ring: Points): Points => ring.filter((_, i) => { const k = i & ~1; const n = (k + 2) % ring.length; return Math.hypot(ring[n]! - ring[k]!, ring[n + 1]! - ring[k + 1]!) > 0.05; });

export function decode(bytes: ArrayBuffer, size: number): Tile {
  const { layers } = new VectorTile(new PbfReader(new Uint8Array(bytes)));
  const tile: Tile = { size, areas: [], ways: [], buildings: [], places: [], towers: [] };
  const read = (name: string, see: (f: VectorTileFeature, points: (ring: { x: number; y: number }[]) => Points) => void) => {
    const layer = layers[name];
    if (!layer) return;
    const one = size / layer.extent;
    const points = (ring: { x: number; y: number }[]) => ring.flatMap((p) => [p.x * one, p.y * one]);
    for (let i = 0; i < layer.length; i++) see(layer.feature(i), points);
  };
  const addWay = (kind: WayKind, points: Points, p: Record<string, unknown>) => {
    // Roads keep all of their corners, because other roads begin there.
    const line = kind in waterKinds ? thin(points, 0.8) : points;
    if (line.length >= 4) tile.ways.push({ kind, points: line, box: boxOf(line), isBridge: Boolean(p.is_bridge), isTunnel: Boolean(p.is_tunnel ?? p.tunnel), isOneWay: Boolean(p.oneway), isSiding: Boolean(p.service), ...(kind === 'runway' && p.ref ? { name: String(p.ref) } : {}) });
  };

  for (const name of ['landuse', 'water']) read(name, (f, points) => {
    const kind = String(f.properties.kind);
    if (f.type === 2 && name === 'water' && waterOf[kind]) return void f.loadGeometry().forEach((line) => addWay(waterOf[kind]!, points(line), f.properties));
    const ground = name === 'water' ? (kind === 'swimming_pool' || kind === 'fountain' ? undefined : 'water') : groundOf[kind];
    if (f.type !== 3 || !ground) return;
    for (const polygon of classifyRings(f.loadGeometry())) {
      const rings = polygon.map((ring) => thin(points(ring), 1)).filter((ring) => ring.length >= 6);
      if (!rings.length) continue;
      const box = boxOf(rings[0]!);
      tile.areas.push({ ground, rings, box, shade: Math.abs(box[0] * 7.13 + box[1] * 3.77 + box[2] * 1.91) % 1 });
    }
  });
  tile.areas.sort((a, b) => grounds.indexOf(a.ground) - grounds.indexOf(b.ground));

  read('roads', (f, points) => {
    const kind = wayOf[String(f.properties.kind_detail)];
    if (f.type === 2 && kind) for (const line of f.loadGeometry()) addWay(kind, points(line), f.properties);
  });
  read('buildings', (f, points) => {
    if (f.type !== 3) return;
    for (const polygon of classifyRings(f.loadGeometry())) {
      // What reaches over the edge of the tile is cut there, and the next tile draws the rest.
      const rings = polygon.map((ring) => clean(clip(thin(points(ring), 0.7), [0, 0, size, size]))).filter((ring) => ring.length >= 6);
      if (rings.length && areaOf(rings[0]!) > 60) tile.buildings.push({ rings, box: boxOf(rings[0]!), high: Number(f.properties.height) || 0, area: areaOf(rings[0]!) });
    }
  });
  read('places', (f, points) => {
    const { name, kind, population } = f.properties;
    if (!name || !['locality', 'neighbourhood', 'macrohood'].includes(String(kind))) return;
    const [x, z] = points(f.loadGeometry()[0]!) as [number, number];
    tile.places.push({ name: String(name), people: Number(population) || 0, isPart: kind !== 'locality', x, z });
  });
  read('pois', (f, points) => {
    if (f.properties.kind !== 'tower' || f.type !== 1) return;
    const [x, z] = points(f.loadGeometry()[0]!) as [number, number];
    if (x >= 0 && z >= 0 && x < size && z < size) tile.towers.push({ x, z });
  });
  mend(tile);
  return tile;
}
