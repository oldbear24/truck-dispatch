import { Relief, squareName } from '../ride/relief';

// Heights with a point about every 90 metres, where there are such files, and the usual ones with a point every 500 metres anywhere else.

const [perLon, perLat] = [800, 1200];
const bytes = (perLon + 1) * (perLat + 1) * 2;
/** Mountains are drawn a little steeper than they are, or from above they would look flat. */
export const steeper = 1.25;
/** Near a square without a fine file, so many degrees go over softly from one to the other. */
const border = 0.03;

export class FineRelief {
  private fine = new Map<string, Int16Array | null>();
  private loading = new Map<string, Promise<void>>();

  constructor(private usual: Relief, private load: (name: string) => Promise<ArrayBuffer | null>) {}

  async ready(places: readonly (readonly [lon: number, lat: number])[]): Promise<void> {
    const names = new Set(places.flatMap(([lon, lat]) => [-1, 0, 1].flatMap((n) => [-1, 0, 1].map((e) => squareName(Math.floor(lat) + n, Math.floor(lon) + e)))));
    await Promise.all([this.usual.ready(places), ...[...names].map((name) => {
      let square = this.loading.get(name);
      if (!square) {
        square = this.load(name).then((data) => { this.fine.set(name, data?.byteLength === bytes ? new Int16Array(data) : null); }).catch(() => { this.loading.delete(name); });
        this.loading.set(name, square);
      }
      return square;
    })]);
  }

  /** Metres above the sea, a little steeper than they are. */
  heightAt(lon: number, lat: number): number {
    const [east, north] = [Math.floor(lon), Math.floor(lat)];
    const square = this.fine.get(squareName(north, east));
    if (!square) return this.usual.heightAt(lon, lat) * steeper;
    const [u, v] = [(lon - east) * perLon, (north + 1 - lat) * perLat];
    const [a, b] = [Math.min(perLon - 1, Math.floor(u)), Math.min(perLat - 1, Math.floor(v))];
    const [s, t] = [u - a, v - b];
    const at = b * (perLon + 1) + a;
    const high = (square[at]! * (1 - s) + square[at + 1]! * s) * (1 - t) + (square[at + perLon + 1]! * (1 - s) + square[at + perLon + 2]! * s) * t;
    let part = 1;
    for (const [far, n, e] of [[lon - east, 0, -1], [east + 1 - lon, 0, 1], [lat - north, -1, 0], [north + 1 - lat, 1, 0]] as const) if (far < border && !this.fine.get(squareName(north + n, east + e))) part = Math.min(part, far / border);
    return (part < 1 ? this.usual.heightAt(lon, lat) * (1 - part) + high * part : high) * steeper;
  }
}
