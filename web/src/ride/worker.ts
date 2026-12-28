import { PMTiles } from 'pmtiles';
import { Maker } from './maker';
import { type Path, zoom } from './path';
import type { Piece } from './pieces';
import type { RoadPiece } from './road';
import type { Stage } from './signs';
import { decode } from './tiles';
import type { Landmark } from './town';

export type Order =
  /** The address of the map, the way of the truck, and the cities on it. */
  | { do: 'begin'; map: string; path: Path; stages: Stage[]; marks: Landmark[] }
  | { do: 'square'; key: string }
  | { do: 'road'; number: number };

export type Answer = { did: 'square'; key: string; piece: Piece } | { did: 'road'; number: number; piece: RoadPiece } | { did: 'failed'; order: Order };

const page = self as unknown as { onmessage: (e: MessageEvent<Order>) => void; postMessage: (answer: Answer, transfer?: Transferable[]) => void };
let maker: Maker;

page.onmessage = async ({ data: order }) => {
  if (order.do === 'begin') {
    const { map, path, stages, marks } = order;
    const tiles = new PMTiles(map);
    maker = new Maker(path, stages, marks, async (x, y) => {
      const tile = await tiles.getZxy(zoom, x, y);
      return tile ? decode(tile.data, x, y, path.frame) : { areas: [], lines: [], towns: [] };
    });
    return;
  }
  try {
    const answer: Answer = order.do === 'square'
      ? { did: 'square', key: order.key, piece: await maker.square(...(order.key.split(' ').map(Number) as [number, number])) }
      : { did: 'road', number: order.number, piece: await maker.piece(order.number) };
    const { mesh, things } = answer.piece;
    page.postMessage(answer, [mesh.position.buffer, mesh.tone.buffer, mesh.index.buffer, ...Object.values(things).map((t) => t.buffer)] as Transferable[]);
  } catch (e) {
    console.warn('A piece of the land is missing.', e);
    page.postMessage({ did: 'failed', order });
  }
};
