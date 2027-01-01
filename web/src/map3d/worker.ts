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
import type { GateAt, Track } from './trains';
import type { Points } from '../ride/tiles';
import type { Site } from './yards';
import { decode, type Place, type Tile, type WayKind } from './tile';

/** A place of the game that needs ground. */
export interface Spot { id: string; kind: FootKind; at: readonly [lon: number, lat: number]; along?: readonly (readonly [lon: number, lat: number])[] }
export type Order = { do: 'far'; key: string; x: number; y: number; pixels: number } | { do: 'begin'; map: string; heights: string; size: number; isByCard: boolean; season: Season } | { do: 'spots'; spots: readonly Spot[] } | { do: 'block'; key: string; x: number; y: number; column: number; row: number; pixels: number; isNear: boolean } | { do: 'paint'; key: string; x: number; y: number; column: number; row: number; pixels: number };
export interface Lane { kind: WayKind; points: Float32Array; decks: Float32Array | null; isOneWay: boolean; gates: { id: string; from: number; to: number }[] }
export type Answer = { did: 'far'; key: string; x: number; y: number; far: Far; pixels: number; places: Place[] } | { did: 'block'; key: string; block: Block; picture: ImageBitmap; pixels: number; isNear: boolean; ms: number; paintMs: number } | { did: 'paint'; key: string; picture: ImageBitmap; pixels: number } | { did: 'tile'; x: number; y: number; places: Place[]; lanes: Lane[]; tracks: Track[]; gates: GateAt[]; sites: Site[] } | { did: 'nothing'; key: string };

const page = self as unknown as { onmessage: (e: MessageEvent<Order>) => void; postMessage: (answer: Answer, transfer?: Transferable[]) => void };
let [map, relief, size]: [PMTiles | null, FineRelief | null, number] = [null, null, 0];
let isByCard = false;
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

function makerOf(x: number, y: number): Promise<TileMaker | null> {
  const key = `${x} ${y}`;
  let maker = makers.get(key);
  if (!maker) {
    maker = (async () => {
      const tile = await tileOf(x, y);
      if (!tile) return null;
      await spotsAreThere;
      const own = spots.flatMap(({ id, kind, at, along }): Lot[] => {
        const [tx, ty] = placeInTiles(at);
        return Math.floor(tx) === x && Math.floor(ty) === y ? [{ id, kind, x: (tx - x) * size, z: (ty - y) * size, ...(along && { along: along.flatMap((p) => { const [a, b] = placeInTiles(p); return [(a - x) * size, (b - y) * size]; }) as Points }) }] : [];
      });
      const made = new TileMaker(tile, x, y, relief!, own);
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
    setSeason(order.season);
    setTimeout(haveSpots, 3000);
    return;
  }
  if (order.do === 'spots') {
    ({ spots } = order);
    haveSpots();
    return;
  }
  try {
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
