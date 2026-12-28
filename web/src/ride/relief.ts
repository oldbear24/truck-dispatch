import { type Frame, shorter, zoom } from './path';

// How high the land is. The heights come from small files, one for each square degree, and a ride loads only those along its road.
// Such as N50E014.bin: 201 rows from north to south with 131 points from west to east, in metres above the sea, as 16-bit whole numbers
// with the lowest byte first. The outer points lie on the edge, so neighbours share them. See tools/mapdata/heights.py.

/** Points for one degree, to the east and to the south. */
const [perLon, perLat] = [130, 200];
export const pointsInSquare = (perLon + 1) * (perLat + 1);

/** Such as N50E014, for the square between 50 and 51 degrees north and between 14 and 15 degrees east. */
export const squareName = (north: number, east: number) => `N${String(north).padStart(2, '0')}E${String(east).padStart(3, '0')}`;

export class Relief {
  private squares = new Map<string, Promise<void>>();
  private heights = new Map<string, Int16Array>();

  /** `load` gives the file of a square, or null where there is none, because all of it is sea. */
  constructor(private load: (name: string) => Promise<ArrayBuffer | null>) {}

  /** Loads the heights around some places. They have to be there before one asks for them. What cannot be loaded is flat. */
  async ready(places: Iterable<readonly [lon: number, lat: number]>): Promise<void> {
    const wanted = new Set<string>();
    const more = 0.02;
    for (const [lon, lat] of places) {
      for (const north of [lat - more, lat + more]) for (const east of [lon - more, lon + more]) wanted.add(squareName(Math.floor(north), Math.floor(east)));
    }
    await Promise.all([...wanted].map((name) => {
      let square = this.squares.get(name);
      if (!square) {
        square = this.load(name).then((bytes) => {
          if (bytes?.byteLength !== pointsInSquare * 2) return;
          const view = new DataView(bytes);
          this.heights.set(name, Int16Array.from({ length: pointsInSquare }, (_, i) => view.getInt16(i * 2, true)));
        }).catch(() => { this.squares.delete(name); }); // the next piece of land tries again
        this.squares.set(name, square);
      }
      return square;
    }));
  }

  /** The point in a grid over the whole world: from 0 degrees to the east and from the equator to the north. */
  private point(column: number, row: number): number {
    const [east, north] = [Math.floor(column / perLon), Math.floor(row / perLat)];
    const square = this.heights.get(squareName(north, east));
    return square?.[(perLat - (row - north * perLat)) * (perLon + 1) + (column - east * perLon)] ?? 0;
  }

  /** Metres above the sea. The land goes through all points and has no edges between them. */
  heightAt(lon: number, lat: number): number {
    const [column, row] = [lon * perLon, lat * perLat];
    const [c, r] = [Math.floor(column), Math.floor(row)];
    const [wx, wy] = [weights(column - c), weights(row - r)];
    let sum = 0;
    for (let k = 0; k < 4; k++) for (let i = 0; i < 4; i++) sum += this.point(c + i - 1, r + k - 1) * wx[i]! * wy[k]!;
    return sum;
  }
}

/** How much each of four neighbours counts for a point between the two in the middle. */
function weights(t: number): [number, number, number, number] {
  return [(-t * t * t + 2 * t * t - t) / 2, (3 * t * t * t - 5 * t * t + 2) / 2, (-3 * t * t * t + 4 * t * t + t) / 2, (t * t * t - t * t) / 2];
}

/** Heights are drawn smaller, like everything else in the land, but a little steeper than they are, so that one sees them from the road. */
export const steeper = 1.5;

/** Height of the land on the screen, before anybody has built a road. Without a file with heights it is flat. */
export const naturalAt = (relief: Relief | null, frame: Frame, x: number, z: number): number => (relief ? (relief.heightAt(...placeOnMap(frame, x, z)) * steeper) / shorter : 0);

/** The place on the map for metres on the screen. */
export function placeOnMap({ left, top, size }: Frame, x: number, z: number): [lon: number, lat: number] {
  const all = 2 ** zoom;
  return [((x / size + left) / all) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - (2 * (z / size + top)) / all))) * 180) / Math.PI];
}
