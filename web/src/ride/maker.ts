import { createSquare, squareSize } from './land';
import type { Path } from './path';
import { Near, type Piece } from './pieces';
import { pieceLength, Road, type RoadPiece } from './road';
import type { Stage } from './signs';
import type { Box, Land, Town } from './tiles';
import type { Landmark } from './town';

const nothing: Land = { areas: [], lines: [], towns: [] };
/** Metres around a piece in which the land has to be known, because bridges begin to rise before it. */
const around = 280;
/** The middle of a town can be this far away, on another tile, and still decide what its houses look like. */
const townsWithin = 450;
/** Tiles that stay in memory. */
const mostTiles = 12;

/** Makes the land and the road in pieces, and loads the tiles that they need. It runs in a worker, and in tests without one. */
export class Maker {
  private tiles = new Map<string, Promise<Land>>();
  private lands = new Map<string, Land>();
  private near: Near;
  private road: Road;

  /** `load` gives the land of a tile. A tile that is not there is empty land. */
  constructor(private path: Path, stages: readonly Stage[], private marks: readonly Landmark[], private load: (x: number, y: number) => Promise<Land>) {
    this.near = new Near(path);
    this.road = new Road(path, stages, (box) => this.keysIn(box).map((key) => this.lands.get(key) ?? nothing));
  }

  async square(column: number, row: number): Promise<Piece> {
    const size = squareSize(this.path.frame);
    const box: Box = [column * size, row * size, (column + 1) * size, (row + 1) * size];
    const samples = this.near.within(box, 100);
    const parts = [...new Set(samples.map((i) => Math.floor(i / pieceLength)))];
    const wide: Box = [box[0] - townsWithin, box[1] - townsWithin, box[2] + townsWithin, box[3] + townsWithin];
    await Promise.all([this.ready(wide), ...parts.map((p) => this.ready(this.road.boxOf(p * pieceLength, (p + 1) * pieceLength, around)))]);
    const own = this.keysIn([box[0] + 1, box[1] + 1, box[2] - 1, box[3] - 1])[0]!;
    const land = this.lands.get(own) ?? nothing;
    const isSame = (a: Town, b: Town) => a.name === b.name && Math.hypot(a.x - b.x, a.z - b.z) < 50;
    const towns = this.keysIn(wide).filter((key) => key !== own).flatMap((key) => this.lands.get(key)?.towns ?? []).filter((town, i, all) => !land.towns.some((t) => isSame(t, town)) && all.findIndex((t) => isSame(t, town)) === i);
    return createSquare(land, this.path, this.near, column, row, { bridges: parts.flatMap((p) => this.road.crossingsIn(p)), towns, marks: this.marks });
  }

  async piece(number: number): Promise<RoadPiece> {
    await this.ready(this.road.boxOf(number * pieceLength, (number + 1) * pieceLength, around));
    this.road.forget(number - 60);
    return this.road.create(number);
  }

  private keysIn(box: Box): string[] {
    const { left, top, size } = this.path.frame;
    const keys: string[] = [];
    for (let x = Math.floor(box[0] / size); x <= Math.floor(box[2] / size); x++) for (let y = Math.floor(box[1] / size); y <= Math.floor(box[3] / size); y++) keys.push(`${left + x} ${top + y}`);
    return keys;
  }

  private async ready(box: Box): Promise<void> {
    await Promise.all(this.keysIn(box).map((key) => {
      let tile = this.tiles.get(key);
      if (!tile) {
        const [x, y] = key.split(' ').map(Number) as [number, number];
        tile = this.load(x, y).catch(() => {
          this.tiles.delete(key); // the next piece tries again
          return nothing;
        }).then((land) => {
          this.lands.set(key, land);
          return land;
        });
      }
      // The one that was used last is the last one to go.
      this.tiles.delete(key);
      this.tiles.set(key, tile);
      return tile;
    }));
    for (const key of [...this.tiles.keys()].slice(0, -mostTiles)) {
      this.tiles.delete(key);
      this.lands.delete(key);
    }
  }
}
