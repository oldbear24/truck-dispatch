import { PMTiles } from 'pmtiles';
import { zoom } from '../ride/path';
import { placeOnMap, Relief } from '../ride/relief';
import { type Block, TileMaker } from './make';
import { decode, type Place, type WayKind } from './tile';

export type Order = { do: 'begin'; map: string; heights: string; size: number; isByCard: boolean } | { do: 'block'; key: string; x: number; y: number; column: number; row: number; pixels: number; isNear: boolean } | { do: 'paint'; key: string; x: number; y: number; column: number; row: number; pixels: number };
export interface Lane { kind: WayKind; points: Float32Array; isOneWay: boolean }
export type Answer = { did: 'block'; key: string; block: Block; picture: ImageBitmap; pixels: number; isNear: boolean; ms: number; paintMs: number } | { did: 'paint'; key: string; picture: ImageBitmap; pixels: number } | { did: 'tile'; x: number; y: number; places: Place[]; lanes: Lane[] } | { did: 'nothing'; key: string };

const page = self as unknown as { onmessage: (e: MessageEvent<Order>) => void; postMessage: (answer: Answer, transfer?: Transferable[]) => void };
let [map, relief, size]: [PMTiles | null, Relief | null, number] = [null, null, 0];
let isByCard = false;
const makers = new Map<string, Promise<TileMaker | null>>();

const heightsFrom = (folder: string) => async (name: string): Promise<ArrayBuffer | null> => {
  const answer = await fetch(`${folder}/${name}.bin`);
  if (answer.ok) return answer.arrayBuffer();
  if (answer.status === 404) return null;
  throw new Error(`The heights of ${name} are missing: ${answer.status}`);
};

function makerOf(x: number, y: number): Promise<TileMaker | null> {
  const key = `${x} ${y}`;
  let maker = makers.get(key);
  if (!maker) {
    maker = (async () => {
      const frame = { left: x, top: y, size };
      const [tile] = await Promise.all([map!.getZxy(zoom, x, y), relief!.ready([[0, 0], [size, 0], [0, size], [size, size]].map(([a, b]) => placeOnMap(frame, a!, b!)))]);
      if (!tile) return null;
      const made = new TileMaker(decode(tile.data, size), x, y, relief!);
      page.postMessage({ did: 'tile', x, y, places: made.places, lanes: made.lanes() });
      return made;
    })();
    maker.catch(() => makers.delete(key));
  }
  // The last ones that were used stay.
  makers.delete(key);
  makers.set(key, maker);
  for (const old of [...makers.keys()].slice(0, -7)) makers.delete(old);
  return maker;
}

page.onmessage = async ({ data: order }) => {
  if (order.do === 'begin') {
    [map, relief, size] = [new PMTiles(order.map), new Relief(heightsFrom(order.heights)), order.size];
    isByCard = order.isByCard;
    return;
  }
  const { key, x, y, column, row, pixels } = order;
  try {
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
    page.postMessage({ did: 'nothing', key });
  }
};
