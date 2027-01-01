import { PMTiles } from 'pmtiles';
import { tileOf as placeInTiles, zoom } from '../ride/path';
import { placeOnMap, Relief } from '../ride/relief';
import type { Season } from '../yard/outside';
import { FineRelief } from './fine';
import type { FootKind } from './footprints';
import { setSeason } from './palette';
import type { Lot } from './town';
import { createFar, type Far } from './far';
import { type Block, TileMaker } from './make';
import { planName, Plans } from './plans';
import type { GateAt, Track } from './trains';
import type { Points } from '../ride/tiles';
import type { Site } from './yards';
import { decode, type Place, type Tile, type WayKind } from './tile';

/** A place of the game that needs ground. */
export interface Spot { id: string; kind: FootKind; at: readonly [lon: number, lat: number]; along?: readonly (readonly [lon: number, lat: number])[]; near?: readonly [lon: number, lat: number] }
export type Order = { do: 'far'; key: string; x: number; y: number; pixels: number } | { do: 'begin'; map: string; heights: string; size: number; isByCard: boolean; season: Season } | { do: 'spots'; spots: readonly Spot[] } | { do: 'block'; key: string; x: number; y: number; column: number; row: number; pixels: number; isNear: boolean } | { do: 'plan'; key: string; x: number; y: number } | { do: 'paint'; key: string; x: number; y: number; column: number; row: number; pixels: number };
export interface Lane { kind: WayKind; points: Float32Array; decks: Float32Array | null; isOneWay: boolean; gates: { id: string; from: number; to: number }[] }
export type Answer = { did: 'far'; key: string; x: number; y: number; far: Far; pixels: number; places: Place[] } | { did: 'block'; key: string; block: Block; picture: ImageBitmap; pixels: number; isNear: boolean; ms: number; paintMs: number } | { did: 'paint'; key: string; picture: ImageBitmap; pixels: number } | { did: 'tile'; x: number; y: number; places: Place[]; lanes: Lane[]; tracks: Track[]; gates: GateAt[]; sites: Site[] } | { did: 'planned'; key: string } | { did: 'nothing'; key: string };

const page = self as unknown as { onmessage: (e: MessageEvent<Order>) => void; postMessage: (answer: Answer, transfer?: Transferable[]) => void };
let [map, relief, size]: [PMTiles | null, FineRelief | null, number] = [null, null, 0];
let isByCard = false;
let plans: Plans | null = null;
/** All places of the game. The first land waits for them, but not for ever, because it leaves room for them. */
let spots: readonly Spot[] = [];
let haveSpots = (): void => {};
const spotsAreThere = new Promise<void>((done) => { haveSpots = done; });
const makers = new Map<string, Promise<TileMaker | null>>();

const heightsFrom = (folder: string) => async (name: string): Promise<ArrayBuffer | null> => {
  const answer = await fetch(`${folder}/${name}.bin`);
  if (answer.ok) return answer.arrayBuffer();
  if (answer.status === 404) return null;
  throw new Error(`The heights of ${name} are missing: ${answer.status}`);
};

const heightsOf = (x: number, y: number) => relief!.ready([[0, 0], [size, 0], [0, size], [size, size]].map(([a, b]) => placeOnMap({ left: x, top: y, size }, a!, b!)));
const tiles = new Map<string, Promise<Tile | null>>();
/** A tile with everything that the map knows about it, and the heights around it. */
function tileOf(x: number, y: number): Promise<Tile | null> {
  const key = `${x} ${y}`;
  let tile = tiles.get(key);
  if (!tile) {
    const frame = { left: x, top: y, size };
    tile = Promise.all([map!.getZxy(zoom, x, y), relief!.ready([[0, 0], [size, 0], [0, size], [size, size]].map(([a, b]) => placeOnMap(frame, a!, b!)))]).then(([bytes]) => (bytes ? decode(bytes.data, size) : null));
    tile.catch(() => tiles.delete(key));
    tiles.set(key, tile);
    for (const old of [...tiles.keys()].slice(0, -12)) tiles.delete(old);
  }
  return tile;
}

/** The same map and the same version of the game. The name of this file is another one as soon as anything in it changes. */
const versionOf = async (url: string): Promise<string> => {
  const answer = await fetch(url, { headers: { Range: 'bytes=0-0' } });
  void answer.body?.cancel();
  return [self.location.pathname, answer.headers.get('Last-Modified'), answer.headers.get('Content-Range')].join(' ');
};

/** The tile that makes a place. A terminal belongs to the one that has most of its rails, because its stop can lie exactly on the border of two. */
export function homeTile(at: readonly [number, number], along: readonly (readonly [number, number])[] = []): [x: number, y: number] {
  const counts = new Map<string, { tile: [number, number]; count: number }>();
  for (const p of along.length ? along : [at]) {
    const [a, b] = placeInTiles(p);
    const tile: [number, number] = [Math.floor(a), Math.floor(b)];
    const known = counts.get(tile.join());
    if (known) known.count++;
    else counts.set(tile.join(), { tile, count: 1 });
  }
  return [...counts.values()].reduce((best, one) => (one.count > best.count ? one : best)).tile;
}

function makerOf(x: number, y: number): Promise<TileMaker | null> {
  const key = `${x} ${y}`;
  let maker = makers.get(key);
  if (!maker) {
    maker = (async () => {
      await spotsAreThere;
      const local = (p: readonly [number, number]) => { const [a, b] = placeInTiles(p); return { x: (a - x) * size, z: (b - y) * size }; };
      const own = spots.flatMap(({ id, kind, at, along, near }): Lot[] => {
        const [tx, ty] = homeTile(at, along);
        if (tx !== x || ty !== y) return [];
        return [{ id, kind, ...local(at), ...(along && { along: along.flatMap((p) => { const spot = local(p); return [spot.x, spot.z]; }) as Points }), ...(near && { near: local(near) }) }];
      });
      // Nearly always the same land has the same places, so its plan is on the disk already.
      const name = planName(x, y, size, own);
      const [found] = await Promise.all([plans!.get(name), heightsOf(x, y)]);
      // With another measure, everything in it would stand in a wrong place.
      const kept = found?.tile.size === size ? found : null;
      const tile = kept?.tile ?? await tileOf(x, y);
      if (!tile) return null;
      const made = new TileMaker(tile, x, y, relief!, own, kept?.town);
      if (!kept) plans!.keep(name, () => ({ tile: made.tile, town: made.town }));
      page.postMessage({ did: 'tile', x, y, places: made.places, lanes: made.lanes(), tracks: made.tracks(), gates: made.gates(), sites: made.sites() });
      return made;
    })();
    maker.catch(() => makers.delete(key));
  }
  // The last ones that were used stay.
  makers.delete(key);
  makers.set(key, maker);
  for (const old of [...makers.keys()].slice(0, -9)) makers.delete(old);
  return maker;
}

page.onmessage = async ({ data: order }) => {
  if (order.do === 'begin') {
    [map, relief, size] = [new PMTiles(order.map), new FineRelief(new Relief(heightsFrom(order.heights)), heightsFrom(order.heights.replace(/heights$/, 'fine'))), order.size];
    isByCard = order.isByCard;
    plans = new Plans(versionOf(order.map));
    setSeason(order.season);
    setTimeout(haveSpots, 3000);
    return;
  }
  if (order.do === 'spots') {
    ({ spots } = order);
    haveSpots();
    return;
  }
  plans!.later();
  try {
    if (order.do === 'plan') {
      await makerOf(order.x, order.y);
      return page.postMessage({ did: 'planned', key: order.key });
    }
    if (order.do === 'far') {
      const { key, x, y, pixels } = order;
      const tile = await tileOf(x, y);
      if (!tile) return page.postMessage({ did: 'nothing', key });
      // From not too far, one sees every single roof.
      const houses = pixels >= 1024 ? (await makerOf(x, y))?.houseList : undefined;
      const far = createFar(tile, x, y, relief!, pixels, isByCard, houses);
      return page.postMessage({ did: 'far', key, x, y, far, pixels, places: tile.places }, [far.picture, far.heights.buffer]);
    }
    const { key, x, y, column, row, pixels } = order;
    const maker = await makerOf(x, y);
    if (!maker) return page.postMessage({ did: 'nothing', key });
    const start = performance.now();
    if (order.do === 'paint') {
      const picture = maker.paint(column, row, pixels, isByCard);
      return page.postMessage({ did: 'paint', key, picture, pixels }, [picture]);
    }
    const block = maker.create(column, row, order.isNear);
    const middle = performance.now();
    const picture = maker.paint(column, row, pixels, isByCard);
    const { solid, trees, heights } = block;
    page.postMessage({ did: 'block', key, block, picture, pixels, isNear: order.isNear, ms: performance.now() - start, paintMs: performance.now() - middle }, [picture, heights.buffer, solid.position.buffer, solid.normal.buffer, solid.colour.buffer, solid.uv.buffer, solid.index.buffer, trees.fir.places.buffer, trees.fir.tones.buffer, trees.leafy.places.buffer, trees.leafy.tones.buffer]);
  } catch (e) {
    console.warn('A block is missing.', e);
    page.postMessage({ did: 'nothing', key: order.key });
  }
};
