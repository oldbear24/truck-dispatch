import { createSquare, squareSize } from './land';
import { chance, type Path } from './path';
import { type Mesh, MeshBuilder, Near, type Piece } from './pieces';
import { naturalAt, placeOnMap, type Relief } from './relief';
import { pieceLength, Road, type RoadPiece, unknown } from './road';
import type { Stage } from './signs';
import { Surface } from './surface';
import type { Box, Land, Town } from './tiles';
import type { Landmark } from './town';

const nothing: Land = { areas: [], lines: [], towns: [] };
/** Metres around a piece in which the land has to be known, because the road begins to rise to a bridge and to go down to a tunnel long before it. */
const around = 460;
/** The middle of a town can be this far away, on another tile, and still decide what its houses look like. */
const townsWithin = 450;
/** Metres between two points of the land in the distance, and how many of them it goes to each side. */
export const [farStep, farSteps] = [130, 19];
/** Tiles that stay in memory. */
const mostTiles = 12;

/** Makes the land and the road in pieces, and loads the tiles that they need. It runs in a worker, and in tests without one. */
export class Maker {
  private tiles = new Map<string, Promise<Land>>();
  private lands = new Map<string, Land>();
  private near: Near;
  private road: Road;
  private surface: Surface;

  /** `load` gives the land of a tile. A tile that is not there is empty land. */
  constructor(private path: Path, stages: readonly Stage[], private marks: readonly Landmark[], private load: (x: number, y: number) => Promise<Land>, private relief: Relief | null = null) {
    this.near = new Near(path);
    const landsAt = (box: Box) => this.keysIn(box).map((key) => this.lands.get(key) ?? unknown);
    this.road = new Road(path, stages, landsAt, (x, z) => naturalAt(relief, path.frame, x, z));
    this.surface = new Surface(path, this.near, relief, this.road, landsAt);
    this.road.surfaceAt = (x, z) => this.surface.heightAt(x, z);
  }

  async square(column: number, row: number): Promise<Piece> {
    const size = squareSize(this.path.frame);
    const box: Box = [column * size, row * size, (column + 1) * size, (row + 1) * size];
    const samples = this.near.within(box, 180);
    const parts = [...new Set(samples.map((i) => Math.floor(i / pieceLength)))];
    const wide: Box = [box[0] - townsWithin, box[1] - townsWithin, box[2] + townsWithin, box[3] + townsWithin];
    // The bed of the road is known where all of its kinds, bridges and tunnels are.
    await Promise.all([this.ready(wide), ...parts.map((p) => this.ready(this.road.boxOf(p * pieceLength, (p + 1) * pieceLength, around)))]);
    const own = this.keysIn([box[0] + 1, box[1] + 1, box[2] - 1, box[3] - 1])[0]!;
    const land = this.lands.get(own) ?? nothing;
    const isSame = (a: Town, b: Town) => a.name === b.name && Math.hypot(a.x - b.x, a.z - b.z) < 50;
    const towns = this.keysIn(wide).filter((key) => key !== own).flatMap((key) => this.lands.get(key)?.towns ?? []).filter((town, i, all) => !land.towns.some((t) => isSame(t, town)) && all.findIndex((t) => isSame(t, town)) === i);
    return createSquare(land, this.path, this.near, this.surface, column, row, { bridges: parts.flatMap((p) => this.road.crossingsIn(p)), towns, marks: this.marks });
  }

  /** The land in the distance, without anything on it: a coarse grid around a place. */
  async far(column: number, row: number): Promise<{ x: number; z: number; mesh: Mesh }> {
    const [x0, z0] = [column * farStep, row * farStep];
    const reach = farStep * farSteps;
    await this.relief?.ready(this.cornersOf([x0 - reach, z0 - reach, x0 + reach, z0 + reach]));
    const mesh = new MeshBuilder();
    const heights = new Map<string, number>();
    const at = (i: number, k: number) => {
      const key = `${i} ${k}`;
      if (!heights.has(key)) heights.set(key, naturalAt(this.relief, this.path.frame, x0 + i * farStep, z0 + k * farStep));
      return heights.get(key)!;
    };
    for (let i = -farSteps; i < farSteps; i++) {
      for (let k = -farSteps; k < farSteps; k++) {
        if (Math.hypot(i + 0.5, k + 0.5) > farSteps) continue;
        const corner = (a: number, b: number) => [a * farStep, at(a, b), b * farStep];
        const patch = (a: number, b: number) => {
          // Forests come in large patches, and more often high up.
          const [x, z] = [column + i + a, row + k + b];
          const wood = 0.6 * chance(Math.floor(x / 3), Math.floor(z / 3), 91) + 0.4 * chance(x, z, 92) + at(i, k) / 700;
          return wood > 0.62 ? 'forest' : wood > 0.45 ? 'meadow' : wood > 0.3 ? 'green' : 'grain';
        };
        mesh.add([...corner(i, k), ...corner(i + 1, k), ...corner(i + 1, k + 1)], [0, 2, 1], patch(0.6, 0.3));
        mesh.add([...corner(i, k), ...corner(i + 1, k + 1), ...corner(i, k + 1)], [0, 2, 1], patch(0.3, 0.6));
      }
    }
    return { x: x0, z: z0, mesh: mesh.build() };
  }

  /** Places that are close enough to each other to find all heights of a box. */
  private cornersOf(box: Box): (readonly [number, number])[] {
    const steps = [0, 0.25, 0.5, 0.75, 1];
    return steps.flatMap((a) => steps.map((b) => placeOnMap(this.path.frame, box[0] + (box[2] - box[0]) * a, box[1] + (box[3] - box[1]) * b)));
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
        const { left, top, size } = this.path.frame;
        const [x0, z0] = [(x - left) * size, (y - top) * size];
        // A river is as long as its tile, so all heights of the tile have to be there.
        const heights = this.relief?.ready(this.cornersOf([x0 - 150, z0 - 150, x0 + size + 150, z0 + size + 150]));
        tile = this.load(x, y).catch(() => {
          this.tiles.delete(key); // the next piece tries again
          return nothing;
        }).then(async (land) => {
          await heights;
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
