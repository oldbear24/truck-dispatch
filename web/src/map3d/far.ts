import { chance } from '../ride/path';
import { placeOnMap, type Relief } from '../ride/relief';
import type { Points } from '../ride/tiles';
import type { Tile, WayKind } from './tile';
import { coreOf } from './town';

// A whole tile of the map, seen from far away: one picture on one shape. Houses are only small roofs in the picture, and trees a pattern.

/** Triangles along each side of a tile. */
export const farCells = 28;
export interface Far { heights: Float32Array; picture: ImageBitmap }

const green = { none: '#98a376', homes: '#97a277', works: '#a9a79f', shops: '#aba99f', school: '#a4a78e', meadow: '#96a968', park: '#87a062', scrub: '#839363', forest: '#587346', sand: '#cdbf98', paved: '#b1afa7', rails: '#9d958a', water: '#6b97b0' } as const;
const fields = ['#c2b169', '#a7ae62', '#8fa45a', '#b39f72', '#c9bb7c', '#9cab60', '#a58e6c', '#b7b36a'];
const roofs = ['#a4513a', '#964838', '#b0654a', '#7b4a3f', '#6a6764'];

/** Small spots that repeat: roofs between gardens, or the tops of trees. */
const patterns = new Map<string, OffscreenCanvas>();
function patternOf(kind: 'loose' | 'dense' | 'trees'): OffscreenCanvas {
  let canvas = patterns.get(kind);
  if (canvas) return canvas;
  const size = 96;
  patterns.set(kind, canvas = new OffscreenCanvas(size, size));
  const c = canvas.getContext('2d')!;
  const apart = kind === 'trees' ? 3 : kind === 'dense' ? 4 : 6;
  for (let a = 0; a < size / apart; a++) for (let b = 0; b < size / apart; b++) {
    const [luck, more] = [chance(a, b, 121), chance(a, b, 122)];
    if (luck > (kind === 'trees' ? 0.62 : kind === 'dense' ? 0.8 : 0.5)) continue;
    c.fillStyle = kind === 'trees' ? (more < 0.5 ? 'rgba(52,78,44,0.5)' : 'rgba(122,146,84,0.34)') : roofs[Math.floor(more * roofs.length)]!;
    const [x, y] = [a * apart + luck * 1.4, b * apart + more * 1.4];
    if (kind === 'trees') c.fillRect(x, y, 1.8, 1.8);
    else c.fillRect(x, y, kind === 'dense' ? 3.1 : 2.2, kind === 'dense' ? 2.5 : 1.8);
  }
  return canvas;
}

export function createFar(tile: Tile, x: number, y: number, relief: Relief, pixels: number, isByCard: boolean): Far {
  const { size } = tile;
  const frame = { left: x, top: y, size };
  const wide = farCells + 1;
  const heights = new Float32Array(wide * wide);
  for (let b = 0; b < wide; b++) for (let a = 0; a < wide; a++) heights[b * wide + a] = relief.heightAt(...placeOnMap(frame, (a / farCells) * size, (b / farCells) * size));

  const canvas = new OffscreenCanvas(pixels, pixels);
  const c = canvas.getContext('2d', { willReadFrequently: !isByCard, alpha: false })!;
  const scale = pixels / size;
  c.setTransform(scale, 0, 0, scale, 0, 0);
  c.lineJoin = c.lineCap = 'round';
  c.fillStyle = green.none;
  c.fillRect(0, 0, size, size);
  const trace = (rings: readonly Points[]) => { for (const ring of rings) { for (let i = 0; i < ring.length; i += 2) c[i ? 'lineTo' : 'moveTo'](ring[i]!, ring[i + 1]!); c.closePath(); } };
  /** A pattern keeps its size in points of the picture. */
  const patternIn = (kind: 'loose' | 'dense' | 'trees') => {
    const pattern = c.createPattern(patternOf(kind), 'repeat')!;
    pattern.setTransform(new DOMMatrix([1 / scale, 0, 0, 1 / scale, 0, 0]));
    return pattern;
  };
  // All areas of one kind are one shape, which is much quicker.
  const kinds = [...new Set(tile.areas.map((a) => a.ground))];
  const fill = (kind: string, style: string | CanvasPattern) => { c.beginPath(); for (const a of tile.areas) if (a.ground === kind) trace(a.rings); c.fillStyle = style; c.fill('evenodd'); };
  for (const kind of kinds) {
    if (kind === 'field') {
      for (const [k, colour] of fields.entries()) { c.beginPath(); for (const a of tile.areas) if (a.ground === 'field' && Math.floor(a.shade * fields.length) === k) trace(a.rings); c.fillStyle = colour; c.fill('evenodd'); }
      continue;
    }
    fill(kind, green[kind]);
    if (kind === 'forest') fill(kind, patternIn('trees'));
    if (kind === 'homes') fill(kind, patternIn('loose'));
  }
  // The middle of a town is dense.
  for (const { people, x: tx, z: tz, isPart } of tile.places) {
    const core = isPart ? 0 : coreOf(people);
    if (!core) continue;
    c.save();
    c.beginPath();
    c.arc(tx, tz, core, 0, 7);
    c.clip();
    fill('homes', patternIn('dense'));
    fill('shops', patternIn('dense'));
    c.restore();
  }
  const stroke = (kinds: readonly WayKind[], metres: number, least: number, colour: string) => {
    c.beginPath();
    for (const { kind, points, isTunnel } of tile.ways) if (!isTunnel && kinds.includes(kind)) for (let i = 0; i < points.length; i += 2) c[i ? 'lineTo' : 'moveTo'](points[i]!, points[i + 1]!);
    c.lineWidth = Math.max(metres, least / scale);
    c.strokeStyle = colour;
    c.stroke();
  };
  stroke(['stream'], 3, 0.7, green.water);
  stroke(['river'], 16, 1.8, green.water);
  stroke(['street'], 6, 0.6, 'rgba(150,152,150,0.75)');
  stroke(['rail'], 6, 0.9, '#7d7166');
  stroke(['tertiary'], 8, 0.9, '#8b8f90');
  stroke(['secondary', 'ramp'], 9, 1.1, '#83888a');
  stroke(['primary'], 10, 1.5, '#7b8184');
  stroke(['trunk', 'motorway'], 13, 2, '#6c7277');
  for (const [isLarge, colour] of [[false, '#a3a6a5'], [true, '#b4bbbe']] as const) {
    c.beginPath();
    for (const { rings, area } of tile.buildings) if (area > 6000 === isLarge) trace(rings);
    c.fillStyle = colour;
    c.fill('evenodd');
  }
  return { heights, picture: canvas.transferToImageBitmap() };
}
