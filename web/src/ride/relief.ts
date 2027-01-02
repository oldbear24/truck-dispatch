import { type Frame, shorter, zoom } from './path';

// How high the land is. The heights come from small files, one for each square degree, and a ride loads only those along its road.
// Such as N50E014.bin: 201 rows from north to south with 131 points from west to east, in metres above the sea, as 16-bit whole numbers
// with the lowest byte first. The outer points lie on the edge, so neighbours share them. See tools/mapdata/heights.py.

/** Points for one degree, to the east and to the south. */
const [perLon, perLat] = [130, 200];
export const pointsInSquare = (perLon + 1) * (perLat + 1);

/** Such as N50E014, for the square between 50 and 51 degrees north and between 14 and 15 degrees east. */
export const squareName = (north: number, east: number) => `N${String(north).padStart(2, '0')}E${String(east).padStart(3, '0')}`;

/** The files that there are, by degrees north: the first and the last one from west to east. relief.test.ts compares this with the folder. */
export const files: Readonly<Record<number, readonly [west: number, east: number]>> = { 46: [9, 16], 47: [9, 22], 48: [8, 22], 49: [8, 22], 50: [8, 24], 51: [8, 24], 52: [8, 24], 53: [8, 24], 54: [8, 24], 55: [8, 15],
  60: [21, 27], 61: [21, 27], 62: [21, 27], 63: [21, 27], 64: [23, 27], 65: [24, 27], 66: [24, 27] }; // Finland
/** These have no file because all of them is sea, like in tools/mapdata/heights.py. Anywhere else without a file, the land goes on, see `goOn`. */
export const sea: ReadonlySet<string> = new Set(['N55E016', 'N55E017', 'N55E018', 'N55E019']);

export const hasFile = (north: number, east: number) => { const row = files[north]; return !!row && east >= row[0] && east <= row[1]; };

type Square = readonly [north: number, east: number];
/** All squares of which one knows the heights. */
const known: readonly Square[] = [...Object.entries(files).flatMap(([north, [west, east]]) => Array.from({ length: east - west + 1 }, (_, i) => [Number(north), west + i] as const)),
  ...[...sea].map((name) => [Number(name.slice(1, 3)), Number(name.slice(4))] as const)];

/** How far a point is from a square, in degrees to the north. Here, a degree to the east is about two thirds of that. */
const away = ([north, east]: Square, lon: number, lat: number) => Math.hypot(Math.max(east - lon, lon - east - 1, 0) * 0.64, Math.max(north - lat, lat - north - 1, 0));
/** Squares up to this much farther away than the nearest one count, too. So there is no edge between the land of one and that of another. */
const alsoCounts = 1.5;

export class Relief {
  private squares = new Map<string, Promise<void>>();
  private loaded = new Map<string, Promise<Int16Array | null>>();
  private heights = new Map<string, Int16Array>();

  /** `load` gives the file of a square, or null if there is none. */
  constructor(private load: (name: string) => Promise<ArrayBuffer | null>) {}

  /** Loads the heights around some places. They have to be there before one asks for them. What cannot be loaded now is flat. */
  async ready(places: Iterable<readonly [lon: number, lat: number]>): Promise<void> {
    const wanted = new Set<string>();
    const more = 0.02;
    for (const [lon, lat] of places) {
      for (const north of [lat - more, lat + more]) for (const east of [lon - more, lon + more]) wanted.add(squareName(Math.floor(north), Math.floor(east)));
    }
    await Promise.all([...wanted].map((name) => {
      let square = this.squares.get(name);
      if (!square) {
        square = this.make(Number(name.slice(1, 3)), Number(name.slice(4))).then((heights) => { this.heights.set(name, heights); })
          .catch(() => { this.squares.delete(name); }); // the next piece of land tries again
        this.squares.set(name, square);
      }
      return square;
    }));
  }

  private async make(north: number, east: number): Promise<Int16Array> {
    return (await this.fileOf(north, east)) ?? this.goOn(north, east);
  }

  /** The heights in the file of a square, or null if there is none. */
  private fileOf(north: number, east: number): Promise<Int16Array | null> {
    const name = squareName(north, east);
    if (sea.has(name)) return Promise.resolve(new Int16Array(pointsInSquare));
    if (!hasFile(north, east)) return Promise.resolve(null);
    let file = this.loaded.get(name);
    if (!file) {
      file = this.load(name).then((bytes) => {
        if (bytes?.byteLength !== pointsInSquare * 2) return null;
        const view = new DataView(bytes);
        return Int16Array.from({ length: pointsInSquare }, (_, i) => view.getInt16(i * 2, true));
      });
      file.catch(() => { this.loaded.delete(name); });
      this.loaded.set(name, file);
    }
    return file;
  }

  /** The land of a square without a file. Each point is as high as the nearest edge of a square that has one, so there is never a cliff.
   *  That looks a bit too even, but right. */
  private async goOn(north: number, east: number): Promise<Int16Array> {
    const others = known.filter(([n, e]) => n !== north || e !== east);
    // More than those that count, because this looks only at some points.
    const some = [0, 0.25, 0.5, 0.75, 1].flatMap((x) => [0, 0.25, 0.5, 0.75, 1].map((y) => [east + x, north + y] as const));
    const nearest = some.map(([lon, lat]) => Math.min(...others.map((s) => away(s, lon, lat))));
    const wanted = others.filter((s) => some.some(([lon, lat], i) => away(s, lon, lat) <= nearest[i]! * alsoCounts * 1.3 + 0.2));
    const found = (await Promise.all(wanted.map(async (square) => ({ square, heights: await this.fileOf(...square) })))).filter((s): s is { square: Square; heights: Int16Array } => !!s.heights);
    const result = new Int16Array(found.length ? pointsInSquare : 0);
    const far = new Float64Array(found.length);
    for (let i = 0; i < result.length; i++) {
      const [column, row] = [i % (perLon + 1), Math.floor(i / (perLon + 1))];
      let least = Infinity;
      for (let k = 0; k < found.length; k++) {
        far[k] = away(found[k]!.square, east + column / perLon, north + 1 - row / perLat);
        least = Math.min(least, far[k]!);
      }
      // The nearest one alone where this square touches it.
      let [sum, weights] = [0, 0];
      for (let k = 0; k < found.length; k++) {
        const { square: [n, e], heights } = found[k]!;
        const weight = least < 1e-6 ? Number(far[k]! < 1e-6 && !weights) : Math.max(0, 1 / far[k]! - 1 / (least * alsoCounts)) ** 2;
        if (weight === 0) continue;
        const [r, c] = [Math.min(Math.max(row + (n - north) * perLat, 0), perLat), Math.min(Math.max(column + (east - e) * perLon, 0), perLon)];
        sum += weight * heights[r * (perLon + 1) + c]!;
        weights += weight;
      }
      result[i] = Math.round(sum / weights);
    }
    return result;
  }

  /** The heights of a square, if they are loaded. One asks for the same one many times. */
  private squareAt(north: number, east: number): Int16Array | undefined {
    const key = north * 1000 + east;
    if (key !== this.lastKey || !this.last) [this.lastKey, this.last] = [key, this.heights.get(squareName(north, east))];
    return this.last;
  }
  private lastKey = NaN;
  private last: Int16Array | undefined;

  /** The point in a grid over the whole world: from 0 degrees to the east and from the equator to the north. */
  private point(column: number, row: number): number {
    const [east, north] = [Math.floor(column / perLon), Math.floor(row / perLat)];
    return this.squareAt(north, east)?.[(perLat - (row - north * perLat)) * (perLon + 1) + (column - east * perLon)] ?? 0;
  }

  /** Metres above the sea. The land goes through all points and has no edges between them. */
  heightAt(lon: number, lat: number): number {
    const [column, row] = [lon * perLon, lat * perLat];
    const [c, r] = [Math.floor(column), Math.floor(row)];
    const [wx, wy] = [weights(column - c), weights(row - r)];
    let sum = 0;
    const [east, north] = [Math.floor((c - 1) / perLon), Math.floor((r - 1) / perLat)];
    // Almost always, all points around are in one square, so it has to be found only once.
    if (Math.floor((c + 2) / perLon) === east && Math.floor((r + 2) / perLat) === north) {
      const square = this.squareAt(north, east);
      if (!square) return 0;
      for (let k = 0; k < 4; k++) {
        const line = (perLat - (r + k - 1 - north * perLat)) * (perLon + 1) + c - 1 - east * perLon;
        for (let i = 0; i < 4; i++) sum += (square[line + i] ?? 0) * wx[i]! * wy[k]!;
      }
      return sum;
    }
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
