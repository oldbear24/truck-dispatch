import { chance } from '../ride/path';
import { placeOnMap } from '../ride/relief';
import type { FineRelief } from './fine';
import type { Points } from '../ride/tiles';
import type { Tile, WayKind } from './tile';
import { coreOf, type House, rectangle } from './town';

// A whole tile of the map, seen from far away: one picture on one shape. Houses are only small roofs in the picture, and trees a pattern.

/** Triangles along each side of a tile. */
export const farCells = 52;
export interface Far { heights: Float32Array; picture: ImageBitmap }

const green = { none: '#98a376', homes: '#a89a7c', works: '#a9a79f', shops: '#aba99f', school: '#a4a78e', meadow: '#96a968', park: '#87a062', scrub: '#839363', forest: '#587346', sand: '#cdbf98', paved: '#b1afa7', rails: '#9d958a', ice: '#e6eef3', water: '#6b97b0' } as const;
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
  const apart = kind === 'trees' ? 3 : kind === 'dense' ? 4 : 5;
  for (let a = 0; a < size / apart; a++) for (let b = 0; b < size / apart; b++) {
    const [luck, more] = [chance(a, b, 121), chance(a, b, 122)];
    if (luck > (kind === 'trees' ? 0.62 : kind === 'dense' ? 0.88 : 0.6)) continue;
    c.fillStyle = kind === 'trees' ? (more < 0.5 ? 'rgba(52,78,44,0.5)' : 'rgba(122,146,84,0.34)') : roofs[Math.floor(more * roofs.length)]!;
    const [x, y] = [a * apart + luck * 1.4, b * apart + more * 1.4];
    if (kind === 'trees') c.fillRect(x, y, 1.8, 1.8);
    else c.fillRect(x, y, kind === 'dense' ? 3.3 : 2.8, kind === 'dense' ? 2.8 : 2.2);
  }
  return canvas;
}

export function createFar(tile: Tile, x: number, y: number, relief: FineRelief, pixels: number, isByCard: boolean, houses?: readonly House[]): Far {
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
    fill(kind, kind === 'homes' && houses ? '#95a075' : green[kind]);
    if (kind === 'forest') fill(kind, patternIn('trees'));
    if (kind === 'homes' && !houses) fill(kind, patternIn('loose'));
  }
  // The middle of a town is dense.
  if (!houses) for (const { people, x: tx, z: tz, isPart } of tile.places) {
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
  stroke(['raceway'], 16, 1.6, '#5d6267');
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
  if (houses) {
    // First what lies in the shadow of the houses, and then their roofs, all of one colour together
    const least = 1.5 / scale;
    const draw = (list: readonly House[], colour: string, by: number, more: number) => {
      c.beginPath();
      for (const { x: hx, z: hz, turn, width, depth } of list) trace([rectangle(hx + by, hz - by * 0.3, turn, Math.max(least, width + more), Math.max(least, depth + more))]);
      c.fillStyle = colour;
      c.fill();
    };
    draw(houses.filter((h) => h.look !== 'shed'), 'rgba(40,46,32,0.34)', 4, 1);
    const red = houses.filter((h) => h.roof !== 'flat');
    for (const [k, colour] of roofs.entries()) draw(red.filter((_, i) => i % roofs.length === k), colour, 0, 0);
    draw(houses.filter((h) => h.roof === 'flat'), '#a9adad', 0, 0);
  }
  return { heights, picture: canvas.transferToImageBitmap() };
}
