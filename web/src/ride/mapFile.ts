import { FetchSource, PMTiles, type RangeResponse } from 'pmtiles';

// The map and the heights for a ride, when the connection is bad. Somebody who waits for a ride must never wait for ever.

/** A request without an answer after so many milliseconds gets none any more, and whoever has asked can ask again. */
const patience = 30_000;
export const notForEver = (): AbortSignal => AbortSignal.timeout(patience);

class Impatient extends FetchSource {
  override getBytes(offset: number, length: number, signal?: AbortSignal, etag?: string): Promise<RangeResponse> {
    // An older browser cannot wait for two signals. There, the one of the library counts.
    return super.getBytes(offset, length, signal ? (typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, notForEver()]) : signal) : notForEver(), etag);
  }
}

/**
 * The file of the map. Its library keeps the beginning of the file, also when that could not be loaded, and then it never
 * gives a tile again. So after a failure, the next question begins with a new one.
 */
export class MapFile {
  private file: Pick<PMTiles, 'getZxy'> | null = null;
  constructor(private open: () => Pick<PMTiles, 'getZxy'>) {}

  async getZxy(zoom: number, x: number, y: number): Promise<RangeResponse | undefined> {
    const file = this.file ??= this.open();
    try {
      return await file.getZxy(zoom, x, y);
    } catch (e) {
      if (this.file === file) this.file = null;
      throw e;
    }
  }
}
export const openFile = (url: string): PMTiles => new PMTiles(new Impatient(url));
export const mapFile = (url: string): MapFile => new MapFile(() => openFile(url));

/** The files with the heights. Null for one that does not exist. */
export const heightsFrom = (folder: string) => async (name: string): Promise<ArrayBuffer | null> => {
  const answer = await fetch(`${folder}/${name}.bin`, { signal: notForEver() });
  if (answer.ok) return answer.arrayBuffer();
  if (answer.status === 404) return null;
  throw new Error(`The heights of ${name} are missing: ${answer.status}`);
};
