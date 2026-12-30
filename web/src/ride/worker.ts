import { PMTiles } from 'pmtiles';
import { Maker } from './maker';
import { type Path, zoom } from './path';
import type { Mesh, Piece, Things } from './pieces';
import { placeOnMap, Relief } from './relief';
import type { RoadPiece } from './road';
import type { Ring } from './round';
import type { Stage } from './signs';
import { decode } from './tiles';
import type { Landmark } from './town';

export type Order =
  /** The address of the map, the way of the truck, and the cities on it. */
  | { do: 'begin'; map: string; /** The folder with the heights. */ heights: string; path: Path; stages: Stage[]; marks: Landmark[] }
  | { do: 'square'; key: string }
  /** The land in the distance, around a point of its own large grid. */
  | { do: 'far'; key: string }
  | { do: 'road'; number: number };

export interface Far { x: number; z: number; mesh: Mesh }

export type Answer = { did: 'square'; key: string; piece: Piece } | { did: 'far'; key: string; piece: Far } | { did: 'road'; number: number; piece: RoadPiece } | /** New places for some samples, because the way goes around a ring or along the streets at its ends. */ { did: 'way'; from: number; ring?: Ring; x: Float64Array; z: Float64Array } | { did: 'failed'; order: Order };

const page = self as unknown as { onmessage: (e: MessageEvent<Order>) => void; postMessage: (answer: Answer, transfer?: Transferable[]) => void };
let maker: Promise<Maker>;

/** The file of a square with heights. If there is none, the server may also answer with the page of the game. */
const heightsFrom = (folder: string) => async (name: string): Promise<ArrayBuffer | null> => {
  const answer = await fetch(`${folder}/${name}.bin`);
  if (answer.ok) return answer.arrayBuffer();
  if (answer.status === 404) return null;
  throw new Error(`The heights of ${name} are missing: ${answer.status}`);
};

const buffersOf = ({ position, tone, index }: Mesh) => [position.buffer, tone.buffer, index.buffer] as Transferable[];
const listsOf = (things: Things) => Object.values(things).map((t) => t.buffer) as Transferable[];

page.onmessage = async ({ data: order }) => {
  if (order.do === 'begin') {
    const { map, heights, path, stages, marks } = order;
    const tiles = new PMTiles(map);
    maker = (async () => {
      const relief = new Relief(heightsFrom(heights));
      // The road needs all heights along its way, because it has to be soft over a long distance.
      await relief.ready(Array.from({ length: Math.ceil(path.count / 50) + 1 }, (_, i) => { const k = Math.min(path.count - 1, i * 50); return placeOnMap(path.frame, path.x[k]!, path.z[k]!); }));
      return new Maker(path, stages, marks, async (x, y) => {
        const tile = await tiles.getZxy(zoom, x, y);
        return tile ? decode(tile.data, x, y, path.frame) : { areas: [], lines: [], towns: [] };
      }, relief, (change) => page.postMessage({ did: 'way', ...change }));
    })();
    return;
  }
  try {
    const made = await maker;
    if (order.do === 'road') {
      const piece = await made.piece(order.number);
      return page.postMessage({ did: 'road', number: order.number, piece }, [...buffersOf(piece.mesh), ...listsOf(piece.things)]);
    }
    const [column, row] = order.key.split(' ').map(Number) as [number, number];
    if (order.do === 'far') {
      const piece = await made.far(column, row);
      return page.postMessage({ did: 'far', key: order.key, piece }, buffersOf(piece.mesh));
    }
    const piece = await made.square(column, row);
    page.postMessage({ did: 'square', key: order.key, piece }, [...buffersOf(piece.base), ...buffersOf(piece.mesh), ...buffersOf(piece.detail), ...buffersOf(piece.roads), ...buffersOf(piece.lines), ...listsOf(piece.things)]);
  } catch (e) {
    console.warn('A piece of the land is missing.', e);
    page.postMessage({ did: 'failed', order });
  }
};
